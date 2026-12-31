//! What VNDB's readers know about the works in the collection, for the statistics page: scores, how long a work takes,
//! its tags, who speaks whom, and the traits of its characters. Many works fit in one request, which needs no account.
//! The answers are kept apart from the works and change none of them.
use crate::App;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::atomic::{AtomicI64, AtomicU16, Ordering},
    time::Duration,
};

type R<T> = Result<T, String>;
/// VNDB limits how long its queries run, so works with everything about them come in small portions.
const WORKS: usize = 25;
const CASTS: usize = 10;
const TERMS: usize = 100;
/// Averages of many votes move slowly.
const AGAIN: i64 = 30 * 86400;
const SPACING: Duration = Duration::from_millis(1600);
/// The statistics page reads itself again every few seconds as long as something is on its way.
const LOOKING: i64 = 30;
#[derive(Default)]
pub(crate) struct Activity {
    looked: AtomicI64,
    /// Only expose a status code, never the request or response body.
    failed: AtomicU16,
}
impl Activity {
    pub fn looked_at(&self) -> Option<u16> {
        self.looked.store(crate::db::now(), Ordering::Relaxed);
        let status = self.failed.load(Ordering::Relaxed);
        (status != 0).then_some(status)
    }
}

fn sql<T>(result: rusqlite::Result<T>) -> R<T> {
    result.map_err(|e| e.to_string())
}
/// Those that were never asked for come first, so a new one does not wait for old ones to be renewed.
fn pending(c: &Connection, wanted: &str, kept: &str, most: usize) -> R<Vec<String>> {
    let mut statement = sql(c.prepare_cached(&format!("SELECT DISTINCT w.id,s.key IS NOT NULL FROM ({wanted}) w LEFT JOIN settings s ON s.key='{kept}'||w.id WHERE s.key IS NULL OR json_extract(s.value,'$.checked')<?1 ORDER BY 2 LIMIT ?2")))?;
    let rows = sql(statement.query_map(params![crate::db::now() - AGAIN, most as i64], |r| r.get(0)))?;
    let ids = sql(rows.collect::<rusqlite::Result<Vec<String>>>())?;
    Ok(ids.into_iter().filter(|id| known_id(id)).collect())
}
fn known_id(id: &str) -> bool {
    ['v', 'c'].into_iter().any(|kind| crate::exploration::valid_id(id, kind))
}
const OWNED: &str = "SELECT vndb_id id FROM works WHERE merged_into IS NULL AND vndb_id<>''";
/// A favourite character may come from a work that is not in the collection.
const CAST_OF: &str = "SELECT vndb_id id FROM works WHERE merged_into IS NULL AND vndb_id<>'' UNION ALL SELECT entity_id FROM entity_favourites WHERE entity_id GLOB 'c[0-9]*'";

/// The number in an identity such as `g32`: the kind of thing is known from where it is kept.
fn number(id: &Value) -> Option<u64> {
    id.as_str()?.get(1..)?.parse().ok()
}
/// Where to ask. Tests ask a stand-in without waiting.
struct Vndb<'a> {
    activity: &'a Activity,
    client: &'a reqwest::Client,
    base: &'a str,
    spacing: Duration,
}
impl Vndb<'_> {
    async fn ask(&self, what: &str, body: Value) -> R<(Vec<Value>, bool)> {
        let looking = || crate::db::now() - self.activity.looked.load(Ordering::Relaxed) < LOOKING;
        crate::vndb_rate::wait_aside(self.spacing, looking).await;
        let request = self.client.post(format!("{}/{what}", self.base)).json(&body);
        let response = request.send().await.map_err(|e| e.to_string())?;
        if !response.status().is_success() {
            self.activity.failed.store(response.status().as_u16(), Ordering::Relaxed);
            return Err(format!("VNDB answered {}", response.status()));
        }
        self.activity.failed.store(0, Ordering::Relaxed);
        let mut answer: Value = response.json().await.map_err(|e| e.to_string())?;
        let more = answer["more"] == true;
        match answer["results"].take() {
            Value::Array(results) => Ok((results, more)),
            _ => Err("VNDB sent no results".into()),
        }
    }
    /// Refresh known labels and categories on the same schedule as scores.
    async fn terms(&self, a: &App, ids: BTreeSet<String>) -> R<BTreeMap<String, Value>> {
        let mut unknown = Vec::new();
        {
            let c = a.db.read();
            let mut kept = sql(c.prepare_cached(
                "SELECT 1 FROM settings WHERE key='vndb.term.'||?1 AND json_extract(value,'$.checked')>=?2",
            ))?;
            for id in ids {
                if sql(kept.query_row(params![&id, crate::db::now() - AGAIN], |_| Ok(())).optional())?
                    .is_none()
                {
                    unknown.push(id);
                }
            }
        }
        let mut found = BTreeMap::new();
        for ids in unknown.chunks(TERMS) {
            let tags = ids[0].starts_with('g');
            let (what, fields) =
                if tags { ("tag", "name,category") } else { ("trait", "name,group_name,sexual") };
            let body = json!({"filters":any(ids),"fields":fields,"results":TERMS});
            for term in self.ask(what, body).await?.0 {
                let Some(id) = term["id"].as_str() else { continue };
                let group = if tags { &term["category"] } else { &term["group_name"] };
                let sexual = term["sexual"] == true || term["category"] == "ero";
                found.insert(
                    format!("vndb.term.{id}"),
                    json!({"name":term["name"],"group":group,"sexual":sexual,"checked":crate::db::now()}),
                );
            }
        }
        Ok(found)
    }
}
fn any(ids: &[String]) -> Value {
    let mut any = vec![json!("or")];
    any.extend(ids.iter().map(|id| match id.starts_with('v') {
        true => json!(["vn", "=", ["id", "=", id]]),
        false => json!(["id", "=", id]),
    }));
    any.into()
}
/// Keep the original spoiler-free fields for older clients and retain the full membership from the same answer.
fn memberships(terms: &Value, labels: &mut BTreeSet<String>) -> (BTreeSet<u64>, BTreeSet<u64>) {
    let mut plain = BTreeSet::new();
    let mut all = BTreeSet::new();
    for term in terms.as_array().into_iter().flatten().filter(|t| t["lie"] != true) {
        let (Some(id), Some(at)) = (term["id"].as_str(), number(&term["id"])) else { continue };
        labels.insert(id.to_owned());
        all.insert(at);
        if term["spoiler"] == 0 {
            plain.insert(at);
        }
    }
    (plain, all)
}
fn save(a: &App, values: BTreeMap<String, Value>) -> R<()> {
    let mut c = a.db.lock().map_err(|e| e.to_string())?;
    let tx = sql(c.transaction())?;
    for (key, value) in values {
        sql(tx.execute(
            "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![key, value.to_string()],
        ))?;
    }
    sql(tx.commit())
}
/// Scores, tags and voices of the next works. False when there are none.
async fn works(a: &App, vndb: &Vndb<'_>, part: usize) -> R<bool> {
    let ids = pending(&a.db.read(), OWNED, "vndb.score.", (WORKS / part).max(1))?;
    if ids.is_empty() {
        return Ok(false);
    }
    let mut any = vec![json!("or")];
    any.extend(ids.iter().map(|id| json!(["id", "=", id])));
    let fields = "rating,votecount,length_minutes,tags.id,tags.spoiler,tags.lie,va.staff.id,va.character.id";
    let (found, _) = vndb.ask("vn", json!({"filters":any,"fields":fields,"results":WORKS})).await?;
    let mut terms = BTreeSet::new();
    let mut values = BTreeMap::new();
    for id in ids {
        // One that VNDB no longer has is not asked for again and again either.
        let vn = found.iter().find(|v| v["id"] == *id).unwrap_or(&Value::Null);
        let (tags, all_tags) = memberships(&vn["tags"], &mut terms);
        let voices = vn["va"].as_array().into_iter().flatten();
        let voices =
            voices.filter_map(|va| Some([number(&va["staff"]["id"])?, number(&va["character"]["id"])?]));
        let voices = voices.collect::<BTreeSet<_>>();
        values.insert(format!("vndb.score.{id}"), json!({
            "checked":crate::db::now(), "unavailable":vn.is_null(),
            "rating":vn["rating"].as_f64(), "votes":vn["votecount"].as_i64(), "minutes":vn["length_minutes"].as_i64(),
            "tags":tags, "all_tags":all_tags, "voices":voices
        }));
    }
    values.extend(vndb.terms(a, terms).await?);
    save(a, values)?;
    Ok(true)
}
/// The characters of the next works, or the next favourite characters. False when there are none.
async fn casts(a: &App, vndb: &Vndb<'_>, part: usize) -> R<bool> {
    let ids = pending(&a.db.read(), CAST_OF, "vndb.cast.", (CASTS / part).max(1))?;
    if ids.is_empty() {
        return Ok(false);
    }
    let mut casts = ids.iter().map(|id| (id.clone(), (Vec::new(), Vec::new()))).collect::<BTreeMap<_, _>>();
    let mut terms = BTreeSet::new();
    for page in 1u32.. {
        let fields = "age,traits.id,traits.spoiler,traits.lie,vns.id,vns.spoiler";
        let body = json!({"filters":any(&ids),"fields":fields,"results":100,"page":page,"sort":"id"});
        let (found, more) = vndb.ask("character", body).await?;
        for character in found {
            let (Some(id), Some(at)) = (character["id"].as_str(), number(&character["id"])) else { continue };
            let (traits, all_traits) = memberships(&character["traits"], &mut terms);
            let age = character["age"].as_i64();
            // That someone appears in a work can be a surprise as well.
            let mut places = BTreeMap::from([(id, true)]);
            for vn in character["vns"].as_array().into_iter().flatten() {
                if let Some(place) = vn["id"].as_str() {
                    *places.entry(place).or_default() |= vn["spoiler"] == 0;
                }
            }
            for (place, visible) in places {
                if let Some((plain, all)) = casts.get_mut(place) {
                    all.push(json!([at, age, all_traits]));
                    if visible {
                        plain.push(json!([at, age, traits]));
                    }
                }
            }
        }
        if !more {
            break;
        }
    }
    let kept = casts.into_iter().map(|(id, (plain, all))| {
        (
            format!("vndb.cast.{id}"),
            json!({
                "checked":crate::db::now(),"characters":plain,"all_characters":all
            }),
        )
    });
    let mut values = kept.collect::<BTreeMap<_, _>>();
    values.extend(vndb.terms(a, terms).await?);
    save(a, values)?;
    Ok(true)
}
/// Scores first: they are what most of the page shows. `part` asks for that much less at a time.
async fn step(a: &App, vndb: &Vndb<'_>, part: usize) -> R<bool> {
    Ok(works(a, vndb, part).await? || casts(a, vndb, part).await?)
}

pub struct Worker(tokio::task::JoinHandle<()>);
impl Worker {
    pub fn request_stop(&self) {
        self.0.abort();
    }
}
pub fn start(a: App) -> Worker {
    Worker(tokio::spawn(async move {
        let Ok(client) = reqwest::Client::builder().timeout(Duration::from_secs(25)).build() else { return };
        let (mut failures, mut part) = (0, 1);
        loop {
            let base = crate::matching::vndb_api();
            let vndb = Vndb { activity: &a.statistics, client: &client, base: &base, spacing: SPACING };
            let wait = match step(&a, &vndb, part).await {
                Ok(true) => {
                    failures = 0;
                    0
                }
                Ok(false) => {
                    (failures, part) = (0, 1);
                    30
                }
                Err(error) => {
                    crate::diagnostics::record("warn", "statistics.scores", &error, None);
                    // VNDB gives up on questions that take it too long. Smaller ones get through.
                    // They stay small until everything has arrived.
                    part = (part * 2).min(WORKS);
                    failures = (failures + 1).min(5);
                    [15, 60, 300, 600, 600][failures - 1]
                }
            };
            tokio::time::sleep(Duration::from_secs(wait)).await;
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{http::StatusCode, routing::post, Json, Router};

    #[tokio::test]
    async fn everything_is_asked_for_once_and_a_refusal_is_no_answer() {
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().join("state")).unwrap();
        a.db.lock().unwrap().execute_batch("INSERT INTO works(id,title,original_title,vndb_id) VALUES('album','WHITE ALBUM2','WHITE ALBUM2','v7771'),('gone','Gone','Gone','v2');INSERT INTO works(id,title,original_title) VALUES('local','Local','Local');
            INSERT INTO entity_favourites(entity_id,added,data) VALUES('c9',1,'{}'),('s5',1,'{}');").unwrap();
        let term = |id: &str, spoiler: i64, rating: f64| json!({"id":id,"spoiler":spoiler,"lie":false,"rating":rating});
        let album = json!({"id":"v7771","rating":90,"votecount":4809,"length_minutes":4800,
            "tags":[term("g1", 0, 2.5), term("g2", 2, 2.9), term("g3", 0, 0.4)],
            "va":[{"staff":{"id":"s5"},"character":{"id":"c7"}}]});
        let cast = json!([
            {"id":"c7","age":20,"traits":[term("i1", 0, 0.0),term("i2", 1, 0.0)],"vns":[{"id":"v7771","spoiler":0}]},
            {"id":"c8","age":null,"traits":[],"vns":[{"id":"v7771","spoiler":2}]},
            {"id":"c9","age":null,"traits":[term("i1", 0, 0.0)],"vns":[{"id":"v999","spoiler":0}]},
        ]);
        let results = |rows: Value| Json(json!({"more":false,"results":rows}));
        let router = Router::new()
            .route(
                "/vn",
                post(move |Json(body): Json<Value>| async move {
                    assert_eq!(
                        body["filters"].as_array().unwrap().len(),
                        3,
                        "only works on VNDB, in one request"
                    );
                    results(json!([album]))
                }),
            )
            .route(
                "/character",
                post(move |Json(body): Json<Value>| async move {
                    assert_eq!(body["filters"].as_array().unwrap().len(), 4, "two works and the favourite");
                    results(cast)
                }),
            )
            .route(
                "/tag",
                post(move |Json(body): Json<Value>| async move {
                    assert_eq!(body["filters"], json!(["or", ["id", "=", "g1"],["id","=","g2"],["id","=","g3"]]));
                    results(json!([{"id":"g1","name":"Drama","category":"cont"},{"id":"g3","name":"New","category":"ero"}]))
                }),
            )
            .route(
                "/trait",
                post(move |Json(body): Json<Value>| async move {
                    assert_eq!(body["filters"], json!(["or", ["id", "=", "i1"],["id","=","i2"]]));
                    results(json!([{"id":"i1","name":"Black","group_name":"Hair","sexual":false}]))
                }),
            )
            .route("/down/vn", post(|| async { StatusCode::TOO_MANY_REQUESTS }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let client = reqwest::Client::new();
        let revisions = || -> String {
            a.db.read().query_row("SELECT json_group_array(revision) FROM works", [], |r| r.get(0)).unwrap()
        };
        let before = revisions();
        let down = format!("{base}/down");
        let denied = Vndb { activity: &a.statistics, client: &client, base: &down, spacing: Duration::ZERO };
        assert!(step(&a, &denied, 1).await.is_err());
        assert_eq!(a.statistics.looked_at(), Some(429));
        let vndb = Vndb { base: &base, ..denied };
        assert!(step(&a, &vndb, 1).await.unwrap());
        assert_eq!(a.statistics.looked_at(), None);
        assert!(step(&a, &vndb, 1).await.unwrap());
        assert!(!step(&a, &vndb, 1).await.unwrap());
        let kept = |key: &str| -> Value {
            let raw: String =
                a.db.read()
                    .query_row("SELECT value FROM settings WHERE key='vndb.'||?1", [key], |r| r.get(0))
                    .unwrap();
            serde_json::from_str(&raw).unwrap()
        };
        let score = kept("score.v7771");
        assert_eq!((&score["rating"], &score["minutes"]), (&json!(90.0), &json!(4800)));
        // Keep low-rated tags too, excluding spoilers.
        assert_eq!((&score["tags"], &score["voices"]), (&json!([1, 3]), &json!([[5, 7]])));
        assert_eq!(kept("score.v2")["rating"], Value::Null);
        assert_eq!(kept("score.v2")["unavailable"], true);
        assert_eq!(score["all_tags"], json!([1, 2, 3]));
        assert_eq!(kept("cast.v7771")["characters"], json!([[7, 20, [1]]]));
        assert_eq!(kept("cast.v7771")["all_characters"], json!([[7, 20, [1, 2]], [8, null, []]]));
        assert_eq!(kept("cast.c9")["characters"], json!([[9, null, [1]]]));
        let label = kept("term.i1");
        assert_eq!(
            (label["name"].as_str(), label["group"].as_str(), label["sexual"].as_bool()),
            (Some("Black"), Some("Hair"), Some(false))
        );
        assert!(label["checked"].as_i64().unwrap() > 0);
        assert_eq!(revisions(), before);
        server.abort();
    }
}
