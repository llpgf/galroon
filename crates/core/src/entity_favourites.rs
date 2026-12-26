//! Characters, people and companies the user marked as favourites, by their VNDB identity.
use crate::{ApiError, App};
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    Json,
};
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};

pub fn migrate(c: &Connection) -> rusqlite::Result<()> {
    // `data` is what the list shows without asking VNDB: {id, name, original, image}. Its picture counts as one the
    // collection refers to, which /api/artwork requires.
    c.execute_batch("CREATE TABLE IF NOT EXISTS entity_favourites(entity_id TEXT PRIMARY KEY,added INTEGER NOT NULL,data TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS favourite_artwork_insert AFTER INSERT ON entity_favourites WHEN json_extract(NEW.data,'$.image.url') IS NOT NULL BEGIN INSERT OR IGNORE INTO artwork_references(url,source) VALUES(json_extract(NEW.data,'$.image.url'),'favourite.'||NEW.entity_id); END;
    CREATE TRIGGER IF NOT EXISTS favourite_artwork_update AFTER UPDATE OF data ON entity_favourites WHEN json_extract(NEW.data,'$.image.url') IS NOT NULL BEGIN INSERT OR IGNORE INTO artwork_references(url,source) VALUES(json_extract(NEW.data,'$.image.url'),'favourite.'||NEW.entity_id); END;
    CREATE TRIGGER IF NOT EXISTS favourite_artwork_delete AFTER DELETE ON entity_favourites BEGIN DELETE FROM artwork_references WHERE source='favourite.'||OLD.entity_id; END;")
}
/// What VNDB calls the kind of thing this id names.
pub(crate) fn kind(id: &str) -> Option<&'static str> {
    [('c', "character"), ('s', "person"), ('p', "company")]
        .into_iter()
        .find(|(prefix, _)| crate::exploration::valid_id(id, *prefix))
        .map(|(_, kind)| kind)
}
/// The part of a VNDB entry that is kept with a favourite.
pub(crate) fn card(entry: &Value) -> Value {
    json!({"id":entry["id"],"name":entry["name"],"original":entry["original"],"image":entry["image"]})
}
pub(crate) fn add(c: &Connection, id: &str, card: &Value) -> rusqlite::Result<()> {
    c.execute(
        "INSERT OR IGNORE INTO entity_favourites(entity_id,added,data) VALUES(?1,?2,?3)",
        params![id, crate::db::now(), card.to_string()],
    )?;
    Ok(())
}
/// Gives a favourite that has no picture the one of this card.
pub(crate) fn illustrate(c: &Connection, id: &str, card: &Value) -> rusqlite::Result<()> {
    if !card["image"].is_null() {
        c.execute("UPDATE entity_favourites SET data=json_set(data,'$.image',json(?2)) WHERE entity_id=?1 AND json_extract(data,'$.image') IS NULL",params![id,card["image"].to_string()])?;
    }
    Ok(())
}
pub(crate) fn remove(c: &Connection, id: &str) -> rusqlite::Result<()> {
    c.execute("DELETE FROM entity_favourites WHERE entity_id=?1", [id])?;
    Ok(())
}
pub(crate) fn has(c: &Connection, id: &str) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS(SELECT 1 FROM entity_favourites WHERE entity_id=?1)", [id], |r| r.get(0))
}
/// Name and picture from VNDB, or from what is saved of it.
pub(crate) async fn lookup(a: &App, id: &str) -> Result<Value, ApiError> {
    let kind = kind(id).ok_or_else(|| ApiError("Invalid entity identity".into()))?;
    let (found, error) = crate::exploration::load_entities(a, kind, &[id.to_owned()]).await?;
    match found.first() {
        Some(entry) => Ok(card(&entry[kind])),
        None => Err(ApiError(error.unwrap_or_else(|| crate::say::VNDB_ENTRY_NOT_FOUND.into()))),
    }
}
/// What a card lacks to be shown: the photograph found for a person, the name the user gave, and its kind.
pub(crate) fn present(
    c: &Connection,
    id: &str,
    kind: &str,
    item: &mut Value,
    portrait: Option<String>,
) -> Result<(), ApiError> {
    if item["image"].is_null() {
        if let Some(found) = portrait.and_then(|p| serde_json::from_str::<Value>(&p).ok()) {
            item["image"] = found["image"].clone();
        }
    }
    let fields = crate::entity_overrides::Fields {
        name: crate::entity_overrides::read(c, id)?.1.name,
        description: None,
    };
    crate::entity_overrides::project(item, &fields);
    item["kind"] = json!(kind);
    Ok(())
}
/// Every favourite, the latest first.
pub async fn list(State(a): State<App>, h: HeaderMap) -> crate::Result<Value> {
    crate::blocking_read(&a, &h, |c| {
        // VNDB has no photographs of people; the one found for their page is shown here too.
        let mut q = c.prepare("SELECT f.entity_id,f.added,f.data,p.value FROM entity_favourites f LEFT JOIN settings p ON p.key='exploration.v1.portrait.'||f.entity_id ORDER BY f.added DESC,f.rowid DESC")?;
        let rows = q
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut items = Vec::with_capacity(rows.len());
        for (id, added, data, portrait) in rows {
            let Some(kind) = kind(&id) else { continue };
            let mut item: Value = serde_json::from_str(&data).unwrap_or(json!({"id":id,"name":id}));
            present(c, &id, kind, &mut item, portrait)?;
            item["added"] = json!(added);
            items.push(item);
        }
        Ok(Json(json!({"items":items})))
    })
    .await
}
pub async fn get(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> crate::Result<Value> {
    if kind(&id).is_none() {
        return Err(ApiError("Invalid entity identity".into()));
    }
    crate::blocking_read(&a, &h, move |c| Ok(Json(json!({"favourite":has(c, &id)?})))).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Mark {
    favourite: bool,
}
/// Says what should be so, so sending it twice does no harm.
pub async fn set(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Mark>,
) -> crate::Result<Value> {
    crate::auth(&a, &h)?;
    if kind(&id).is_none() {
        return Err(ApiError("Invalid entity identity".into()));
    }
    let known = has(&a.db.read(), &id)?;
    if input.favourite && !known {
        let card = lookup(&a, &id).await?;
        add(&*a.db.lock().map_err(|e| ApiError(e.to_string()))?, &id, &card)?;
    } else if !input.favourite && known {
        remove(&*a.db.lock().map_err(|e| ApiError(e.to_string()))?, &id)?;
    }
    Ok(Json(json!({"favourite":input.favourite})))
}
#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use tower::ServiceExt;
    async fn ask(a: &App, method: &str, path: &str, body: Value) -> (u16, Value) {
        let request = axum::http::Request::builder()
            .method(method)
            .uri(path)
            .header("host", "127.0.0.1")
            .header("authorization", format!("Bearer {}", a.token))
            .header("content-type", "application/json")
            .body(if method == "GET" { Body::empty() } else { Body::from(body.to_string()) })
            .unwrap();
        let response = crate::router(a.clone()).oneshot(request).await.unwrap();
        let status = response.status().as_u16();
        let bytes = axum::body::to_bytes(response.into_body(), 1 << 20).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }
    #[tokio::test]
    async fn marking_keeps_the_name_and_picture_and_is_undone_whole() {
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().join("state")).unwrap();
        let url = "https://t.vndb.org/ch/81/70581.jpg";
        let page = json!({"character":{"id":"c553","name":"Kasugano Sora","original":"春日野 穹","description":"Long","image":{"url":url,"sexual":0,"violence":0}},"works":[]});
        crate::exploration::save(&a, "exploration.v3.character.c553.1", &page).unwrap();
        let seq = || crate::catalog_changes::seq(&a.db.read()).unwrap();
        assert_eq!(ask(&a, "GET", "/api/favourites/c553", Value::Null).await.1, json!({"favourite":false}));
        let before = seq();
        for _ in 0..2 {
            let (status, body) = ask(&a, "POST", "/api/favourites/c553", json!({"favourite":true})).await;
            assert_eq!((status, body), (200, json!({"favourite":true})));
        }
        assert_eq!(seq(), before + 1, "other windows hear about it once");
        // The saved VNDB page may go; the favourite still has its picture.
        a.db.lock().unwrap().execute("DELETE FROM settings WHERE key LIKE 'exploration.%'", []).unwrap();
        let items = ask(&a, "GET", "/api/favourites", Value::Null).await.1["items"].clone();
        assert_eq!(items[0]["original"], "春日野 穹");
        assert_eq!((&items[0]["kind"], &items[0]["image"]["url"]), (&json!("character"), &json!(url)));
        assert!(items[0]["description"].is_null());
        let referred = || {
            a.db.read()
                .query_row("SELECT count(*) FROM artwork_references WHERE url=?1", [url], |r| {
                    r.get::<_, i64>(0)
                })
                .unwrap()
        };
        assert_eq!(referred(), 1);
        assert_eq!(ask(&a, "POST", "/api/favourites/c553", json!({"favourite":false})).await.0, 200);
        assert_eq!(ask(&a, "GET", "/api/favourites", Value::Null).await.1, json!({"items":[]}));
        assert_eq!(referred(), 0);
        for id in ["v1", "c", "c1x", "x9"] {
            let path = format!("/api/favourites/{id}");
            assert_eq!(ask(&a, "POST", &path, json!({"favourite":true})).await.0, 400, "{id}");
        }
    }
}
