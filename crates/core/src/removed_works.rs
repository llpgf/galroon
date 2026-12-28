//! Taking works out of the collection, and putting them back exactly as they were.
//!
//! Only a work without files can go: with files it would come straight back from the next match. Its rows leave their
//! tables and are kept together in `removed_works`, so nothing else has to know about works that are not there.
use crate::{ApiError, App, Result};
use axum::{extract::State, http::HeaderMap, Json};
use rusqlite::{params, params_from_iter, types::Value as Sql, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;
type R<T> = std::result::Result<T, ApiError>;

const MAX_WORKS: usize = 10_000;
/// Every table with a `work_id` that belongs to a work, in the order they can be filled again. `resource_bindings`
/// belongs to files, `collection_downloads` is made anew for every work, and histories may name one that is gone.
pub(crate) const OWNED: &[&str] = &[
    "work_releases",
    "work_preferences",
    "bangumi_links",
    "bangumi_vndb",
    "vndb_sync_links",
    "custom_tag_works",
];
/// An entry that a sync account has for a removed work: it is not offered as a new one.
const ACCOUNTS: &[(&str, &str)] =
    &[("bangumi_links", "bangumi_ignored"), ("vndb_sync_links", "vndb_sync_ignored")];

pub fn migrate(c: &Connection) -> rusqlite::Result<()> {
    // Schema 62.
    c.execute_batch("CREATE TABLE IF NOT EXISTS removed_works(id TEXT PRIMARY KEY,title TEXT NOT NULL,original_title TEXT NOT NULL,cover TEXT NOT NULL,removed INTEGER NOT NULL,rows TEXT NOT NULL);")
}

/// Rows as JSON, whatever columns the table has.
fn rows(c: &Connection, table: &str, condition: &str, set: &str) -> rusqlite::Result<Vec<Value>> {
    let mut q = c.prepare_cached(&format!("SELECT * FROM {table} WHERE {condition}"))?;
    let names = q.column_names().into_iter().map(str::to_owned).collect::<Vec<_>>();
    let found = q
        .query_map([set], |r| {
            let mut row = Map::new();
            for (i, name) in names.iter().enumerate() {
                let value = match r.get::<_, Sql>(i)? {
                    Sql::Null => Value::Null,
                    Sql::Integer(n) => json!(n),
                    Sql::Real(n) => json!(n),
                    Sql::Text(s) => json!(s),
                    // No table here has any; one that gets them has to say how they are kept.
                    Sql::Blob(_) => {
                        return Err(rusqlite::Error::InvalidColumnType(
                            i,
                            name.clone(),
                            rusqlite::types::Type::Blob,
                        ))
                    }
                };
                row.insert(name.clone(), value);
            }
            Ok(Value::Object(row))
        })?
        .collect();
    found
}
/// Puts one row back. Columns that no longer exist are left out; one that something else took since stays theirs.
fn put(c: &Connection, table: &str, row: &Value) -> rusqlite::Result<bool> {
    let known = c
        .prepare_cached("SELECT name FROM pragma_table_info(?1)")?
        .query_map([table], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<BTreeSet<_>>>()?;
    let (names, values): (Vec<_>, Vec<_>) = row
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(name, _)| known.contains(*name))
        .map(|(name, value)| {
            let value = match value {
                Value::Number(n) => {
                    n.as_i64().map_or_else(|| Sql::Real(n.as_f64().unwrap_or_default()), Sql::Integer)
                }
                Value::String(s) => Sql::Text(s.clone()),
                _ => Sql::Null,
            };
            (name.as_str(), value)
        })
        .unzip();
    let marks = vec!["?"; names.len()].join(",");
    let done = c
        .prepare_cached(&format!("INSERT OR IGNORE INTO {table}({}) VALUES({marks})", names.join(",")))?
        .execute(params_from_iter(values))?;
    Ok(done == 1)
}

/// The work and those merged into it, itself first. None when it is not in the collection.
fn family(c: &Connection, id: &str) -> rusqlite::Result<Option<Vec<String>>> {
    let there: bool = c
        .prepare_cached("SELECT EXISTS(SELECT 1 FROM works WHERE id=?1 AND merged_into IS NULL)")?
        .query_row([id], |r| r.get(0))?;
    if !there {
        return Ok(None);
    }
    let members = c
        .prepare_cached("WITH RECURSIVE f(id,depth) AS (SELECT ?1,0 UNION SELECT w.id,f.depth+1 FROM f JOIN works w ON w.merged_into=f.id) SELECT id FROM f ORDER BY depth,id")?
        .query_map([id], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Some(members))
}
const IN_SET: &str = "work_id IN (SELECT value FROM json_each(?1))";

/// False when files belong to it.
fn remove_one(c: &Connection, id: &str, members: &[String]) -> R<bool> {
    let set = json!(members).to_string();
    let files: bool = c
        .prepare_cached("SELECT EXISTS(SELECT 1 FROM resource_bindings b JOIN resource_files f ON f.resource_id=b.resource_id WHERE b.work_id IN (SELECT value FROM json_each(?1))) OR EXISTS(SELECT 1 FROM resources r JOIN resource_files f ON f.resource_id=r.id WHERE r.work_id IN (SELECT value FROM json_each(?1)))")?
        .query_row([&set], |r| r.get(0))?;
    if files {
        return Ok(false);
    }
    // A group whose files are all gone holds on to nothing.
    c.prepare_cached(&format!("DELETE FROM resource_bindings WHERE {IN_SET}"))?.execute([&set])?;
    c.prepare_cached(&format!("UPDATE resources SET work_id=NULL,revision=revision+1 WHERE {IN_SET}"))?
        .execute([&set])?;

    let mut kept = Map::new();
    let works = rows(c, "works", "id IN (SELECT value FROM json_each(?1)) ORDER BY (SELECT key FROM json_each(?1) WHERE value=works.id)", &set)?;
    let vndb = works[0]["vndb_id"].as_str().filter(|id| !id.is_empty()).map(|id| format!("vndb:{id}"));
    let (title, original, cover) =
        (works[0]["title"].clone(), works[0]["original_title"].clone(), works[0]["cover"].clone());
    kept.insert("works".into(), json!(works));
    for table in OWNED {
        kept.insert((*table).into(), json!(rows(c, table, IN_SET, &set)?));
    }
    // The editions nobody else has go too.
    let editions = "id IN (SELECT release_id FROM work_releases WHERE work_id IN (SELECT value FROM json_each(?1))) AND NOT EXISTS(SELECT 1 FROM work_releases o WHERE o.release_id=releases.id AND o.work_id NOT IN (SELECT value FROM json_each(?1))) AND NOT EXISTS(SELECT 1 FROM resource_bindings b WHERE b.release_id=releases.id)";
    let releases = rows(c, "releases", editions, &set)?;

    // On a list it stays, as a work that is not in the collection, when VNDB knows it.
    let keys = json!(members.iter().map(|id| format!("local:{id}")).chain(vndb.clone()).collect::<Vec<_>>())
        .to_string();
    let entries = rows(
        c,
        "list_entries",
        "work_key IN (SELECT value FROM json_each(?1)) ORDER BY list_id,position",
        &keys,
    )?;
    let covers = rows(c, "list_details", "cover IN (SELECT value FROM json_each(?1))", &keys)?;
    let mut variants = Vec::new();
    let mut lists = BTreeSet::new();
    for entry in &entries {
        let (entry_id, list) = (entry["id"].as_str().unwrap_or(""), entry["list_id"].as_str().unwrap_or(""));
        lists.insert(list.to_owned());
        let stays = match &vndb {
            Some(key) => {
                c.prepare_cached(
                    "UPDATE OR IGNORE list_entries SET work_key=?2,preferred_release_id=NULL WHERE id=?1",
                )?
                .execute([entry_id, key])?
                    == 1
            }
            None => false,
        };
        if !stays {
            variants.extend(rows(c, "list_entry_variants", "entry_id=?1", entry_id)?);
            c.execute("DELETE FROM list_entry_variants WHERE entry_id=?1", [entry_id])?;
            c.execute("DELETE FROM list_entries WHERE id=?1", [entry_id])?;
        }
    }
    for list in &lists {
        crate::lists::renumber(c, list)?;
        c.execute("UPDATE curated_lists SET revision=revision+1 WHERE id=?1", [list])?;
    }
    c.prepare_cached("UPDATE list_details SET cover=?2 WHERE cover IN (SELECT value FROM json_each(?1))")?
        .execute(params![keys, vndb])?;
    kept.insert("list_entries".into(), json!(entries));
    kept.insert("list_entry_variants".into(), json!(variants));
    kept.insert("list_details".into(), json!(covers));

    for (links, ignored) in ACCOUNTS {
        c.prepare_cached(&format!(
            "INSERT OR IGNORE INTO {ignored} SELECT subject_id FROM {links} WHERE {IN_SET}"
        ))?
        .execute([&set])?;
    }
    c.prepare_cached(&format!("UPDATE custom_tags SET revision=revision+1 WHERE id IN (SELECT tag_id FROM custom_tag_works WHERE {IN_SET})"))?.execute([&set])?;
    let gone = json!(releases.iter().map(|r| r["id"].clone()).collect::<Vec<_>>()).to_string();
    kept.insert("releases".into(), json!(releases));
    for table in OWNED.iter().rev() {
        c.prepare_cached(&format!("DELETE FROM {table} WHERE {IN_SET}"))?.execute([&set])?;
    }
    c.prepare_cached("DELETE FROM releases WHERE id IN (SELECT value FROM json_each(?1))")?
        .execute([gone])?;
    c.prepare_cached("DELETE FROM works WHERE id IN (SELECT value FROM json_each(?1))")?.execute([&set])?;
    c.execute(
        "INSERT INTO removed_works(id,title,original_title,cover,removed,rows) VALUES(?1,?2,?3,?4,?5,?6)",
        params![
            id,
            title.as_str(),
            original.as_str(),
            cover.as_str().unwrap_or(""),
            crate::db::now(),
            Value::Object(kept).to_string()
        ],
    )?;
    Ok(true)
}

/// False when another card for the same work has been made since.
fn restore_one(c: &Connection, id: &str, kept: &Value) -> R<bool> {
    let list = |table: &str| kept[table].as_array().cloned().unwrap_or_default();
    for work in list("works") {
        let taken: bool = c
            .prepare_cached("SELECT EXISTS(SELECT 1 FROM works WHERE id=?1 OR (vndb_id<>'' AND vndb_id=?2 AND coalesce(vndb_release,'')=coalesce(?3,'')))")?
            .query_row(params![work["id"].as_str(), work["vndb_id"].as_str(), work["vndb_release"].as_str()], |r| r.get(0))?;
        if taken {
            return Ok(false);
        }
    }
    for work in list("works") {
        put(c, "works", &work)?;
        // What a new work gets by itself is not what this one had.
        c.prepare_cached("UPDATE works SET status_since=?2,added_at=?3 WHERE id=?1")?.execute(params![
            work["id"].as_str(),
            work["status_since"].as_i64(),
            work["added_at"].as_i64()
        ])?;
    }
    for release in list("releases") {
        put(c, "releases", &release)?;
    }
    let exists = |table: &str, id: &Value| {
        c.prepare_cached(&format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id=?1)"))?
            .query_row([id.as_str()], |r| r.get::<_, bool>(0))
    };
    for table in OWNED {
        for row in list(table) {
            // An edition or a tag that was deleted in the meantime stays deleted.
            if row.get("release_id").is_some_and(|id| !exists("releases", id).unwrap_or(false))
                || row
                    .get("preferred_release_id")
                    .is_some_and(|id| !id.is_null() && !exists("releases", id).unwrap_or(false))
                || row.get("tag_id").is_some_and(|id| !exists("custom_tags", id).unwrap_or(false))
            {
                continue;
            }
            put(c, table, &row)?;
        }
    }
    let works = json!(list("works").iter().map(|w| w["id"].clone()).collect::<Vec<_>>()).to_string();
    c.prepare_cached(&format!("UPDATE custom_tags SET revision=revision+1 WHERE id IN (SELECT tag_id FROM custom_tag_works WHERE {IN_SET})"))?.execute([&works])?;
    for (links, ignored) in ACCOUNTS {
        c.prepare_cached(&format!(
            "DELETE FROM {ignored} WHERE subject_id IN (SELECT subject_id FROM {links} WHERE {IN_SET})"
        ))?
        .execute([&works])?;
    }
    let mut lists = BTreeSet::new();
    for entry in list("list_entries") {
        if !exists("curated_lists", &entry["list_id"])? {
            continue;
        }
        let list_id = entry["list_id"].as_str().unwrap_or("").to_owned();
        if exists("list_entries", &entry["id"])? {
            c.execute(
                "UPDATE list_entries SET preferred_release_id=?2 WHERE id=?1 AND preferred_release_id IS NULL",
                params![entry["id"].as_str(), entry["preferred_release_id"].as_str()],
            )?;
        } else {
            // Taken off the list by hand since, or put on it again: that is the newer wish.
            let vndb = kept["works"][0]["vndb_id"].as_str().is_some_and(|id| !id.is_empty());
            if vndb {
                continue;
            }
            c.execute(
                "UPDATE list_entries SET position=position+1 WHERE list_id=?1 AND position>=?2",
                params![list_id, entry["position"].as_i64()],
            )?;
            put(c, "list_entries", &entry)?;
            crate::lists::renumber(c, &list_id)?;
        }
        lists.insert(list_id);
    }
    for variant in list("list_entry_variants") {
        if exists("list_entries", &variant["entry_id"])? {
            put(c, "list_entry_variants", &variant)?;
        }
    }
    for list in lists {
        c.execute("UPDATE curated_lists SET revision=revision+1 WHERE id=?1", [list])?;
    }
    for detail in list("list_details") {
        c.execute(
            "UPDATE list_details SET cover=?3 WHERE list_id=?1 AND smart=?2 AND cover IS NULL",
            params![detail["list_id"].as_str(), detail["smart"].as_i64(), detail["cover"].as_str()],
        )?;
    }
    // Whoever still has the page open from before has to read it again.
    c.execute("UPDATE works SET revision=revision+1 WHERE id=?1", [id])?;
    Ok(true)
}

fn count(ids: usize) -> R<()> {
    if ids == 0 {
        return Err(ApiError(crate::say::SELECT_WORKS.into()));
    }
    if ids > MAX_WORKS {
        return Err(ApiError(crate::say::TAG_TOO_MANY_WORKS.into()));
    }
    Ok(())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Chosen {
    ids: BTreeSet<String>,
}
fn remove_all(c: &Connection, ids: &BTreeSet<String>) -> R<Value> {
    count(ids.len())?;
    let (mut removed, mut with_files) = (Vec::new(), 0);
    for id in ids {
        let Some(members) = family(c, id)? else { continue };
        if remove_one(c, id, &members)? {
            removed.push(id);
        } else {
            with_files += 1;
        }
    }
    Ok(json!({"removed":removed,"with_files":with_files}))
}
fn restore_all(c: &Connection, ids: &BTreeSet<String>) -> R<Value> {
    count(ids.len())?;
    let (mut restored, mut taken) = (Vec::new(), 0);
    for id in ids {
        let kept: Option<String> =
            c.query_row("SELECT rows FROM removed_works WHERE id=?1", [id], |r| r.get(0)).optional()?;
        let Some(kept) = kept else { continue };
        let kept = serde_json::from_str(&kept).map_err(|e| ApiError(e.to_string()))?;
        if restore_one(c, id, &kept)? {
            c.execute("DELETE FROM removed_works WHERE id=?1", [id])?;
            restored.push(id);
        } else {
            taken += 1;
        }
    }
    Ok(json!({"restored":restored,"taken":taken}))
}
pub async fn remove(State(a): State<App>, h: HeaderMap, Json(v): Json<Chosen>) -> Result<Value> {
    crate::auth(&a, &h)?;
    crate::tag_batches::write(a, move |c| remove_all(c, &v.ids)).await
}
pub async fn restore(State(a): State<App>, h: HeaderMap, Json(v): Json<Chosen>) -> Result<Value> {
    crate::auth(&a, &h)?;
    crate::tag_batches::write(a, move |c| restore_all(c, &v.ids)).await
}
/// For good: only what is no longer in the collection anyway.
pub async fn forget(State(a): State<App>, h: HeaderMap, Json(v): Json<Chosen>) -> Result<Value> {
    crate::auth(&a, &h)?;
    crate::tag_batches::write(a, move |c| {
        count(v.ids.len())?;
        let forgotten = c.execute(
            "DELETE FROM removed_works WHERE id IN (SELECT value FROM json_each(?1))",
            [json!(v.ids).to_string()],
        )?;
        Ok(json!({"forgotten":forgotten}))
    })
    .await
}
pub async fn list(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    crate::blocking_read(&a, &h, |c| {
        let items = c
            .prepare("SELECT id,title,original_title,cover,removed FROM removed_works ORDER BY removed DESC,title,id")?
            .query_map([], |r| {
                Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"original_title":r.get::<_,String>(2)?,"cover":r.get::<_,String>(3)?,"removed":r.get::<_,i64>(4)?}))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Json(json!({"items":items})))
    })
    .await
}

#[cfg(test)]
mod tests;
