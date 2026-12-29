//! Bounded collection responses with global filtering, counts and locale sorting.
//!
//! Queries run over one in-memory index of the collection (`index`), shared by all requests and kept
//! current from the changes the writer reports (`shared`, `changes`).
use crate::{collection_query::Query, ApiError, App};
use axum::{
    extract::{Query as HttpQuery, State},
    http::HeaderMap,
    Json,
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};

mod changes;
mod index;
mod load;
mod shared;
pub mod statistics;
use index::Index;
pub(crate) use shared::SharedIndex;
pub(crate) use statistics::speaks_of_children;

const DEFAULT_PAGE_SIZE: usize = 60;
const MAX_PAGE_SIZE: usize = 200;
fn default_page_size() -> usize {
    DEFAULT_PAGE_SIZE
}
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    query: Option<String>,
    before: Option<String>,
    limit: Option<usize>,
}
impl Request {
    /// What was asked for, checked; without one it is the whole collection.
    fn query(&self) -> Result<Query, ApiError> {
        let query = match &self.query {
            Some(raw) if raw.len() > 32768 => {
                return Err(ApiError(crate::say::COLLECTION_QUERY_TOO_LONG.into()));
            }
            Some(raw) => {
                serde_json::from_str(raw).map_err(|_| ApiError("Invalid collection query".into()))?
            }
            None => Query::default(),
        };
        query.validate().map_err(ApiError)?;
        Ok(query)
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Cursor {
    library: String,
    revision: i64,
    query: String,
    roots: String,
    offset: usize,
    #[serde(default = "default_page_size")]
    limit: usize,
}
type Roots = BTreeMap<String, bool>;
struct View {
    ids: Vec<Arc<str>>,
    /// The index content it was made from.
    content: u64,
    metadata: Value,
    bytes: usize,
    created: std::time::Instant,
}
// Only compact result identities and facets are retained, never complete Work bodies.
static VIEWS: OnceLock<Mutex<std::collections::VecDeque<(String, Arc<View>)>>> = OnceLock::new();
const CACHE_BYTES: usize = 32 * 1024 * 1024;
fn cached(key: &str) -> Option<Arc<View>> {
    let mut cache = VIEWS.get_or_init(Default::default).lock().ok()?;
    cache.retain(|(_, view)| view.created.elapsed().as_secs() < 60);
    let position = cache.iter().position(|(k, _)| k == key)?;
    let item = cache.remove(position)?;
    let view = item.1.clone();
    cache.push_back(item);
    Some(view)
}
fn retain(key: String, view: Arc<View>) {
    if view.bytes > CACHE_BYTES / 2 {
        return;
    }
    if let Ok(mut cache) = VIEWS.get_or_init(Default::default).lock() {
        cache.retain(|(k, v)| k != &key && v.created.elapsed().as_secs() < 60);
        while cache.len() >= 8 || cache.iter().map(|(_, v)| v.bytes).sum::<usize>() + view.bytes > CACHE_BYTES
        {
            cache.pop_front();
        }
        cache.push_back((key, view));
    }
}
fn check(cancelled: &dyn Fn() -> bool) -> Result<(), ApiError> {
    if cancelled() {
        Err(ApiError("Collection request cancelled".into()))
    } else {
        Ok(())
    }
}
struct BuildTrace<'a> {
    start: std::time::Instant,
    cancelled: &'a dyn Fn() -> bool,
    complete: bool,
}
impl<'a> BuildTrace<'a> {
    fn start(cancelled: &'a dyn Fn() -> bool) -> Self {
        crate::diagnostics::record("info", "collection.view.started", "Collection view started", None);
        Self { start: std::time::Instant::now(), cancelled, complete: false }
    }
}
impl Drop for BuildTrace<'_> {
    fn drop(&mut self) {
        crate::diagnostics::record(
            "info",
            if self.complete {
                "collection.view.completed"
            } else if (self.cancelled)() {
                "collection.view.cancelled"
            } else {
                "collection.view.failed"
            },
            &format!("Collection view finished in {} ms", self.start.elapsed().as_millis()),
            None,
        );
    }
}
fn digest<T: Serialize>(value: &T) -> Result<String, ApiError> {
    Ok(hex::encode(Sha256::digest(serde_json::to_vec(value).map_err(|e| ApiError(e.to_string()))?)))
}
fn collator(
    locale: &str,
    numeric: bool,
    primary: bool,
) -> Result<icu_collator::CollatorBorrowed<'static>, ApiError> {
    let locale: icu_locale_core::Locale =
        locale.parse().map_err(|_| ApiError("Invalid collection locale".into()))?;
    let mut prefs: icu_collator::CollatorPreferences = locale.into();
    prefs.numeric_ordering = Some(if numeric {
        icu_collator::preferences::CollationNumericOrdering::True
    } else {
        icu_collator::preferences::CollationNumericOrdering::False
    });
    let mut options = icu_collator::options::CollatorOptions::default();
    if primary {
        options.strength = Some(icu_collator::options::Strength::Primary);
    }
    icu_collator::Collator::try_new(prefs, options).map_err(|e| ApiError(e.to_string()))
}
fn parse_released(raw: &str) -> (String, String) {
    let s = raw.trim();
    let Some(year_str) = s.get(..4).filter(|y| {
        y.as_bytes()[0] >= b'1' && y.as_bytes()[0] <= b'9' && y.bytes().all(|b| b.is_ascii_digit())
    }) else {
        return (String::new(), String::new());
    };
    let year = year_str.to_owned();
    let mut parts = s[4..].strip_prefix(['-', '/', '.']).into_iter().flat_map(|r| r.split(['-', '/', '.']));
    let Some(month) = parts
        .next()
        .filter(|p| (1..=2).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|p| p.parse::<u8>().ok())
        .filter(|m| (1..=12).contains(m))
    else {
        return (year.clone(), year);
    };
    let day = parts
        .next()
        .filter(|p| (1..=2).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|p| p.parse::<u8>().ok())
        .filter(|d| (1..=31).contains(d));
    let released = match day {
        Some(d) => format!("{year}-{month:02}-{d:02}"),
        None => format!("{year}-{month:02}"),
    };
    (year, released)
}
fn view_token(c: &Connection, roots: &Roots, q: &Query) -> Result<String, ApiError> {
    let revision: i64 =
        c.query_row("SELECT collection_revision FROM smart_catalog_state WHERE singleton=1", [], |r| {
            r.get(0)
        })?;
    digest(&(crate::context::library(c)?.id, revision, q, roots))
}
/// What repeated requests to one Core can reuse. Without it every call reads the collection anew.
#[derive(Clone, Copy)]
struct Reuse<'a> {
    /// Keeps the views of different Cores in this process apart.
    instance: &'a str,
    index: Option<&'a SharedIndex>,
}
fn index(
    c: &Connection,
    roots: &Roots,
    reuse: Option<Reuse<'_>>,
    cancelled: &dyn Fn() -> bool,
) -> Result<Arc<Index>, ApiError> {
    match reuse.and_then(|r| r.index) {
        Some(shared) => shared.get(c, roots, cancelled),
        None => Ok(Arc::new(Index::build(c, roots, cancelled)?)),
    }
}
pub fn page(c: &Connection, roots: &Roots, q: &Query, before: Option<&str>) -> Result<Value, ApiError> {
    page_from(c, roots, q, before, None, None, &|| false)
}
#[cfg(test)]
fn page_cached(
    c: &Connection,
    roots: &Roots,
    q: &Query,
    before: Option<&str>,
    limit: Option<usize>,
    instance: Option<&str>,
    cancelled: &dyn Fn() -> bool,
) -> Result<Value, ApiError> {
    let reuse = instance.map(|instance| Reuse { instance, index: None });
    page_from(c, roots, q, before, limit, reuse, cancelled)
}
fn render(
    c: &Connection,
    view: &View,
    offset: usize,
    page_size: usize,
    next: Option<String>,
    cancelled: &dyn Fn() -> bool,
) -> Result<Value, ApiError> {
    if offset > 0 && offset >= view.ids.len() {
        return Err(ApiError("Invalid collection cursor".into()));
    }
    let mut items = Vec::new();
    for id in view.ids.iter().skip(offset).take(page_size) {
        check(cancelled)?;
        items.push(
            crate::work_catalog::one(c, id)?
                .ok_or_else(|| ApiError(crate::say::COLLECTION_CHANGED_PAGE.into()))?,
        );
    }
    let mut value = view.metadata.clone();
    value["items"] = json!(items);
    value["next"] = json!(next);
    value["offset"] = json!(offset);
    Ok(value)
}
fn page_from(
    c: &Connection,
    roots: &Roots,
    q: &Query,
    before: Option<&str>,
    limit: Option<usize>,
    reuse: Option<Reuse<'_>>,
    cancelled: &dyn Fn() -> bool,
) -> Result<Value, ApiError> {
    check(cancelled)?;
    q.validate().map_err(ApiError)?;
    let page_size = limit.unwrap_or(DEFAULT_PAGE_SIZE);
    if page_size == 0 || page_size > MAX_PAGE_SIZE {
        return Err(ApiError("Invalid collection page size".into()));
    }
    collator(&q.locale, false, false)?;
    let library = crate::context::library(c)?.id;
    let revision: i64 =
        c.query_row("SELECT revision FROM smart_catalog_state WHERE singleton=1", [], |r| r.get(0))?;
    // Cursors follow the collection, not exploration caches or lists (see smart_updates::migrate).
    let collection_revision: i64 =
        c.query_row("SELECT collection_revision FROM smart_catalog_state WHERE singleton=1", [], |r| {
            r.get(0)
        })?;
    let query_hash = digest(q)?;
    let root_hash = digest(roots)?;
    let offset = if let Some(raw) = before {
        if raw.len() > 512 {
            return Err(ApiError("Invalid collection cursor".into()));
        }
        let cursor: Cursor =
            serde_json::from_str(raw).map_err(|_| ApiError("Invalid collection cursor".into()))?;
        if cursor.library != library
            || cursor.revision != collection_revision
            || cursor.query != query_hash
            || cursor.roots != root_hash
            || cursor.limit != page_size
        {
            return Err(ApiError(crate::say::VIEW_CHANGED.into()));
        }
        if cursor.offset == 0 || !cursor.offset.is_multiple_of(page_size) {
            return Err(ApiError("Invalid collection cursor".into()));
        }
        cursor.offset
    } else {
        0
    };
    let token = view_token(c, roots, q)?;
    let cache_key = reuse.map(|r| format!("{}:{token}", r.instance));
    let continuation = |count: usize| -> Result<Option<String>, ApiError> {
        if count.saturating_sub(offset) > page_size {
            Ok(Some(
                serde_json::to_string(&Cursor {
                    library: library.clone(),
                    revision: collection_revision,
                    query: query_hash.clone(),
                    roots: root_hash.clone(),
                    offset: offset + page_size,
                    limit: page_size,
                })
                .map_err(|e| ApiError(e.to_string()))?,
            ))
        } else {
            Ok(None)
        }
    };
    // Someone paging on keeps the view they started with, as long as the cursor above allows it.
    if let Some(view) = cache_key.as_deref().filter(|_| offset > 0).and_then(cached) {
        return render(c, &view, offset, page_size, continuation(view.ids.len())?, cancelled);
    }
    // A shared index is cheap to ask for, and tells whether a view misses a change that the token does not
    // reflect, such as a new rating.
    let shared = reuse.is_some_and(|r| r.index.is_some());
    let known = if shared { Some(index(c, roots, reuse, cancelled)?) } else { None };
    if let Some(view) = cache_key.as_deref().and_then(cached) {
        if known.as_ref().is_none_or(|index| index.content == view.content) {
            return render(c, &view, offset, page_size, continuation(view.ids.len())?, cancelled);
        }
    }
    let mut trace = BuildTrace::start(cancelled);
    let index = match known {
        Some(index) => index,
        None => index(c, roots, reuse, cancelled)?,
    };
    let ids = index.select(q)?;
    check(cancelled)?;
    let (total, filtered, facets) = (index.len(), ids.len(), index.facets());
    let custom_tags = {
        let mut s = c.prepare_cached("SELECT id,name FROM custom_tags WHERE deleted=0 ORDER BY name_key")?;
        let rows = s
            .query_map([], |r| Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?})))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };
    let metadata = json!({"total":total,"filtered":filtered,"revision":revision,"library_id":library,"view_token":token,"options":index.options(&q.locale)?,"tag_counts":facets.tags,"studio_counts":facets.studios,"year_counts":facets.years,"language_counts":facets.languages,"availability_counts":facets.availability,"kind_counts":facets.kinds,"added_counts":index.months(q.utc_offset),"headings":index.headings(q, &ids),"rating_counts":facets.ratings,"favorite_count":facets.favorites,"status_counts":facets.statuses,"custom_tags":custom_tags});
    let bytes = ids.iter().map(|id| id.len() + std::mem::size_of_val(id)).sum::<usize>()
        + metadata.to_string().len() * 2;
    let content = index.content;
    let view = Arc::new(View { ids, content, metadata, bytes, created: std::time::Instant::now() });
    let result = render(c, &view, offset, page_size, continuation(filtered)?, cancelled)?;
    if let Some(key) = cache_key {
        retain(key, view);
    }
    trace.complete = true;
    Ok(result)
}
fn source_paths(c: &Connection) -> rusqlite::Result<Vec<(String, String)>> {
    let mut s = c.prepare_cached("SELECT id,path FROM roots ORDER BY id")?;
    let rows = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect();
    rows
}
/// Run a read together with which sources are online. A disconnected network share can take seconds to
/// answer, so no reader is held meanwhile; if the sources changed by then, they are looked at again.
fn observed<T>(
    app: &App,
    action: impl FnOnce(&Connection, &Roots) -> Result<T, ApiError>,
) -> Result<T, ApiError> {
    let mut paths = source_paths(&app.db.read())?;
    loop {
        let online = |path: &String| std::fs::metadata(path).map(|m| m.is_dir()).unwrap_or(false);
        let roots = paths.iter().map(|(id, path)| (id.clone(), online(path))).collect();
        let c = app.db.read();
        let current = source_paths(&c)?;
        if current == paths {
            return action(&c, &roots);
        }
        paths = current;
    }
}
static QUERY_GATE: OnceLock<Arc<tokio::sync::Semaphore>> = OnceLock::new();
#[cfg(test)]
async fn admit(
    gate: &OnceLock<Arc<tokio::sync::Semaphore>>,
    busy: &str,
) -> Result<tokio::sync::OwnedSemaphorePermit, ApiError> {
    admit_up_to(2, gate, busy).await
}
/// Queries on the read pool may use most of it, but leave readers for the small requests of every page.
pub(crate) async fn admit_reader(
    gate: &OnceLock<Arc<tokio::sync::Semaphore>>,
    busy: &str,
) -> Result<tokio::sync::OwnedSemaphorePermit, ApiError> {
    admit_up_to(crate::read_pool::HEAVY_READERS, gate, busy).await
}
/// Pages start several reads at once; queue briefly for a slot so a normal page load is not
/// rejected, and only report busy when the slots stay taken.
async fn admit_up_to(
    slots: usize,
    gate: &OnceLock<Arc<tokio::sync::Semaphore>>,
    busy: &str,
) -> Result<tokio::sync::OwnedSemaphorePermit, ApiError> {
    let gate = gate.get_or_init(|| Arc::new(tokio::sync::Semaphore::new(slots))).clone();
    match tokio::time::timeout(std::time::Duration::from_secs(3), gate.acquire_owned()).await {
        Ok(Ok(permit)) => Ok(permit),
        _ => Err(ApiError(busy.into())),
    }
}
struct Cancellation(Arc<AtomicBool>);
impl Drop for Cancellation {
    fn drop(&mut self) {
        self.0.store(true, Ordering::SeqCst);
    }
}
async fn run_observed(
    app: App,
    action: impl FnOnce(&Connection, &Roots, &dyn Fn() -> bool) -> Result<Value, ApiError> + Send + 'static,
) -> crate::Result<Value> {
    let permit = admit_reader(&QUERY_GATE, crate::say::COLLECTION_QUERIES_BUSY.text).await?;
    let cancelled = Arc::new(AtomicBool::new(false));
    let _guard = Cancellation(cancelled.clone());
    let result = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        observed(&app, |c, roots| action(c, roots, &|| cancelled.load(Ordering::SeqCst)))
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(result))
}
/// Let the collection show what the search everywhere finds: a voice, a character, a translated title.
async fn with_names(app: &App, mut query: Query) -> Result<Query, ApiError> {
    if query.query.trim().is_empty() {
        return Ok(query);
    }
    let app = app.clone();
    crate::off_thread(move || {
        query.also = crate::finder::works(&app, &query.query)?;
        Ok(query)
    })
    .await
}
pub async fn get(
    State(app): State<App>,
    headers: HeaderMap,
    HttpQuery(request): HttpQuery<Request>,
) -> crate::Result<Value> {
    crate::auth(&app, &headers)?;
    let query = with_names(&app, request.query()?).await?;
    // Filesystem checks and collation run off the async executor.
    let (instance, db) = (app.instance_id.clone(), app.db.clone());
    run_observed(app, move |c, roots, cancelled| {
        let reuse = Reuse { instance: &instance, index: Some(db.collection()) };
        page_from(c, roots, &query, request.before.as_deref(), request.limit, Some(reuse), cancelled)
    })
    .await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    query: Query,
    view_token: String,
    ids: Option<Vec<String>>,
}
#[cfg(test)]
fn members(c: &Connection, roots: &Roots, request: &Selection) -> Result<Value, ApiError> {
    members_from(c, roots, request, None, &|| false)
}
fn members_from(
    c: &Connection,
    roots: &Roots,
    request: &Selection,
    reuse: Option<Reuse<'_>>,
    cancelled: &dyn Fn() -> bool,
) -> Result<Value, ApiError> {
    request.query.validate().map_err(ApiError)?;
    if request.view_token != view_token(c, roots, &request.query)? {
        return Err(ApiError(crate::say::VIEW_CHANGED_SELECT.into()));
    }
    let chosen = if let Some(ids) = &request.ids {
        if ids.is_empty()
            || ids.len() > 10000
            || ids.iter().any(|id| id.len() > 128)
            || ids.iter().collect::<BTreeSet<_>>().len() != ids.len()
        {
            return Err(ApiError(crate::say::SELECT_DISTINCT_10000.into()));
        }
        ids.iter().map(|id| Arc::from(id.as_str())).collect()
    } else if let Some(view) = reuse.and_then(|r| cached(&format!("{}:{}", r.instance, request.view_token))) {
        if view.ids.len() > 10000 {
            return Err(ApiError(crate::say::SELECT_UP_TO_10000.into()));
        }
        view.ids.clone()
    } else {
        index(c, roots, reuse, cancelled)?.select(&request.query)?
    };
    if chosen.is_empty() || chosen.len() > 10000 {
        return Err(ApiError(crate::say::SELECT_UP_TO_10000.into()));
    }
    let mut rows = Vec::new();
    let mut s =
        c.prepare_cached("SELECT title,original_title FROM works WHERE id=?1 AND merged_into IS NULL")?;
    for id in chosen {
        check(cancelled)?;
        let (display, original) = s
            .query_row([&id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|_| ApiError(crate::say::SELECTION_CHANGED.into()))?;
        let title = if request.query.title_mode == "original" {
            if original.is_empty() {
                display
            } else {
                original
            }
        } else if display.is_empty() {
            original
        } else {
            display
        };
        rows.push(json!({"work_key":format!("local:{id}"),"title":title}));
    }
    Ok(json!({"members":rows}))
}
pub async fn selection(
    State(app): State<App>,
    headers: HeaderMap,
    Json(mut request): Json<Selection>,
) -> crate::Result<Value> {
    crate::auth(&app, &headers)?;
    request.query.validate().map_err(ApiError)?;
    request.query = with_names(&app, request.query).await?;
    let (instance, db) = (app.instance_id.clone(), app.db.clone());
    run_observed(app, move |c, roots, cancelled| {
        let reuse = Reuse { instance: &instance, index: Some(db.collection()) };
        members_from(c, roots, &request, Some(reuse), cancelled)
    })
    .await
}

#[cfg(test)]
mod index_tests;
#[cfg(test)]
mod reference;
#[cfg(test)]
mod tests;
