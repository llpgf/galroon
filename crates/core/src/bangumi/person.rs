//! A photograph of a voice actor. VNDB has none, so Bangumi is asked, by name, and only an unmistakable answer counts:
//! its search is fuzzy and readily puts somebody else first.
use super::remote::{picture, Client, Person};
use crate::{exploration, ApiError, App};
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    Json,
};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

const DAY: i64 = 86_400;
const KEEP_FOUND: i64 = 30 * DAY;
const KEEP_MISSING: i64 = 7 * DAY;

/// A name without spacing, width or punctuation: 田村 ゆかり and 田村ゆかり are one name.
pub(super) fn plain(name: &str) -> String {
    name.nfkc().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}
/// The name VNDB lists someone under, in their own script when it has it.
pub(super) fn principal(entry: &Value) -> &str {
    entry["original"].as_str().filter(|name| !name.is_empty()).or(entry["name"].as_str()).unwrap_or("")
}
/// Who of `found` is `staff`, VNDB's entry. Either Bangumi calls them by the same principal name, or each side lists
/// the other's principal name among the further ones. Two people it could be are as good as none.
fn same<'a>(staff: &Value, found: &'a [Person]) -> Option<&'a Person> {
    let principal = plain(principal(staff));
    if principal.is_empty() {
        return None;
    }
    let further: BTreeSet<String> = staff["aliases"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|alias| alias["name"].as_str())
        .map(plain)
        .collect();
    let gender = match staff["gender"].as_str() {
        Some("f") => Some("female"),
        Some("m") => Some("male"),
        _ => None,
    };
    let possible: Vec<_> = found
        .iter()
        .filter(|person| person.kind == 1 && person.career.iter().any(|c| c == "seiyu"))
        .filter(|person| gender.is_none() || person.gender.is_none() || person.gender.as_deref() == gender)
        .collect();
    let only = |people: Vec<&'a Person>| if let [one] = people.as_slice() { Some(*one) } else { None };
    let named: Vec<_> = possible.iter().copied().filter(|p| plain(&p.name) == principal).collect();
    if !named.is_empty() {
        return only(named);
    }
    only(
        possible
            .into_iter()
            .filter(|p| further.contains(&plain(&p.name)))
            .filter(|p| p.names().iter().any(|name| plain(name) == principal))
            .collect(),
    )
}
fn answer(value: &Value) -> Json<Value> {
    Json(json!({"image":value["image"],"source":value["source"]}))
}
/// Gives `{image, source}`, both null when nobody on Bangumi is certainly this person or no picture is there.
pub async fn portrait(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> std::result::Result<Json<Value>, ApiError> {
    crate::auth(&a, &h)?;
    if !exploration::valid_id(&id, 's') {
        return Err(ApiError("Invalid person".into()));
    }
    // Under this prefix the picture counts as one the collection refers to, which /api/artwork requires.
    let key = format!("exploration.v1.portrait.{id}");
    let fresh = |value: &Value| {
        let keep = if value["image"].is_null() { KEEP_MISSING } else { KEEP_FOUND };
        crate::db::now() - value["fetched_at"].as_i64().unwrap_or(0) < keep
    };
    if let Some(value) = exploration::cached(&a, &key)?.filter(fresh) {
        return Ok(answer(&value));
    }
    // Bangumi may take many seconds. The search goes on when the page is left, so that its answer is there next time.
    tokio::spawn(async move { look(&a, &id, &key, fresh).await })
        .await
        .map_err(|error| ApiError(error.to_string()))?
}
async fn look(
    a: &App,
    id: &str,
    key: &str,
    fresh: impl Fn(&Value) -> bool,
) -> std::result::Result<Json<Value>, ApiError> {
    let profile = exploration::load(a, "person", id, 1, false).await?;
    // A writer or painter who shares a voice actor's name must not get their face.
    let speaks = profile["works"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|work| work["va"].as_array().into_iter().flatten().any(|voice| voice["staff"]["id"] == id));
    if !speaks {
        return Ok(answer(&Value::Null));
    }
    // Two at a time: one slow answer does not hold up the next person, and Bangumi is not flooded.
    static ASKING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _turn = ASKING.acquire().await.map_err(|error| ApiError(error.to_string()))?;
    let previous = exploration::cached(a, key)?;
    if let Some(value) = previous.as_ref().filter(|value| fresh(value)) {
        return Ok(answer(value));
    }
    let staff = &profile["person"];
    let name = principal(staff).replace(char::is_whitespace, "");
    let found = match Client::public()?.voices(&name).await {
        Ok(found) => found,
        Err(error) => return previous.as_ref().map(answer).ok_or_else(|| error.into()),
    };
    let person = same(staff, &found);
    let value = json!({
        "image":person.and_then(|p| picture(&p.images)).map(|url| json!({"url":url})),
        "source":person.map(|p| format!("https://bgm.tv/person/{}", p.id)),
        "fetched_at":crate::db::now(),
    });
    exploration::save(a, key, &value)?;
    Ok(answer(&value))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn person(id: i64, name: &str, gender: &str, more: Value) -> Person {
        let url = format!("https://lain.bgm.tv/r/400/pic/crt/l/8c/3a/{id}_prsn_tP7Ll.jpg?r=1636505739");
        serde_json::from_value(json!({
            "id":id,"name":name,"type":1,"career":["seiyu"],"gender":gender,"infobox":more,
            "images":{"medium":url},
        }))
        .unwrap()
    }
    fn staff(original: &str, aliases: &[&str]) -> Value {
        let aliases: Vec<_> = aliases.iter().map(|name| json!({"name":name,"latin":null})).collect();
        json!({"id":"s1","name":"Latin","original":original,"gender":"f","aliases":aliases})
    }
    #[test]
    fn a_similar_name_is_somebody_else() {
        let names = json!([{"key":"别名","value":[{"k":"其他名义","v":"森谷こころ＝桃川春香"}]}]);
        let others =
            [person(7277, "佐々木未来", "female", names), person(2, "森谷里美", "female", json!([]))];
        assert!(same(&staff("森谷 うたね", &["森谷 うたね"]), &others).is_none());
    }
    #[test]
    fn the_same_name_is_found_whatever_its_spacing() {
        let found = [person(1, "田口仁志", "male", json!([])), person(5020, "田口宏子", "female", json!([]))];
        let one = same(&staff("田口 宏子", &[]), &found).unwrap();
        assert_eq!(one.id, 5020);
        assert_eq!(
            picture(&one.images).as_deref(),
            Some("https://lain.bgm.tv/r/400/pic/crt/l/8c/3a/5020_prsn_tP7Ll.jpg")
        );
    }
    #[test]
    fn namesakes_and_the_wrong_gender_are_not_guessed_at() {
        let twice = [person(1, "田口宏子", "female", json!([])), person(2, "田口 宏子", "female", json!([]))];
        assert!(same(&staff("田口 宏子", &[]), &twice).is_none());
        let man = [person(1, "田口宏子", "male", json!([]))];
        assert!(same(&staff("田口 宏子", &[]), &man).is_none());
    }
    #[test]
    fn another_name_counts_only_when_both_sides_know_it() {
        let listed = json!([{"key":"别名","value":[{"k":"本名","v":"横手久美子"}]}]);
        let known = [person(4937, "氷青", "female", listed)];
        let unknown = [person(4937, "氷青", "female", json!([]))];
        assert_eq!(same(&staff("横手 久美子", &["氷青"]), &known).unwrap().id, 4937);
        assert!(same(&staff("横手 久美子", &["氷青"]), &unknown).is_none());
        assert!(same(&staff("横手 久美子", &[]), &known).is_none());
    }
    #[test]
    fn someone_without_a_picture_has_none() {
        let mut one = person(1, "田口宏子", "female", json!([]));
        one.images = json!({"medium":""});
        assert!(picture(&one.images).is_none());
    }
    #[tokio::test]
    async fn a_saved_picture_needs_no_network_and_may_be_shown() {
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().join("state")).unwrap();
        let url = "https://lain.bgm.tv/r/400/pic/crt/l/8c/3a/5020_prsn_tP7Ll.jpg";
        let source = "https://bgm.tv/person/5020";
        let saved = json!({"image":{"url":url},"source":source,"fetched_at":crate::db::now()});
        exploration::save(&a, "exploration.v1.portrait.s5", &saved).unwrap();
        assert!(portrait(State(a.clone()), HeaderMap::new(), Path("s5".into())).await.is_err());
        let mut h = HeaderMap::new();
        h.insert("authorization", format!("Bearer {}", a.token).parse().unwrap());
        h.insert("host", "127.0.0.1".parse().unwrap());
        let Json(shown) = portrait(State(a.clone()), h, Path("s5".into())).await.map_err(|e| e.0).unwrap();
        assert_eq!(shown, json!({"image":{"url":url},"source":source}));
        let referenced: bool = a
            .db
            .read()
            .query_row("SELECT EXISTS(SELECT 1 FROM artwork_references WHERE url=?1)", [url], |r| r.get(0))
            .unwrap();
        assert!(referenced);
    }
}
