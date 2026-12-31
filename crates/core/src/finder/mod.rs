//! Finding anything in the collection by a name one half remembers: works by title, alias, Bangumi's Chinese
//! title, studio or tag, by what its files are called, and the people, characters and studios behind them by any
//! name they ever used.
mod files;
mod index;
pub mod online;
#[cfg(test)]
mod tests;
mod text;
mod translations;

pub(crate) use index::warm;
pub use index::Finder;
use index::{Entity, Kind, Origin, Snapshot};
use text::{Scratch, Wanted};
pub use translations::{start, Worker};

use crate::{ApiError, App};
use axum::{
    extract::{Query, State},
    http::HeaderMap,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};

const MAX_WORKS: usize = 8;
const MAX_ENTITIES: usize = 5;
const MAX_FILES: usize = 5;
/// The works of this many people, characters or studios are listed as well when their name is meant.
const FOLLOWED: usize = 3;
/// More names than this share the query, so it says little about any of them.
const TOO_MANY: usize = 60;

struct FoundWork {
    at: usize,
    score: u32,
    why: Value,
}
struct FoundEntity<'a> {
    entity: &'a Entity,
    score: u32,
    /// The name that matched, when it is not one of the two that are shown anyway.
    matched: Option<&'a str>,
    by: &'a str,
}
struct Found<'a> {
    works: Vec<FoundWork>,
    entities: Vec<FoundEntity<'a>>,
}

fn look<'a>(all: &'a Snapshot, wanted: &Wanted, followed: usize, files: &[files::Hit]) -> Found<'a> {
    let mut scratch = Scratch::default();
    let mut works = Vec::new();
    for (at, work) in all.works.iter().enumerate() {
        let best = work.names.iter().filter_map(|(origin, name)| {
            let score = wanted.score(&name.key, &mut scratch);
            let score = match origin {
                Origin::Title => score,
                Origin::Alias | Origin::Translation => score.saturating_sub(5),
                // Someone who types a studio or a tag wants its works, after those that are called that.
                Origin::Studio | Origin::Tag if score >= text::SURE => text::SURE + score / 100,
                Origin::Studio | Origin::Tag => 0,
            };
            (score > 0).then_some((score, origin, name))
        });
        // The first of equals: names come in the order of `Origin`.
        if let Some((score, origin, name)) = best.reduce(|a, b| if b.0 > a.0 { b } else { a }) {
            let why = match origin {
                Origin::Title => Value::Null,
                Origin::Alias => json!({"kind":"alias","name":name.text}),
                Origin::Translation => json!({"kind":"translation","name":name.text}),
                Origin::Studio => json!({"kind":"studio","name":name.text}),
                Origin::Tag => json!({"kind":"tag","name":name.text}),
            };
            works.push(FoundWork { at, score, why });
        }
    }
    let mut entities = Vec::new();
    for entity in all.entities.iter() {
        let best = entity.names.iter().map(|name| (wanted.score(&name.key, &mut scratch), name));
        let Some((score, name)) = best.reduce(|a, b| if b.0 > a.0 { b } else { a }) else { continue };
        if score > 0 {
            let shown = *name.text == *entity.name || entity.original.as_ref() == Some(&name.text);
            entities.push(FoundEntity {
                entity,
                score,
                matched: (!shown).then_some(&*name.text),
                by: &name.text,
            });
        }
    }
    // Guesses only help when nothing is certain.
    let by_file = files::works(files);
    let sure = !by_file.is_empty()
        || works.iter().map(|w| w.score).chain(entities.iter().map(|e| e.score)).any(|s| s >= text::SURE);
    if sure {
        works.retain(|w| w.score >= text::SURE);
        entities.retain(|e| e.score >= text::SURE);
    }
    entities.sort_by(|a, b| {
        let rank = |e: &FoundEntity| (text::tier(e.score), e.entity.weight(), e.score);
        rank(b).cmp(&rank(a)).then_with(|| a.entity.id.cmp(&b.entity.id))
    });
    let meant = entities.iter().filter(|e| e.score >= text::BEGINS).count();
    // Even a one-character alias is a full name. Only following a prefix needs a length and breadth limit.
    let prefixes = wanted.telling() && meant <= TOO_MANY;
    let matches = entities
        .iter()
        .take_while(|e| e.score >= text::BEGINS)
        .enumerate()
        .filter(|(at, e)| e.score == text::EXACT || (prefixes && *at < followed));
    if meant > 0 {
        let mut known = works.iter().enumerate().map(|(i, w)| (w.at, i)).collect::<HashMap<_, _>>();
        for (_, found) in matches {
            for credit in &found.entity.credits {
                for at in all.by_vndb.get(&credit.vndb).into_iter().flatten() {
                    // After the works that carry the name themselves, but before those that share a tag.
                    let score = text::SURE + 20 + (found.score - text::BEGINS) / 10;
                    let kind = match found.entity.kind {
                        Kind::Person if credit.roles.contains("voice") => "voice",
                        Kind::Person => "staff",
                        kind => kind.name(),
                    };
                    let name = credit.credited.as_deref().unwrap_or(&found.entity.name);
                    // Credited under one name and looked for by another. The romanized name stands for the original.
                    let entity = found.entity;
                    let by = match &entity.original {
                        Some(original) if *found.by == *entity.name => original,
                        _ => found.by,
                    };
                    let by = (by != name).then_some(by);
                    let why = json!({"kind":kind,"name":name,"by":by,"characters":credit.voices});
                    match known.get(at) {
                        Some(i) if works[*i].score >= score => {}
                        Some(i) => works[*i] = FoundWork { at: *at, score, why },
                        None => {
                            known.insert(*at, works.len());
                            works.push(FoundWork { at: *at, score, why });
                        }
                    }
                }
            }
        }
    }
    // Last, those whose files are called that.
    if !by_file.is_empty() {
        let known = works.iter().map(|w| w.at).collect::<HashSet<_>>();
        for (at, work) in all.works.iter().enumerate().filter(|(at, _)| !known.contains(at)) {
            if let Some(name) = by_file.get(&*work.id) {
                works.push(FoundWork { at, score: text::SURE, why: json!({"kind":"file","name":name}) });
            }
        }
    }
    // Works come newest first, which decides between equals.
    works.sort_by(|a, b| b.score.cmp(&a.score).then(a.at.cmp(&b.at)));
    Found { works, entities }
}

/// The works a query finds, for the collection page: it filters and sorts them itself.
pub(crate) fn works(a: &App, query: &str) -> Result<BTreeSet<String>, ApiError> {
    let Some(wanted) = Wanted::new(query) else { return Ok(Default::default()) };
    let all = a.finder.snapshot(a)?;
    let files = files::all(a)?;
    let found = look(&all, &wanted, TOO_MANY, &files::look(&files, &wanted));
    Ok(found.works.iter().map(|w| all.works[w.at].id.to_string()).collect())
}

/// Who had which part in which works of the collection, for the statistics.
pub(crate) struct Credits {
    pub pages: std::sync::Arc<crate::collection_profiles::PageTerms>,
    pub crafts: Vec<(&'static str, Vec<Person>)>,
    /// Names are still being read, so there will be more in a moment.
    pub pending: bool,
}
pub(crate) struct Person {
    pub id: std::sync::Arc<str>,
    pub name: std::sync::Arc<str>,
    pub original: Option<std::sync::Arc<str>>,
    /// Identities of works, each once.
    pub works: Vec<std::sync::Arc<str>>,
}
const CRAFTS: [(&str, &[&str]); 4] = [
    ("voice", &["voice"]),
    ("scenario", &["scenario"]),
    ("art", &["art", "chardesign"]),
    ("music", &["music", "songs"]),
];
pub(crate) fn credits(a: &App, spoilers: bool) -> Result<Credits, ApiError> {
    let all = a.finder.snapshot(a)?;
    let crafts = CRAFTS.map(|(craft, roles)| {
        let people = all.entities.iter().filter(|entity| entity.kind == Kind::Person).filter_map(|entity| {
            let credits = entity.credits.iter().filter(|c| roles.iter().any(|role| c.roles.contains(*role)));
            let mut at = credits.filter_map(|c| all.by_vndb.get(&c.vndb)).flatten().collect::<Vec<_>>();
            at.sort_unstable();
            at.dedup();
            (!at.is_empty()).then(|| Person {
                id: entity.id.clone(),
                name: entity.name.clone(),
                original: entity.original.clone(),
                works: at.into_iter().map(|at| all.works[*at].id.clone()).collect(),
            })
        });
        (craft, people.collect())
    });
    // The first index can finish before the work pages that supply its credits arrive.
    let pending = all.pending
        || a.db.read().query_row(
            "SELECT EXISTS(SELECT 1 FROM collection_downloads d JOIN works w ON w.id=d.work_id
          WHERE w.vndb_id<>'' AND d.error='' AND d.retry_at<=?1)
          OR EXISTS(SELECT 1 FROM jobs WHERE kind='artwork' AND state IN ('queued','running'))",
            [crate::db::now()],
            |r| r.get::<_, bool>(0),
        )?;
    Ok(Credits { crafts: crafts.into(), pending, pages: a.finder.page_terms(a, spoilers)? })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    #[serde(default)]
    q: String,
    /// Look at the names of files too. An app that asks knows what to do with them.
    #[serde(default)]
    files: bool,
}
pub async fn get(State(a): State<App>, h: HeaderMap, Query(request): Query<Request>) -> crate::Result<Value> {
    let who = crate::access::authenticate(&a, &h)?;
    if request.q.encode_utf16().count() > 200 {
        return Err(ApiError(crate::say::COLLECTION_SEARCH_TOO_LONG.into()));
    }
    let files = request.files.then_some(Files { waiting: who.role != "web" });
    crate::off_thread(move || Ok(Json(answer(&a, &request.q, files)?))).await
}
#[derive(Clone, Copy)]
struct Files {
    /// Also those without a work, for whoever can give them one.
    waiting: bool,
}
fn answer(a: &App, query: &str, look_at: Option<Files>) -> Result<Value, ApiError> {
    let all = a.finder.snapshot(a)?;
    let Some(wanted) = Wanted::new(query) else {
        return Ok(json!({"groups":[],"guess":false,"pending":false}));
    };
    let groups_of_files = if look_at.is_some() { files::all(a)? } else { Default::default() };
    let files = files::look(&groups_of_files, &wanted);
    let found = look(&all, &wanted, FOLLOWED, &files);
    let mut groups = Vec::new();
    if let Some(best) = found.works.first() {
        let c = a.db.read();
        let mut items = Vec::new();
        for work in found.works.iter().take(MAX_WORKS) {
            // Removed in this very moment.
            let Some(body) = crate::work_catalog::one(&c, &all.works[work.at].id)? else { continue };
            items.push(json!({"work":body,"why":work.why}));
        }
        groups.push((best.score + 1, json!({"kind":"work","total":found.works.len(),"items":items})));
    }
    for kind in [Kind::Person, Kind::Character, Kind::Company] {
        let of_kind = found.entities.iter().filter(|e| e.entity.kind == kind).collect::<Vec<_>>();
        if let Some(best) = of_kind.first() {
            let items = of_kind.iter().take(MAX_ENTITIES).map(|e| item(&all, e)).collect::<Vec<_>>();
            groups.push((best.score, json!({"kind":kind.name(),"total":of_kind.len(),"items":items})));
        }
    }
    let guess = !groups.is_empty() && groups.iter().all(|(score, _)| *score < text::SURE);
    // What was most likely meant comes first.
    groups.sort_by_key(|(score, _)| std::cmp::Reverse(*score));
    let groups = groups.into_iter().map(|(_, group)| group).collect::<Vec<_>>();
    let mut answer = json!({"groups":groups,"guess":guess,"pending":all.pending});
    if look_at.is_some_and(|look_at| look_at.waiting) {
        answer["waiting"] = files::waiting(&files, MAX_FILES);
    }
    Ok(answer)
}
fn item(all: &Snapshot, found: &FoundEntity) -> Value {
    let entity = found.entity;
    let mut works =
        entity.credits.iter().filter_map(|c| all.by_vndb.get(&c.vndb)).flatten().collect::<Vec<_>>();
    works.sort_unstable();
    let title = works.first().and_then(|at| all.works[**at].names.first()).map(|(_, name)| &name.text);
    let mut roles = HashMap::<&str, usize>::new();
    for role in entity.credits.iter().flat_map(|c| &c.roles) {
        *roles.entry(role).or_default() += 1;
    }
    let mut roles = roles.into_iter().collect::<Vec<_>>();
    roles.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
    let roles = roles.into_iter().map(|(role, _)| role).collect::<Vec<_>>();
    json!({"id":entity.id,"name":entity.name,"original":entity.original,"image":entity.image,"matched":found.matched,"roles":roles,"works":works.len(),"title":title})
}
