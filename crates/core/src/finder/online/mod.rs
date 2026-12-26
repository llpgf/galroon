//! What VNDB, Bangumi and Steam find beyond the collection. Only when someone asks for it, with nothing but the words
//! they typed. Nothing is added to the collection or to a list on any of them.
//!
//! Every result that VNDB knows is given as VNDB has it, so that it opens a page here and the same work found by two
//! of them is one. Who is who is never guessed: Steam pages are named by VNDB's releases, and a Bangumi entry names
//! its VNDB page itself or has the same title and day.
mod bangumi;
mod steam;
mod vndb;

use super::{
    index::{Entity, Kind, Snapshot},
    text::{Key, Scratch, Wanted},
};
use crate::{exploration, say, ApiError, App, LockExt};
use axum::{
    extract::{Query, State},
    http::HeaderMap,
    Json,
};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
pub(super) use vndb::Vndb;
#[cfg(test)]
pub(super) use {
    bangumi::{search as bangumi, Bangumi},
    steam::search as steam,
    vndb::search as vndb,
};

type R<T> = Result<T, ApiError>;
const MAX_WORKS: usize = 8;
const MAX_ENTITIES: usize = 5;
const KEPT_FOR: Duration = Duration::from_secs(86400);
/// Answers, of which one search needs up to a dozen.
const KEPT: usize = 600;
const PICTURES: usize = 5000;

/// What was answered, in memory. What is in the collection is looked up each time.
#[derive(Default)]
pub(super) struct Cache {
    answers: Mutex<HashMap<String, (Instant, Arc<Value>)>>,
    /// Pictures of what was found, which may be shown although nothing in the collection has them.
    pictures: Mutex<HashMap<String, Instant>>,
}
/// Keep `value`, and let go of the oldest when there are too many.
fn keep<T>(kept: &mut HashMap<String, T>, most: usize, at: impl Fn(&T) -> Instant, key: String, value: T) {
    if kept.len() >= most && !kept.contains_key(&key) {
        let oldest = kept.iter().min_by_key(|(_, value)| at(value)).map(|(key, _)| key.clone());
        oldest.and_then(|key| kept.remove(&key));
    }
    kept.insert(key, value);
}
impl Cache {
    fn get(&self, key: &str) -> Option<Arc<Value>> {
        let kept = self.answers.lock_or_recover();
        let (at, answer) = kept.get(key)?;
        (at.elapsed() < KEPT_FOR).then(|| answer.clone())
    }
    fn put(&self, key: String, answer: Value) -> Arc<Value> {
        let answer = Arc::new(answer);
        let value = (Instant::now(), answer.clone());
        keep(&mut self.answers.lock_or_recover(), KEPT, |(at, _)| *at, key, value);
        answer
    }
    fn picture(&self, url: &str) {
        keep(&mut self.pictures.lock_or_recover(), PICTURES, |at| *at, url.to_owned(), Instant::now());
    }
    #[cfg(test)]
    pub(super) fn forget(&self) {
        self.answers.lock_or_recover().clear();
    }
    pub(super) fn shows(&self, url: &str) -> bool {
        self.pictures.lock_or_recover().get(url).is_some_and(|at| at.elapsed() < KEPT_FOR)
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Source {
    #[default]
    Vndb,
    Bangumi,
    Steam,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    #[serde(default)]
    q: String,
    #[serde(default)]
    source: Source,
}
pub async fn get(State(a): State<App>, h: HeaderMap, Query(request): Query<Request>) -> crate::Result<Value> {
    let role = crate::access::authenticate(&a, &h)?.role;
    if request.q.encode_utf16().count() > 200 {
        return Err(say::COLLECTION_SEARCH_TOO_LONG.into());
    }
    let words = request.q.replace(char::is_control, " ").trim().to_owned();
    let vndb = Vndb { base: crate::matching::vndb_api(), spacing: Duration::from_millis(1600) };
    Ok(Json(match request.source {
        Source::Vndb => vndb::search(&a, &vndb, &words).await?,
        // Asked with the owner's account, which is not for whoever may only look around.
        Source::Bangumi if role == "web" => return Err(say::DESKTOP_ONLY.into()),
        Source::Bangumi => bangumi::search(&a, &vndb, &bangumi::Bangumi::connect(&a)?, &words).await?,
        Source::Steam => steam::search(&a, &vndb, &crate::steam::api_base()?, &words).await?,
    }))
}

fn rows(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}
/// Results with how well their best name fits.
type Items = Vec<(u32, Value)>;
/// One group of an answer, in the order of whoever found it, which knows best what its own search meant.
struct Group {
    kind: Option<Kind>,
    /// There is more than was sent.
    more: bool,
    items: Items,
}
/// The answer for everything found. Part of it may be missing because of `failed`.
fn answer(a: &App, source: &str, groups: Vec<Group>, failed: Option<String>) -> Value {
    let mut out = Vec::new();
    for Group { kind, more, mut items } in groups {
        let most = if kind.is_none() { MAX_WORKS } else { MAX_ENTITIES };
        let more = more || items.len() > most;
        items.truncate(most);
        let Some(best) = items.iter().map(|(score, _)| *score).max() else { continue };
        let items = items.into_iter().map(|(_, item)| item).collect::<Vec<_>>();
        for url in items.iter().filter_map(|item| item["image"]["url"].as_str()) {
            a.finder.online.picture(url);
        }
        out.push((best, json!({"kind":kind.map_or("work", Kind::name),"more":more,"items":items})));
    }
    // What was most likely meant comes first; works before anyone of the same name.
    out.sort_by_key(|(score, _)| std::cmp::Reverse(*score));
    let groups = out.into_iter().map(|(_, group)| group).collect::<Vec<_>>();
    if let Some(error) = &failed {
        crate::diagnostics::record("warn", "search.online", error, Some(source));
    }
    json!({"source":source,"groups":groups,"failed":failed.map(|error| say::body(&error))})
}

/// The collection, to say of each result what it is here.
struct Shelf<'a> {
    c: &'a Connection,
    all: Snapshot,
    wanted: Wanted,
    scratch: Scratch,
}
impl<'a> Shelf<'a> {
    fn new(a: &App, c: &'a Connection, words: &str) -> R<Option<Self>> {
        let Some(wanted) = Wanted::new(words) else { return Ok(None) };
        Ok(Some(Self { c, all: a.finder.snapshot(a)?, wanted, scratch: Scratch::default() }))
    }
    /// How well the best name fits, and that name when it is not one of those shown.
    fn best(&mut self, shown: &[&Value], others: Vec<&str>) -> (u32, Option<String>) {
        let mut score = |name: &str| self.wanted.score(&Key::new(name), &mut self.scratch);
        let seen = shown.iter().filter_map(|v| v.as_str()).map(&mut score).max().unwrap_or(0);
        let other = others.into_iter().map(|name| (score(name), name));
        match other.reduce(|a, b| if b.0 > a.0 { b } else { a }) {
            Some((score, name)) if score > seen => (score, Some(name.to_owned())),
            _ => (seen, None),
        }
    }
    fn owned(&self, vndb: &str) -> R<Value> {
        let Some(at) = self.all.by_vndb.get(vndb).and_then(|works| works.first()) else {
            return Ok(Value::Null);
        };
        Ok(json!(crate::work_catalog::one(self.c, &self.all.works[*at].id)?))
    }
    /// A work as VNDB has it. `further` are names someone else has for it.
    fn work(&mut self, row: &Value, further: &[&str]) -> R<Option<(u32, Value)>> {
        let Some(id) = row["id"].as_str().filter(|id| exploration::valid_id(id, 'v')) else {
            return Ok(None);
        };
        let titles = rows(&row["titles"]).map(|t| &t["title"]).chain(rows(&row["aliases"]));
        let others = further.iter().copied().chain(titles.filter_map(Value::as_str)).collect();
        let (score, matched) = self.best(&[&row["title"], &row["alttitle"]], others);
        let mut developers = row["developers"].clone();
        crate::entity_overrides::project_names(self.c, &mut developers)?;
        Ok(Some((
            score,
            json!({"vndb_id":id,"title":row["title"],"alttitle":row["alttitle"],"released":row["released"],"image":row["image"],"developers":developers,"matched":matched,"owned":self.owned(id)?}),
        )))
    }
    fn entity(&self, id: &str) -> Option<&Entity> {
        self.all.entities.iter().find(|e| *e.id == *id)
    }
    /// Works of the collection someone or something belongs to.
    fn works_of(&self, entity: Option<&Entity>) -> usize {
        let credits = entity.into_iter().flat_map(|e| &e.credits);
        let works = credits.filter_map(|credit| self.all.by_vndb.get(&credit.vndb)).flatten();
        works.collect::<HashSet<_>>().len()
    }
}
