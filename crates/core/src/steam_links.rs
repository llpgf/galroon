//! The Steam page of a work, as its releases on VNDB name it. Nothing is guessed from titles: a work has a Steam page
//! here only when an official release of it says so. Read in the background, a hundred works at a time.
use crate::{exploration::valid_id, App};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{collections::BTreeMap, time::Duration};

type R<T> = Result<T, String>;
const AT_ONCE: i64 = 100;
/// Works come to Steam years after their release.
const AGAIN: i64 = 30 * 86400;
const SPACING: Duration = Duration::from_millis(1600);
/// More pages than a hundred works can have; past it something is wrong with the answers.
const PAGES: usize = 20;

fn sql<T>(result: rusqlite::Result<T>) -> R<T> {
    result.map_err(|e| e.to_string())
}
/// The number of a Steam page as VNDB writes it.
pub(crate) fn app_id(link: &Value) -> Option<u64> {
    if link["name"] != "steam" {
        return None;
    }
    link["id"]
        .as_u64()
        .or_else(|| link["id"].as_str()?.parse().ok())
        .filter(|id| (1..=9_999_999_999).contains(id))
}
/// What a release is of a work, best first. None for a trial, a patch or a translation nobody licensed.
pub(crate) fn rank(release: &Value, work: &Value) -> Option<u8> {
    if release["patch"] == true || release["official"] == false {
        return None;
    }
    match work["rtype"].as_str() {
        Some("complete") => Some(0),
        // One part of a work that is sold in parts.
        Some("partial") => Some(1),
        _ => None,
    }
}
/// The Steam pages of each work, the one to open first: the whole work before a part of it, on its own before a
/// bundle, and then whichever came first.
pub(crate) fn pages(releases: &[Value]) -> BTreeMap<String, Vec<u64>> {
    let mut found = BTreeMap::<String, Vec<(u8, usize, String, u64)>>::new();
    for release in releases {
        let works = release["vns"].as_array().map(Vec::as_slice).unwrap_or_default();
        let released = release["released"].as_str().unwrap_or("9999").to_owned();
        for id in release["extlinks"].as_array().into_iter().flatten().filter_map(app_id) {
            for work in works {
                let (Some(rank), Some(vndb)) = (rank(release, work), work["id"].as_str()) else { continue };
                found.entry(vndb.into()).or_default().push((rank, works.len(), released.clone(), id));
            }
        }
    }
    let order = |mut apps: Vec<(u8, usize, String, u64)>| {
        apps.sort();
        let mut ids = Vec::new();
        for (_, _, _, id) in apps {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        ids
    };
    found.into_iter().map(|(vndb, apps)| (vndb, order(apps))).collect()
}

fn pending(c: &Connection) -> R<Vec<String>> {
    let mut statement = sql(c.prepare_cached("SELECT DISTINCT w.vndb_id FROM works w LEFT JOIN settings s ON s.key='vndb.steam.'||w.vndb_id WHERE w.merged_into IS NULL AND w.vndb_id<>'' AND (s.key IS NULL OR json_extract(s.value,'$.checked')<?1) LIMIT ?2"))?;
    let rows = sql(statement.query_map(params![crate::db::now() - AGAIN, AT_ONCE], |r| r.get(0)))?;
    let ids = sql(rows.collect::<rusqlite::Result<Vec<String>>>())?;
    Ok(ids.into_iter().filter(|id| valid_id(id, 'v')).collect())
}
async fn ask(client: &reqwest::Client, base: &str, spacing: Duration, ids: &[String]) -> R<Vec<Value>> {
    let mut any = vec![json!("or")];
    any.extend(ids.iter().map(|id| json!(["vn", "=", ["id", "=", id]])));
    let mut releases = Vec::new();
    for page in 1..=PAGES {
        crate::vndb_rate::wait(spacing).await;
        let body = json!({"filters":["and",["extlink","=","steam"],any],"fields":"official,patch,released,vns.id,vns.rtype,extlinks{name,id}","results":100,"page":page});
        let response =
            client.post(format!("{base}/release")).json(&body).send().await.map_err(|e| e.to_string())?;
        if !response.status().is_success() {
            return Err(format!("VNDB answered {}", response.status()));
        }
        let answer: Value = response.json().await.map_err(|e| e.to_string())?;
        releases.extend(answer["results"].as_array().ok_or("VNDB sent no results")?.iter().cloned());
        if answer["more"] != true {
            return Ok(releases);
        }
    }
    // Half an answer would say of some works that they are not on Steam.
    Err("VNDB has more Steam releases than expected".into())
}
fn save(c: &mut Connection, ids: &[String], releases: &[Value]) -> R<()> {
    let mut pages = pages(releases);
    let tx = sql(c.transaction())?;
    for id in ids {
        let value = json!({"checked":crate::db::now(),"apps":pages.remove(id).unwrap_or_default()});
        sql(tx.execute(
            "INSERT INTO settings(key,value) VALUES('vndb.steam.'||?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![id, value.to_string()],
        ))?;
    }
    sql(tx.commit())
}
/// Ask for the next works. False when there are none.
async fn step(a: &App, client: &reqwest::Client, base: &str, spacing: Duration) -> R<bool> {
    let ids = pending(&a.db.read())?;
    if ids.is_empty() {
        return Ok(false);
    }
    let releases = ask(client, base, spacing, &ids).await?;
    save(&mut *a.db.lock().map_err(|e| e.to_string())?, &ids, &releases)?;
    Ok(true)
}

/// The Steam page of a work outside the collection, asked for when its page is opened.
pub async fn get(
    axum::extract::State(a): axum::extract::State<App>,
    h: axum::http::HeaderMap,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> crate::Result<Value> {
    crate::auth(&a, &h)?;
    if !valid_id(&id, 'v') {
        return Err(crate::say::VNDB_WORK_ID_INVALID.into());
    }
    let key = format!("vndb.steam.{id}");
    let fresh = |v: &Value| crate::db::now() - v["checked"].as_i64().unwrap_or(0) < AGAIN;
    let kept = crate::exploration::cached(&a, &key)?.filter(fresh);
    let kept = match kept {
        Some(kept) => kept,
        None => {
            let body = json!({"filters":["and",["extlink","=","steam"],["vn","=",["id","=",id]]],"fields":"official,patch,released,vns.id,vns.rtype,extlinks{name,id}","results":100});
            let answer = crate::exploration::query("release", body).await?;
            let releases = answer["results"].as_array().ok_or(crate::say::VNDB_NO_RESULTS)?;
            save(&mut *a.db.lock().map_err(|e| e.to_string())?, std::slice::from_ref(&id), releases)?;
            crate::exploration::cached(&a, &key)?.unwrap_or_default()
        }
    };
    Ok(axum::Json(json!({"steam_id":kept["apps"][0]})))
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
        loop {
            let wait = match step(&a, &client, &crate::matching::vndb_api(), SPACING).await {
                Ok(true) => 0,
                Ok(false) => 30,
                Err(error) => {
                    crate::diagnostics::record("warn", "steam.pages", &error, None);
                    600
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

    fn release(id: &str, released: &str, vns: &[(&str, &str)]) -> Value {
        let vns = vns.iter().map(|(id, rtype)| json!({"id":id,"rtype":rtype})).collect::<Vec<_>>();
        json!({"official":true,"patch":false,"released":released,"vns":vns,"extlinks":[{"name":"steam","id":id},{"name":"steamdb","id":id}]})
    }
    #[test]
    fn the_page_of_the_whole_work_comes_first_and_a_trial_never() {
        let mut fan = release("5", "2010-01-01", &[("v1", "complete")]);
        fan["official"] = json!(false);
        let mut patch = release("6", "2010-01-01", &[("v1", "complete")]);
        patch["patch"] = json!(true);
        let mut odd = release("7", "2010-01-01", &[("v1", "complete")]);
        odd["extlinks"] = json!([{"name":"steam","id":"7/../x"},{"name":"gog","id":"8"}]);
        let found = pages(&[
            release("1221010", "2020-01-17", &[("v1", "trial")]),
            release("20", "2012-01-01", &[("v1", "partial")]),
            release("30", "2013-01-01", &[("v1", "complete"), ("v2", "complete")]),
            release("1144400", "2020-02-14", &[("v1", "complete")]),
            release("40", "2021-01-01", &[("v1", "complete")]),
            release("51", "2016-01-01", &[("v3", "partial")]),
            release("50", "2015-01-01", &[("v3", "partial")]),
            fan,
            patch,
            odd,
        ]);
        assert_eq!(found["v1"], [1144400, 40, 30, 20]);
        assert_eq!(found["v2"], [30]);
        // Sold in chapters: the first of them.
        assert_eq!(found["v3"], [50, 51]);
        assert_eq!(found.len(), 3);
    }
    #[tokio::test]
    async fn every_work_is_asked_for_once_and_shows_its_steam_page() {
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().join("state")).unwrap();
        a.db.lock().unwrap().execute_batch("INSERT INTO works(id,title,original_title,vndb_id) VALUES('one','One','One','v1'),('two','Two','Two','v2'),('none','None','None','v3');INSERT INTO works(id,title,original_title,vndb_id,source_json) VALUES('own','Own','Own','v4','{\"_providers\":{\"steam\":{\"app_id\":77}}}');INSERT INTO works(id,title,original_title) VALUES('local','Local','Local');").unwrap();
        let router = Router::new()
            .route(
                "/release",
                post(|Json(body): Json<Value>| async move {
                    assert_eq!(body["filters"][2].as_array().unwrap().len(), 5, "only works on VNDB");
                    let first = body["page"] == 1;
                    let results = if first {
                        [
                            release("10", "2020", &[("v1", "complete")]),
                            release("40", "2020", &[("v4", "complete")]),
                        ]
                    } else {
                        [
                            release("20", "2020", &[("v2", "complete")]),
                            release("99", "2020", &[("v9", "complete")]),
                        ]
                    };
                    Json(json!({"more":first,"results":results}))
                }),
            )
            .route("/down/release", post(|| async { StatusCode::TOO_MANY_REQUESTS }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let client = reqwest::Client::new();
        let steam =
            |id: &str| crate::work_catalog::one(&a.db.read(), id).unwrap().unwrap()["steam_id"].clone();
        // A refusal is no answer: the works stay to be asked for.
        assert!(step(&a, &client, &format!("{base}/down"), Duration::ZERO).await.is_err());
        assert_eq!(steam("one"), Value::Null);
        assert!(step(&a, &client, &base, Duration::ZERO).await.unwrap());
        assert!(!step(&a, &client, &base, Duration::ZERO).await.unwrap());
        assert_eq!((steam("one"), steam("two")), (json!(10), json!(20)), "from both pages of the answer");
        assert_eq!((steam("none"), steam("local")), (Value::Null, Value::Null));
        assert_eq!(steam("own"), 77, "what was chosen by hand stays");
        a.db.lock()
            .unwrap()
            .execute("UPDATE works SET source_json=replace(source_json,'77','\"x\"')", [])
            .unwrap();
        assert_eq!(steam("own"), Value::Null, "a broken one is no link, not a broken collection");
        server.abort();
    }
}
