//! The titles a work has in other languages on VNDB, so that search knows them: 「白色相簿2」 for WHITE ALBUM2. A
//! hundred works fit in one request. They are names to search by and change no work.
use crate::App;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::time::Duration;

type R<T> = Result<T, String>;
const AT_ONCE: i64 = 100;
/// Works get translated later.
const AGAIN: i64 = 90 * 86400;
const SPACING: Duration = Duration::from_millis(1600);

fn sql<T>(result: rusqlite::Result<T>) -> R<T> {
    result.map_err(|e| e.to_string())
}
fn pending(c: &Connection) -> R<Vec<String>> {
    let mut statement = sql(c.prepare_cached("SELECT DISTINCT w.vndb_id FROM works w LEFT JOIN settings s ON s.key='vndb.titles.'||w.vndb_id WHERE w.merged_into IS NULL AND w.vndb_id<>'' AND (s.key IS NULL OR json_extract(s.value,'$.checked')<?1) LIMIT ?2"))?;
    let rows = sql(statement.query_map(params![crate::db::now() - AGAIN, AT_ONCE], |r| r.get(0)))?;
    let ids = sql(rows.collect::<rusqlite::Result<Vec<String>>>())?;
    Ok(ids.into_iter().filter(|id| crate::exploration::valid_id(id, 'v')).collect())
}
/// Ask for the next works. False when there are none.
async fn step(a: &App, client: &reqwest::Client, base: &str, spacing: Duration) -> R<bool> {
    let ids = pending(&a.db.read())?;
    if ids.is_empty() {
        return Ok(false);
    }
    crate::vndb_rate::wait(spacing).await;
    let mut any = vec![json!("or")];
    any.extend(ids.iter().map(|id| json!(["id", "=", id])));
    let body = json!({"filters":any,"fields":"titles{lang,title}","results":AT_ONCE});
    let response = client.post(format!("{base}/vn")).json(&body).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("VNDB answered {}", response.status()));
    }
    let answer: Value = response.json().await.map_err(|e| e.to_string())?;
    let found = answer["results"].as_array().ok_or("VNDB sent no results")?;
    let mut c = a.db.lock().map_err(|e| e.to_string())?;
    let tx = sql(c.transaction())?;
    for id in ids {
        let titles = found.iter().find(|v| v["id"] == *id).and_then(|v| v["titles"].as_array());
        // The Japanese title is the work's own already.
        let titles =
            titles.into_iter().flatten().filter(|t| t["lang"] != "ja").filter_map(|t| t["title"].as_str());
        let value =
            json!({"checked":crate::db::now(),"titles":titles.collect::<std::collections::BTreeSet<_>>()});
        sql(tx.execute(
            "INSERT INTO settings(key,value) VALUES('vndb.titles.'||?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![id, value.to_string()],
        ))?;
    }
    sql(tx.commit())?;
    drop(c);
    a.finder.tell();
    Ok(true)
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
                    crate::diagnostics::record("warn", "search.titles", &error, None);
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

    #[tokio::test]
    async fn works_are_found_by_their_translated_titles() {
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().join("state")).unwrap();
        a.db.lock().unwrap().execute_batch("INSERT INTO works(id,title,original_title,vndb_id) VALUES('album','WHITE ALBUM2','WHITE ALBUM2','v7771'),('gone','Gone','Gone','v2');INSERT INTO works(id,title,original_title) VALUES('local','Local','Local');").unwrap();
        let router = Router::new().route(
            "/vn",
            post(|Json(body): Json<Value>| async move {
                assert_eq!(body["filters"].as_array().unwrap().len(), 3, "only works on VNDB, in one request");
                Json(json!({"more":false,"results":[{"id":"v7771","titles":[{"lang":"ja","title":"WHITE ALBUM2"},{"lang":"zh-Hans","title":"白色相簿2"}]}]}))
            }),
        ).route("/down/vn", post(|| async { StatusCode::TOO_MANY_REQUESTS }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let client = reqwest::Client::new();
        let find = |query: &str| super::super::works(&a, query).map_err(|e| e.0).unwrap();
        assert!(find("白色相簿").is_empty());
        // A refusal is no answer: the works stay to be asked for.
        assert!(step(&a, &client, &format!("{base}/down"), Duration::ZERO).await.is_err());
        assert!(step(&a, &client, &base, Duration::ZERO).await.unwrap());
        assert!(!step(&a, &client, &base, Duration::ZERO).await.unwrap(), "each work is asked for once");
        for query in ["白色相簿", "白色相簿２", "白相簿2"] {
            assert_eq!(find(query).into_iter().collect::<Vec<_>>(), ["album"], "{query}");
        }
        server.abort();
    }
}
