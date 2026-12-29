//! Fills a work's empty cover, release date, maker, introduction and tags from DLsite or Steam.
//!
//! Only works with no cover and no DLsite or Steam source yet are considered. A DLsite product code found in the
//! work's text or its resource paths is trusted as the identity; otherwise one exact title match (and the maker,
//! when the work has one) on DLsite and then Steam is required. Titles are never replaced, and a field the work
//! already has keeps its value: the source is stored with only the fields it filled. It runs by itself; the
//! metadata editor's fetch buttons remain for choosing a different product by hand.
use crate::{db::Db, matching::normalized};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::time::Duration;
type R<T> = Result<T, String>;

/// Fields a source may fill when the work's own value is empty. Titles are never filled automatically.
const FILLABLE: [&str; 5] = ["cover", "released", "developer", "description", "tags"];
/// Retry after a failed request (network, HTTP error) or after a completed search that found nothing.
const RETRY_ERROR: i64 = 6 * 3600;
const RETRY_MISSING: i64 = 7 * 24 * 3600;

pub struct Sources {
    pub dlsite: String,
    pub steam: String,
    pub portraits: bool,
    pub pause: Duration,
}
impl Sources {
    pub fn live() -> R<Self> {
        Ok(Self {
            dlsite: crate::dlsite::api_base()?,
            steam: crate::steam::api_base()?,
            portraits: true,
            pause: Duration::from_secs(3),
        })
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Stats {
    pub filled: usize,
    pub missing: usize,
    pub failed: usize,
}

struct Candidate {
    id: String,
    revision: i64,
    title: String,
    original: String,
    developer: String,
    empty: Vec<&'static str>,
    code: Option<String>,
}

/// A placeholder introduction that only names the product code counts as empty.
fn placeholder(description: &str) -> bool {
    let d = description.trim();
    d.is_empty() || crate::re!(r"^(?i:dlsite)?\s*[:：]?\s*(?:RJ|VJ)\d{6,8}$").is_match(d)
}
/// Titles compare without bracketed labels such as 【PC版】 or [Steam].
fn same_name(a: &str, b: &str) -> bool {
    let strip = |s: &str| {
        crate::re!(r"^(?:\s*[【\[][^】\]]*[】\]])+|(?:[【\[][^】\]]*[】\]]\s*)+$")
            .replace_all(s.trim(), "")
            .to_string()
    };
    let (a, b) = (normalized(&strip(a)), normalized(&strip(b)));
    !a.is_empty() && a == b
}
/// The work's maker must be one of the source's makers; a work without a maker accepts any.
fn maker_ok(developer: &str, makers: &[String]) -> bool {
    let mine: Vec<String> =
        developer.split([',', '、', '/']).map(normalized).filter(|s| !s.is_empty()).collect();
    if mine.is_empty() {
        return true;
    }
    makers.iter().map(|m| normalized(m)).any(|m| mine.contains(&m))
}

fn candidates(db: &Db, now: i64, limit: usize) -> R<Vec<Candidate>> {
    let c = db.lock().map_err(|e| e.to_string())?;
    let mut s=c.prepare("SELECT w.id,w.revision,w.title,w.original_title,w.description,w.developer,w.released,w.tags,w.source_json FROM works w LEFT JOIN settings s ON s.key='auto_fill.'||w.id WHERE w.merged_into IS NULL AND coalesce(w.cover,'')='' AND json_extract(w.source_json,'$._providers.dlsite') IS NULL AND json_extract(w.source_json,'$._providers.steam') IS NULL AND (s.value IS NULL OR coalesce(json_extract(s.value,'$.retry'),0)<=?1) ORDER BY w.rowid DESC LIMIT ?2").map_err(|e|e.to_string())?;
    let rows = s
        .query_map(params![now, limit as i64], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, String>(6)?,
                r.get::<_, String>(7)?,
                r.get::<_, String>(8)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for (id, revision, title, original, description, developer, released, tags, source) in rows {
        let baseline: Value = serde_json::from_str(&source).unwrap_or_else(|_| json!({}));
        let code = crate::metadata::detect_dlsite_code(&c, &id, &baseline, &title, &original, &description);
        let mut empty = vec!["cover"];
        if released.trim().is_empty() {
            empty.push("released");
        }
        if developer.trim().is_empty() {
            empty.push("developer");
        }
        if placeholder(&description) {
            empty.push("description");
        }
        if serde_json::from_str::<Vec<String>>(&tags).map(|t| t.is_empty()).unwrap_or(tags.trim().is_empty())
        {
            empty.push("tags");
        }
        out.push(Candidate { id, revision, title, original, developer, empty, code });
    }
    Ok(out)
}

enum Found {
    Source(&'static str, Value),
    Missing,
    Failed(String),
}

async fn find(src: &Sources, w: &Candidate) -> Found {
    let mut failure = None;
    // 1. A product code in the work's own text or files is the identity.
    if let Some(code) = &w.code {
        match crate::dlsite::lookup_at(&src.dlsite, code).await {
            Ok(p) => return Found::Source("dlsite", crate::metadata::dlsite_to_provider(&p)),
            Err(e) if e.starts_with("DLsite has no") => {}
            Err(e) => failure = Some(e),
        }
    }
    let mut terms = vec![w.title.trim()];
    if !w.original.trim().is_empty() && !same_name(&w.original, &w.title) {
        terms.push(w.original.trim());
    }
    // 2. One exact DLsite title (and maker) match, confirmed by the product itself.
    for term in &terms {
        match crate::dlsite::search_at(&src.dlsite, term).await {
            Ok(hits) => {
                let exact: Vec<_> = hits
                    .into_iter()
                    .filter(|h| {
                        same_name(&h.name, term)
                            && maker_ok(&w.developer, &h.maker.iter().cloned().collect::<Vec<_>>())
                    })
                    .collect();
                if exact.len() == 1 {
                    match crate::dlsite::lookup_at(&src.dlsite, &exact[0].code).await {
                        Ok(p)
                            if same_name(&p.title, term)
                                && maker_ok(&w.developer, &p.maker.iter().cloned().collect::<Vec<_>>()) =>
                        {
                            return Found::Source("dlsite", crate::metadata::dlsite_to_provider(&p))
                        }
                        Ok(_) => {}
                        Err(e) => failure = Some(e),
                    }
                }
            }
            Err(e) => failure = Some(e),
        }
    }
    // 3. One exact Steam game name (and developer) match, confirmed by its store page.
    for term in &terms {
        match crate::steam::search_at(&src.steam, term).await {
            Ok(hits) => {
                let exact: Vec<_> = hits.into_iter().filter(|h| same_name(&h.name, term)).collect();
                if exact.len() == 1 {
                    match crate::steam::details_at(&src.steam, exact[0].id).await {
                        Ok(Some(app))
                            if same_name(&app.name, term) && maker_ok(&w.developer, &app.developers) =>
                        {
                            let portrait =
                                if src.portraits { crate::steam::portrait(app.id).await } else { None };
                            return Found::Source(
                                "steam",
                                crate::metadata::steam_to_provider(&app, portrait.as_deref()),
                            );
                        }
                        Ok(_) => {}
                        Err(e) => failure = Some(e),
                    }
                }
            }
            Err(e) => failure = Some(e),
        }
    }
    match failure {
        Some(e) => Found::Failed(e),
        None => Found::Missing,
    }
}

/// Keeps the source's identity and display name plus only the fields the work lacks.
fn only_empty(provider: &str, full: &Value, empty: &[&str]) -> Value {
    let mut out = serde_json::Map::new();
    for key in ["code", "app_id"] {
        if let Some(v) = full.get(key) {
            out.insert(key.into(), v.clone());
        }
    }
    if let Some(name) = full.get("title") {
        out.insert("name".into(), name.clone());
    }
    out.insert("filled_automatically".into(), json!(true));
    for f in FILLABLE {
        if empty.contains(&f) {
            if let Some(v) = full.get(f).filter(|v| {
                v.as_str().is_some_and(|s| !s.trim().is_empty())
                    || v.as_array().is_some_and(|a| !a.is_empty())
            }) {
                out.insert(f.into(), v.clone());
            }
        }
    }
    let _ = provider;
    Value::Object(out)
}

fn record(db: &Db, id: &str, value: &Value) -> R<()> {
    let c = db.lock().map_err(|e| e.to_string())?;
    c.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![format!("auto_fill.{id}"), value.to_string()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// One bounded pass over works without covers. Returns what happened; each work is recorded so it is not asked again
/// until its retry time.
pub async fn pass(db: &Db, src: &Sources, now: i64, limit: usize) -> R<Stats> {
    let mut stats = Stats::default();
    for (index, work) in candidates(db, now, limit)?.into_iter().enumerate() {
        if index > 0 && !src.pause.is_zero() {
            tokio::time::sleep(src.pause).await;
        }
        match find(src, &work).await {
            Found::Source(provider, full) => {
                let data = only_empty(provider, &full, &work.empty);
                let (db2, id, revision) = (db.clone(), work.id.clone(), work.revision);
                let applied = tokio::task::spawn_blocking(move || {
                    crate::metadata::apply_with_preferences(
                        &db2,
                        &id,
                        revision,
                        &json!({}),
                        &[],
                        None,
                        None,
                        Some((provider, data, true)),
                    )
                })
                .await
                .map_err(|e| e.to_string())?;
                match applied {
                    Ok(_) => {
                        stats.filled += 1;
                        record(db, &work.id, &json!({"at":now,"result":"filled","source":provider}))?;
                        crate::diagnostics::record(
                            "info",
                            "metadata.auto_fill.filled",
                            &format!("Filled empty metadata of {} from {provider}", work.title),
                            None,
                        );
                    }
                    // The work changed meanwhile: look again on the next pass.
                    Err(e) => {
                        stats.failed += 1;
                        record(
                            db,
                            &work.id,
                            &json!({"at":now,"result":"changed","error":e,"retry":now+600}),
                        )?;
                    }
                }
            }
            Found::Missing => {
                stats.missing += 1;
                record(db, &work.id, &json!({"at":now,"result":"not_found","retry":now+RETRY_MISSING}))?;
            }
            Found::Failed(e) => {
                stats.failed += 1;
                record(db, &work.id, &json!({"at":now,"result":"failed","error":e,"retry":now+RETRY_ERROR}))?;
                crate::diagnostics::record(
                    "error",
                    "metadata.auto_fill.failed",
                    &format!("Could not look up {}: {e}", work.title),
                    None,
                );
            }
        }
    }
    Ok(stats)
}

pub struct Worker(tokio::task::JoinHandle<()>);
impl Worker {
    pub fn request_stop(&self) {
        self.0.abort();
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.request_stop();
    }
}
const BATCH: usize = 25;
/// Runs without anyone pressing a button: shortly after start, again within seconds of any catalog change (a new
/// scan, match or work), straight on while a backlog remains, and at least every 20 minutes for due retries.
/// Only while automatic matching is on, except that works always follow the preferred metadata sources.
pub fn start(db: Db) -> Worker {
    Worker(tokio::spawn(async move {
        // Unit tests drive `pass` against mock servers; a Core started by a test never reaches the live sites.
        if cfg!(test) {
            return;
        }
        tokio::time::sleep(Duration::from_secs(20)).await;
        let mut seen: Option<i64> = None;
        let mut last = std::time::Instant::now() - Duration::from_secs(3600);
        let mut backlog = false;
        let mut settled: Option<i64> = None;
        loop {
            let (on, seq) = db
                .lock()
                .ok()
                .map(|c| {
                    (crate::automatch::enabled(&c).unwrap_or(false), crate::catalog_changes::seq(&c).ok())
                })
                .unwrap_or((false, None));
            if settled != seq {
                settled = seq;
                let db = db.clone();
                let done = tokio::task::spawn_blocking(move || crate::metadata_defaults::settle(&db)).await;
                if let Ok(Err(e)) = done {
                    crate::diagnostics::record("error", "metadata.defaults.failed", &e, None);
                }
            }
            // A full batch means more works are waiting, whether or not the batch changed anything.
            let due = backlog || seen != seq || last.elapsed() >= Duration::from_secs(20 * 60);
            backlog = false;
            if on && due {
                // Remember the sequence before the pass: a change made meanwhile still triggers the next one.
                last = std::time::Instant::now();
                seen = seq;
                match Sources::live() {
                    Ok(src) => match pass(&db, &src, crate::db::now(), BATCH).await {
                        Ok(stats) => backlog = stats.filled + stats.missing + stats.failed >= BATCH,
                        Err(e) => crate::diagnostics::record("error", "metadata.auto_fill.failed", &e, None),
                    },
                    Err(e) => crate::diagnostics::record("error", "metadata.auto_fill.failed", &e, None),
                }
            }
            tokio::time::sleep(if backlog { Duration::from_secs(5) } else { Duration::from_secs(15) }).await;
        }
    }))
}

/// When a work was last checked and what came of it, for diagnostics.
pub fn last_attempt(db: &Db, id: &str) -> R<Option<Value>> {
    let c = db.lock().map_err(|e| e.to_string())?;
    let raw: Option<String> = c
        .query_row("SELECT value FROM settings WHERE key=?1", [format!("auto_fill.{id}")], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(raw.and_then(|s| serde_json::from_str(&s).ok()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{extract::Query, routing::get, Json, Router};
    use std::collections::HashMap;

    #[test]
    fn names_and_makers_compare_strictly() {
        assert!(same_name("Super★Naughty Maid!2", "Super Naughty Maid 2"));
        assert!(same_name("【PC版】コイカツ！", "コイカツ!"));
        assert!(!same_name("コイカツ！", "コイカツ！ サンシャイン"));
        assert!(!same_name("", ""));
        assert!(maker_ok("", "x".split(',').map(str::to_owned).collect::<Vec<_>>().as_slice()));
        assert!(maker_ok("ILLUSION", &["illusion".into()]));
        assert!(maker_ok("Azarashi Soft, Other", &["Other".into()]));
        assert!(!maker_ok("KENZsoft", &["Someone".into()]));
        assert!(placeholder("DLsite RJ01088503"));
        assert!(placeholder("  "));
        assert!(!placeholder("A real introduction"));
    }

    async fn mock() -> (String, tokio::task::JoinHandle<()>) {
        let product = |code: &str, name: &str, maker: &str, folder: &str| json!([{"workno":code,"work_name":name,"maker_name":maker,"regist_date":"2023-11-03 16:00:00","intro_s":"Intro","genres":[{"name":"麻雀"}],"image_main":{"url":format!("//img.dlsite.jp/modpub/images2/work/doujin/{folder}/{code}_img_main.jpg")}}]);
        let app=Router::new()
            .route("/maniax/api/=/product.json",get(move|Query(q):Query<HashMap<String,String>>|async move{Json(match q.get("workno").map(String::as_str){
                Some("RJ01088503")=>product("RJ01088503","Grand Order 麻雀 Annex","SPLUSH WAVE","RJ01089000"),
                Some("RJ01000001")=>product("RJ01000001","同名作品","Circle A","RJ01001000"),
                _=>json!([]),
            })}))
            .route("/home/api/=/product.json",get(||async{Json(json!([]))}))
            .route("/api/products/home/fetchSuggest",get(||async{Json(json!({"work":[]}))}))
.route("/api/products/maniax/fetchSuggest",get(|Query(q):Query<HashMap<String,String>>|async move{Json(match q.get("term").map(String::as_str){
                Some("同名作品")=>json!({"work":[{"workno":"RJ01000001","work_name":"同名作品","maker_name":"Circle A"},{"workno":"RJ01000002","work_name":"同名作品","maker_name":"Circle B"}]}),
                Some("Grand Order 麻雀 Annex")=>json!({"work":[{"workno":"RJ01088503","work_name":"Grand Order 麻雀 Annex","maker_name":"SPLUSH WAVE"}]}),
                _=>json!({"work":[]}),
            })}))
            .route("/api/storesearch/",get(|Query(q):Query<HashMap<String,String>>|async move{Json(match q.get("term").map(String::as_str){
                Some("Super★Naughty Maid!2")=>json!({"total":2,"items":[{"type":"app","id":1069730,"name":"Super Naughty Maid 2"},{"type":"app","id":9,"name":"Super Naughty Maid 2 Soundtrack"}]}),
                _=>json!({"total":0,"items":[]}),
            })}))
            .route("/api/appdetails",get(|Query(q):Query<HashMap<String,String>>|async move{Json(if q.get("appids").map(String::as_str)==Some("1069730"){
                json!({"1069730":{"success":true,"data":{"type":"game","steam_appid":1069730,"name":"Super Naughty Maid 2","developers":["KENZsoft"],"release_date":{"coming_soon":false,"date":"2019年7月19日"},"short_description":"Maid","genres":[],"header_image":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1069730/0123456789abcdef0123456789abcdef01234567/header.jpg?t=1"}}})
            }else{json!({})})}));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        (
            base,
            tokio::spawn(async move {
                axum::serve(listener, app).await.unwrap();
            }),
        )
    }
    fn row(db: &Db, id: &str) -> (String, String, String, String, String, String) {
        db.lock()
            .unwrap()
            .query_row(
                "SELECT title,cover,released,developer,description,tags FROM works WHERE id=?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap()
    }

    #[tokio::test]
    async fn fills_only_empty_fields_from_a_code_or_one_exact_title_and_never_retitles() {
        let t = tempfile::tempdir().unwrap();
        let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
        db.lock().unwrap().execute_batch(r#"
            INSERT INTO works(id,title,original_title,description,developer,source_json) VALUES
             ('grand','Grand Order 麻雀 Annex','Grand Order 麻雀 Annex','DLsite RJ01088503','SPLUSH WAVE','{"title":"Grand Order 麻雀 Annex"}'),
             ('named','Grand Order 麻雀 Annex','Grand Order 麻雀 Annex','','','{}'),
             ('maid','Super★Naughty Maid!2','Super★Naughty Maid!2','','KENZsoft','{}'),
             ('twins','同名作品','同名作品','','','{}'),
             ('covered','Has cover','Has cover','','','{}'),
             ('unknown','OshikakeShoujo','OshikakeShoujo','','','{}');
            UPDATE works SET cover='https://t.vndb.org/cv/01/1.jpg' WHERE id='covered';"#).unwrap();
        let (base, server) = mock().await;
        let src =
            Sources { dlsite: base.clone(), steam: base.clone(), portraits: false, pause: Duration::ZERO };
        let stats = pass(&db, &src, 1000, 25).await.unwrap();
        assert_eq!(stats, Stats { filled: 3, missing: 2, failed: 0 });

        let (title, cover, released, developer, description, tags) = row(&db, "grand");
        assert_eq!(title, "Grand Order 麻雀 Annex");
        assert_eq!(developer, "SPLUSH WAVE");
        assert_eq!(
            cover,
            "https://img.dlsite.jp/modpub/images2/work/doujin/RJ01089000/RJ01088503_img_main.jpg"
        );
        assert_eq!(released, "2023-11-03");
        assert_eq!(description, "Intro");
        assert_eq!(tags, r#"["麻雀"]"#);

        // Without a code, the one DLsite work with exactly this title.
        assert_eq!(row(&db, "named").1, row(&db, "grand").1);
        assert_eq!(row(&db, "named").3, "SPLUSH WAVE");

        let (title, cover, released, developer, ..) = row(&db, "maid");
        assert_eq!(title, "Super★Naughty Maid!2");
        assert_eq!(developer, "KENZsoft");
        assert_eq!(released, "2019-07-19");
        assert_eq!(cover,"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1069730/0123456789abcdef0123456789abcdef01234567/header.jpg");

        // Two DLsite works share the name and this work names no maker: nothing is guessed.
        assert_eq!(row(&db, "twins").1, "");
        assert_eq!(last_attempt(&db, "twins").unwrap().unwrap()["result"], "not_found");
        assert_eq!(row(&db, "covered").1, "https://t.vndb.org/cv/01/1.jpg");
        assert!(last_attempt(&db, "covered").unwrap().is_none());

        // The editor sees the fill as a source, and a filled or missing work is not asked again before its retry time.
        let snap = crate::metadata::snapshot(&db, "grand").unwrap();
        assert_eq!(snap["providers"]["dlsite"]["code"], "RJ01088503");
        assert!(snap["providers"]["dlsite"].get("title").is_none());
        assert_eq!(pass(&db, &src, 2000, 25).await.unwrap(), Stats::default());
        assert_eq!(
            pass(&db, &src, 1000 + RETRY_MISSING, 25).await.unwrap(),
            Stats { filled: 0, missing: 2, failed: 0 }
        );
        server.abort();
    }

    #[tokio::test]
    async fn unreachable_sources_are_recorded_for_a_later_retry() {
        let t = tempfile::tempdir().unwrap();
        let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
        db.lock().unwrap().execute("INSERT INTO works(id,title,original_title,source_json) VALUES('w','コイカツ！','コイカツ！','{}')",[]).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        drop(listener);
        let src = Sources { dlsite: base.clone(), steam: base, portraits: false, pause: Duration::ZERO };
        assert_eq!(pass(&db, &src, 50, 25).await.unwrap(), Stats { filled: 0, missing: 0, failed: 1 });
        let attempt = last_attempt(&db, "w").unwrap().unwrap();
        assert_eq!(attempt["result"], "failed");
        assert_eq!(attempt["retry"], 50 + RETRY_ERROR);
        assert_eq!(row(&db, "w").1, "");
    }
}
