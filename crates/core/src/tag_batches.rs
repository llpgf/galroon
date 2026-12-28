//! Several of your own tags on several works in one step: what they have now, one change for all, one undo.
use crate::{
    custom_tags::{
        assign, digest, insert, keep_receipt, members, name_key, raw_members, receipt, remember_undo,
        unassign, undo_members, valid_name,
    },
    ApiError, App, Result,
};
use axum::{extract::State, http::HeaderMap, Json};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
type R<T> = std::result::Result<T, ApiError>;

const MAX_WORKS: usize = 10_000;
const MAX_TAGS: usize = 200;
/// The undo is offered right after a change, so only the latest ones are worth keeping.
const KEEP_BATCHES: i64 = 100;

pub fn migrate(c: &Connection) -> rusqlite::Result<()> {
    // Schema 58. `tags` lists what the batch touched, with the revision each tag had once it was done.
    c.execute_batch("CREATE TABLE IF NOT EXISTS tag_batches(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,tags TEXT NOT NULL,created INTEGER NOT NULL);")
}

/// The requested works still in the collection, each once.
fn present(c: &Connection, work_ids: &[String]) -> R<BTreeSet<String>> {
    if work_ids.is_empty() {
        return Err(ApiError(crate::say::SELECT_WORKS.into()));
    }
    if work_ids.len() > MAX_WORKS {
        return Err(ApiError(crate::say::TAG_TOO_MANY_WORKS.into()));
    }
    let mut q = c.prepare(
        "SELECT w.id FROM json_each(?1) j CROSS JOIN works w ON w.id=j.value WHERE w.merged_into IS NULL",
    )?;
    let found = q.query_map([json!(work_ids).to_string()], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    Ok(found)
}

/// The tags of one work, including those of works merged into it.
pub(crate) fn of_work(c: &Connection, id: &str) -> rusqlite::Result<Value> {
    let mut q = c.prepare_cached("WITH RECURSIVE ancestors(id) AS (VALUES(?1) UNION SELECT w.id FROM ancestors a JOIN works w ON w.merged_into=a.id) SELECT DISTINCT t.id,t.name FROM ancestors a JOIN custom_tag_works tw ON tw.work_id=a.id JOIN custom_tags t ON t.id=tw.tag_id WHERE t.deleted=0 ORDER BY t.name_key")?;
    let tags = q
        .query_map([id], |r| Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?})))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!(tags))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Assignments {
    work_ids: Vec<String>,
}
fn assignments_data(c: &Connection, work_ids: &[String]) -> R<Value> {
    let found = present(c, work_ids)?;
    let missing = work_ids.iter().filter(|id| !found.contains(*id)).collect::<BTreeSet<_>>();
    // A tag given to a work before it was merged belongs to the work that took its place.
    let mut q = c.prepare("WITH RECURSIVE ancestors(requested,id) AS (SELECT value,value FROM json_each(?1) UNION SELECT a.requested,w.id FROM ancestors a JOIN works w ON w.merged_into=a.id) SELECT t.tag_id,count(DISTINCT a.requested) FROM ancestors a JOIN custom_tag_works t ON t.work_id=a.id GROUP BY t.tag_id")?;
    let counts = q
        .query_map([json!(found).to_string()], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
        .collect::<rusqlite::Result<BTreeMap<_, _>>>()?;
    let mut q = c.prepare("SELECT id,name,deleted FROM custom_tags ORDER BY name_key")?;
    let (mut tags, mut deleted_names) = (Vec::new(), Vec::new());
    for row in
        q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, bool>(2)?)))?
    {
        let (id, name, deleted) = row?;
        if deleted {
            deleted_names.push(name);
        } else {
            tags.push(json!({"id":id,"name":name,"count":counts.get(&id).copied().unwrap_or(0)}));
        }
    }
    Ok(json!({"works":found.len(),"missing":missing,"tags":tags,"deleted_names":deleted_names}))
}
pub async fn assignments(
    State(a): State<App>,
    h: HeaderMap,
    Json(input): Json<Assignments>,
) -> Result<Value> {
    crate::auth(&a, &h)?;
    crate::read_blocking(&a, move |c| Ok(Json(assignments_data(c, &input.work_ids)?))).await
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Batch {
    request_id: String,
    work_ids: Vec<String>,
    #[serde(default)]
    add: Vec<String>,
    #[serde(default)]
    remove: Vec<String>,
    /// Names of tags to make on the way. One that exists by now is used as it is.
    #[serde(default)]
    create: Vec<String>,
}
#[derive(Deserialize, Serialize)]
struct Touched {
    id: String,
    revision: i64,
    created: bool,
}
struct Wanted {
    adding: bool,
    created: bool,
}
fn change(c: &Connection, input: &Batch) -> R<Value> {
    let digest = digest(&("tag-batch", input))?;
    if let Some(result) = receipt(c, &input.request_id, &digest)? {
        return Ok(result);
    }
    let works = present(c, &input.work_ids)?;
    if works.len() != input.work_ids.iter().collect::<BTreeSet<_>>().len() {
        return Err(ApiError(crate::say::SELECTED_WORK_CHANGED.into()));
    }
    if input.add.len() + input.remove.len() + input.create.len() > MAX_TAGS {
        return Err(ApiError(format!("Change at most {MAX_TAGS} tags at once")));
    }
    let mut wanted = BTreeMap::<String, Wanted>::new();
    for (ids, adding) in [(&input.add, true), (&input.remove, false)] {
        for id in ids {
            let active: bool = c
                .prepare_cached("SELECT EXISTS(SELECT 1 FROM custom_tags WHERE id=?1 AND deleted=0)")?
                .query_row([id], |r| r.get(0))?;
            if !active {
                return Err(ApiError(crate::say::TAG_CHANGED_OR_DELETED.into()));
            }
            want(&mut wanted, id.clone(), Wanted { adding, created: false })?;
        }
    }
    for name in &input.create {
        let name = valid_name(name)?;
        let existing: Option<(String, bool)> = c
            .query_row("SELECT id,deleted FROM custom_tags WHERE name_key=?1", [name_key(name)], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let (id, created) = match existing {
            Some((_, true)) => return Err(ApiError(crate::say::TAG_NAME_DELETED.into())),
            Some((id, false)) => (id, false),
            None => (insert(c, name)?, true),
        };
        want(&mut wanted, id, Wanted { adding: true, created })?;
    }
    let (mut touched, mut tags) = (Vec::new(), Vec::new());
    for (id, Wanted { adding, created }) in wanted {
        let have = members(c, &id)?;
        let changed = works.iter().filter(|work| have.contains(*work) != adding).cloned().collect::<Vec<_>>();
        // Nothing to do for this tag, so whoever is editing it elsewhere is not disturbed either.
        if changed.is_empty() {
            continue;
        }
        let before = raw_members(c, &id)?;
        for work in &changed {
            if adding {
                assign(c, &id, work)?;
            } else {
                unassign(c, &id, work)?;
            }
        }
        let (name, revision): (String, i64) = c.query_row(
            "UPDATE custom_tags SET revision=revision+1 WHERE id=?1 RETURNING name,revision",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        remember_undo(c, &id, revision, &before, &changed)?;
        let (added, removed) = if adding { (changed.len(), 0) } else { (0, changed.len()) };
        tags.push(json!({"id":id,"name":name,"added":added,"removed":removed,"created":created}));
        touched.push(Touched { id, revision, created });
    }
    let batch_id = (!touched.is_empty()).then(crate::db::id);
    if let Some(id) = &batch_id {
        c.execute(
            "INSERT INTO tag_batches(id,tags,created) VALUES(?1,?2,?3)",
            params![id, json!(touched).to_string(), crate::db::now()],
        )?;
        c.execute("DELETE FROM tag_batches WHERE seq<=last_insert_rowid()-?1", [KEEP_BATCHES])?;
    }
    let result = json!({"batch_id":batch_id,"works":works.len(),"tags":tags});
    keep_receipt(c, &input.request_id, &digest, &result)?;
    Ok(result)
}
/// Notes what should happen to a tag. The same wish twice is one wish; two different ones are a mistake.
fn want(wanted: &mut BTreeMap<String, Wanted>, id: String, wish: Wanted) -> R<()> {
    if let Some(earlier) = wanted.get(&id) {
        return if earlier.adding == wish.adding {
            Ok(())
        } else {
            Err(ApiError("A tag cannot be added and removed at once".into()))
        };
    }
    wanted.insert(id, wish);
    Ok(())
}
pub async fn batch(State(a): State<App>, h: HeaderMap, Json(input): Json<Batch>) -> Result<Value> {
    crate::auth(&a, &h)?;
    write(a, move |c| change(c, &input)).await
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Undo {
    request_id: String,
    batch_id: String,
}
fn take_back(c: &Connection, input: &Undo) -> R<Value> {
    let digest = digest(&("tag-batch-undo", input))?;
    if let Some(result) = receipt(c, &input.request_id, &digest)? {
        return Ok(result);
    }
    let gone = || ApiError(crate::say::TAG_UNDO_GONE.into());
    let tags: String = c
        .query_row("SELECT tags FROM tag_batches WHERE id=?1", [&input.batch_id], |r| r.get(0))
        .optional()?
        .ok_or_else(gone)?;
    let touched: Vec<Touched> = serde_json::from_str(&tags).map_err(|e| ApiError(e.to_string()))?;
    let used = crate::smart_lists::dependents(c)?;
    for Touched { id, revision, created } in &touched {
        // Every edit of a tag moves its revision, also one that only concerns a person or its name.
        let untouched: bool = c.query_row(
            "SELECT EXISTS(SELECT 1 FROM custom_tags WHERE id=?1 AND revision=?2 AND deleted=0)",
            params![id, revision],
            |r| r.get(0),
        )?;
        if !untouched {
            return Err(gone());
        }
        undo_members(c, id, *revision)?;
        if !created {
            c.execute("UPDATE custom_tags SET revision=revision+1 WHERE id=?1", [id])?;
            continue;
        }
        if used.contains_key(id) {
            return Err(ApiError(crate::say::TAG_UNDO_IN_USE.into()));
        }
        // Kept as deleted it would still hold its name, and making it again would be refused.
        c.execute("DELETE FROM tag_undo WHERE tag_id=?1", [id])?;
        c.execute("DELETE FROM custom_tags WHERE id=?1", [id])?;
    }
    c.execute("DELETE FROM tag_batches WHERE id=?1", [&input.batch_id])?;
    let result = json!({"tags":touched.len()});
    keep_receipt(c, &input.request_id, &digest, &result)?;
    Ok(result)
}
pub async fn undo(State(a): State<App>, h: HeaderMap, Json(input): Json<Undo>) -> Result<Value> {
    crate::auth(&a, &h)?;
    write(a, move |c| take_back(c, &input)).await
}
/// All of it or nothing, away from the async workers: ten thousand works take a moment.
pub(crate) async fn write(
    a: App,
    change: impl FnOnce(&Connection) -> R<Value> + Send + 'static,
) -> Result<Value> {
    tokio::task::spawn_blocking(move || {
        let mut c = a.db.lock().map_err(|e| ApiError(e.to_string()))?;
        let tx = c.transaction()?;
        let result = change(&tx)?;
        tx.commit()?;
        Ok(Json(result))
    })
    .await
    .map_err(|e| ApiError(e.to_string()))?
}

#[cfg(test)]
mod tests;
