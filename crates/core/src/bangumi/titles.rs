//! Chinese titles from Bangumi for works that are not in the person's Bangumi collection, so that search knows them.
//! Each is looked up once with the connected account, which decides whether Bangumi shows adult games. Only the one
//! game with the same title and the same release day counts. The answer is a name to search by: it links nothing, is
//! not synced and changes no work. The score that comes with it is for the statistics; titles found before scores
//! were kept are looked up once more.
use super::{remote::Client, remote::Subject, store::compact, Error, Result};
use crate::App;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use std::time::Duration;

const AT_ONCE: usize = 5;
const SPACING: Duration = Duration::from_millis(1200);
/// Bangumi may know a work later that it does not know now.
const AGAIN: i64 = 90 * 86400;

struct Pending {
    work: String,
    titles: Vec<String>,
    released: String,
}
fn pending(c: &Connection) -> Result<Option<Pending>> {
    let row = c
        .prepare_cached("SELECT w.id,w.title,w.original_title,w.released FROM works w LEFT JOIN settings s ON s.key='bangumi.title.'||w.id WHERE w.merged_into IS NULL AND length(w.released)=10 AND NOT EXISTS(SELECT 1 FROM bangumi_links l JOIN bangumi_remote r ON r.subject_id=l.subject_id WHERE l.work_id=w.id) AND (s.key IS NULL OR json_extract(s.value,'$.subject') IS NULL AND json_extract(s.value,'$.checked')<?1 OR json_extract(s.value,'$.subject') IS NOT NULL AND json_type(s.value,'$.score') IS NULL) ORDER BY s.key IS NOT NULL,w.rowid DESC LIMIT 1")?
        .query_row([crate::db::now() - AGAIN], |r| {
            Ok(Pending { work: r.get(0)?, titles: vec![r.get(2)?, r.get(1)?], released: r.get(3)? })
        })
        .optional()?;
    Ok(row.map(|mut p| {
        p.titles.retain(|t| !t.trim().is_empty());
        p
    }))
}
fn same<'a>(work: &Pending, found: &'a [Subject]) -> Option<&'a Subject> {
    let titles = work.titles.iter().map(|t| compact(t)).filter(|t| !t.is_empty()).collect::<Vec<_>>();
    let mut same = found.iter().filter(|s| {
        s.kind == 4
            && s.date.as_deref() == Some(&*work.released)
            && [&s.name, &s.name_cn].into_iter().any(|name| titles.contains(&compact(name)))
    });
    // Two games of one name and day cannot be told apart.
    same.next().filter(|_| same.next().is_none())
}
/// Look up the next few works, while syncing by itself is on. An error leaves them for later.
pub async fn some(a: &App) -> Result<()> {
    // Someone who syncs by hand has not asked for requests in their name.
    let automatic = super::store::account(&a.db.read())?.is_some_and(|account| account.automatic);
    if !automatic || pending(&a.db.read())?.is_none() {
        return Ok(());
    }
    let client = super::client(a, &super::connected(a)?)?;
    for _ in 0..AT_ONCE {
        if !step(a, &client).await? {
            break;
        }
        tokio::time::sleep(SPACING).await;
    }
    Ok(())
}
/// What an earlier look found, if it found the work.
fn known(c: &Connection, work: &str) -> Result<Option<serde_json::Value>> {
    let value = c
        .prepare_cached("SELECT value FROM settings WHERE key='bangumi.title.'||?1 AND json_extract(value,'$.subject') IS NOT NULL")?
        .query_row([work], |r| r.get::<_, String>(0))
        .optional()?;
    Ok(value.and_then(|value| serde_json::from_str(&value).ok()))
}
async fn step(a: &App, client: &Client) -> Result<bool> {
    let Some(work) = pending(&a.db.read())? else { return Ok(false) };
    let found = match work.titles.first() {
        Some(title) => client.search(title).await?,
        None => Vec::new(),
    };
    let mut value = json!({"checked":crate::db::now()});
    if let Some(subject) = same(&work, &found) {
        value["subject"] = json!(subject.id);
        value["name"] = json!(subject.name);
        value["name_cn"] = json!(subject.name_cn);
        value["score"] = json!(subject.score());
        value["rank"] = json!(subject.rank());
    } else if let Some(mut known) = known(&a.db.read(), &work.work)? {
        // It was found once, so its title stays as good as it was.
        known["checked"] = value["checked"].take();
        known["score"] = serde_json::Value::Null;
        value = known;
    }
    a.db.lock().map_err(|e| Error(e.to_string()))?.execute(
        "INSERT INTO settings(key,value) VALUES('bangumi.title.'||?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![work.work, value.to_string()],
    )?;
    a.finder.tell();
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{extract::State, routing::post, Json, Router};
    use serde_json::Value;
    use std::sync::{Arc, Mutex};

    fn subject(id: i64, name: &str, cn: &str, date: &str) -> Value {
        json!({"id":id,"name":name,"name_cn":cn,"date":date,"type":4})
    }
    #[tokio::test]
    async fn only_the_same_title_and_day_gives_a_chinese_title_and_nothing_else_changes() {
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().join("state")).unwrap();
        a.db.lock().unwrap().execute_batch("INSERT INTO works(id,title,original_title,released) VALUES
            ('hit','Sakura no Uta','サクラノ詩 -櫻の森の上を舞う-','2015-10-23'),('other-day','Isaku','遺作','1995-08-25'),
            ('two','Twins','ふたご','2001-01-01'),('undated','Some Day','いつか','2001'),
            ('named','Named','名前','2003-03-03'),('renamed','Renamed','昔の名','2004-04-04');
            INSERT INTO settings(key,value) VALUES('bangumi.title.named','{\"checked\":1,\"subject\":5,\"name_cn\":\"名字\"}'),('bangumi.title.renamed','{\"checked\":1,\"subject\":6,\"name_cn\":\"旧名\"}');
            INSERT INTO works(id,title,original_title,released) VALUES('linked','Linked','リンク','2002-02-02');
            INSERT INTO bangumi_links(work_id,subject_id) VALUES('linked',9); INSERT INTO bangumi_remote VALUES(9,1,'{\"id\":9,\"name\":\"リンク\",\"name_cn\":\"林克\"}');").unwrap();
        let asked = Arc::new(Mutex::new(Vec::<Value>::new()));
        let answers = json!({"data":[
            subject(1, "サクラノ詩　−櫻の森の上を舞う−", "樱之诗 在樱花之森上飞舞", "2015-10-23"),
            subject(2, "遺作", "遗作", "2020-01-01"),
            subject(3, "ふたご", "双子", "2001-01-01"), subject(4, "ふたご", "双胞胎", "2001-01-01"),
            {"id":5,"name":"名前","name_cn":"名字","date":"2003-03-03","type":4,"score":7.5,"rank":12},
        ]});
        let router = Router::new()
            .route(
                "/v0/search/subjects",
                post(
                    |State((asked, answers)): State<(Arc<Mutex<Vec<Value>>>, Value)>,
                     Json(body): Json<Value>| async move {
                        asked.lock().unwrap().push(body);
                        Json(answers)
                    },
                ),
            )
            .with_state((asked.clone(), answers));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let client = Client::at("generated-test-token".into(), base).unwrap();
        let before: String = snapshot(&a);
        while step(&a, &client).await.unwrap() {}
        assert_eq!(asked.lock().unwrap().len(), 5, "each work once, neither linked nor undated ones");
        assert_eq!(asked.lock().unwrap()[0]["filter"], json!({"type":[4]}));
        let cn = |id: &str| -> Option<String> {
            a.db.read()
                .query_row(
                    "SELECT json_extract(value,'$.name_cn') FROM settings WHERE key='bangumi.title.'||?1",
                    [id],
                    |r| r.get(0),
                )
                .unwrap()
        };
        assert_eq!(cn("hit").as_deref(), Some("樱之诗 在樱花之森上飞舞"));
        assert_eq!(cn("other-day"), None);
        assert_eq!(cn("two"), None);
        // A title from before scores were kept gets its score, and stays when it is not found again.
        assert_eq!((cn("named").as_deref(), cn("renamed").as_deref()), (Some("名字"), Some("旧名")));
        let score = |id: &str| -> Option<f64> {
            a.db.read()
                .query_row(
                    "SELECT json_extract(value,'$.score') FROM settings WHERE key='bangumi.title.'||?1",
                    [id],
                    |r| r.get(0),
                )
                .unwrap()
        };
        assert_eq!((score("named"), score("renamed")), (Some(7.5), None));
        assert_eq!(snapshot(&a), before);
        // Found by the Chinese title, in either script, and by the one of the linked card.
        for (query, id) in [("櫻之詩", "hit"), ("樱之诗", "hit"), ("林克", "linked")] {
            assert!(crate::finder::works(&a, query).map_err(|e| e.0).unwrap().contains(id), "{query}");
        }
        server.abort();
    }
    fn snapshot(a: &App) -> String {
        a.db.read()
            .query_row("SELECT (SELECT json_group_array(json_array(id,title,original_title,aliases,revision)) FROM works)||(SELECT count(*) FROM bangumi_links)||(SELECT count(*) FROM bangumi_remote)", [], |r| r.get(0))
            .unwrap()
    }
    #[tokio::test]
    async fn without_an_account_nothing_is_asked() {
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().join("state")).unwrap();
        a.db.lock()
            .unwrap()
            .execute(
                "INSERT INTO works(id,title,original_title,released) VALUES('w','A','A','2001-01-01')",
                [],
            )
            .unwrap();
        some(&a).await.unwrap();
        let rows: i64 =
            a.db.read()
                .query_row("SELECT count(*) FROM settings WHERE key GLOB 'bangumi.title.*'", [], |r| r.get(0))
                .unwrap();
        assert_eq!(rows, 0);
    }
}
