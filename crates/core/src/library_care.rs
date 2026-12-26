//! Upkeep of the catalog's records of files: taking a source out, clearing files that are gone and listing what scans
//! left out. Nothing here touches a file on disk, and works always stay with everything written about them.
use crate::{db::now, say, ApiError, App};
use axum::{
    extract::{Path as Route, Query, State},
    http::HeaderMap,
    Json,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
type R<T> = Result<T, String>;
fn sql<T>(r: rusqlite::Result<T>) -> R<T> {
    r.map_err(|e| e.to_string())
}
/// Taking files out makes SQLite look for whatever still names each one. An index changes no stored row and older
/// releases keep it up to date, so it needs no schema version.
pub fn migrate(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE INDEX IF NOT EXISTS hash_entries_file ON hash_entries(file_id);")
}
fn count(c: &Connection, query: &str) -> R<i64> {
    sql(c.query_row(query, [], |r| r.get(0)))
}

/// Files and file groups about to leave the catalog, in two temporary tables of this connection.
/// `gone_resources` holds the groups that have no file left once the files are gone.
struct Gone;
impl Gone {
    fn begin(c: &Connection) -> R<()> {
        sql(c.execute_batch(
            "CREATE TEMP TABLE IF NOT EXISTS gone_files(id TEXT PRIMARY KEY) WITHOUT ROWID;
             CREATE TEMP TABLE IF NOT EXISTS gone_resources(id TEXT PRIMARY KEY) WITHOUT ROWID;
             CREATE TEMP TABLE IF NOT EXISTS gone_works(id TEXT PRIMARY KEY) WITHOUT ROWID;
             CREATE TEMP TABLE IF NOT EXISTS gone_plans(id TEXT PRIMARY KEY) WITHOUT ROWID;
             DELETE FROM gone_files; DELETE FROM gone_resources; DELETE FROM gone_works; DELETE FROM gone_plans;",
        ))
    }
    /// Works out what follows from `gone_files`: groups, the works they belong to, and the file plans about them.
    fn follow(c: &Connection) -> R<()> {
        sql(c.execute_batch(
            "INSERT OR IGNORE INTO gone_resources SELECT rf.resource_id FROM resource_files rf JOIN gone_files g ON g.id=rf.file_id
               WHERE NOT EXISTS(SELECT 1 FROM resource_files o WHERE o.resource_id=rf.resource_id AND o.file_id NOT IN (SELECT id FROM gone_files));
             INSERT OR IGNORE INTO gone_works SELECT b.work_id FROM resource_bindings b JOIN gone_resources g ON g.id=b.resource_id;
             INSERT OR IGNORE INTO gone_works SELECT r.work_id FROM resources r JOIN gone_resources g ON g.id=r.id WHERE r.work_id IS NOT NULL;
             INSERT OR IGNORE INTO gone_plans SELECT l.plan_id FROM plan_locations l JOIN gone_resources g ON g.id=l.resource_id;
             INSERT OR IGNORE INTO gone_plans SELECT p.id FROM plans p,json_each(p.items) i WHERE json_extract(i.value,'$.file_id') IN (SELECT id FROM gone_files);",
        ))
    }
    /// A plan that moved some of its files, or is moving them, still needs these records.
    fn refuse_unfinished_plans(c: &Connection) -> R<()> {
        let unfinished = count(
            c,
            "SELECT count(*) FROM plans WHERE id IN (SELECT id FROM gone_plans) AND state IN ('executing','partial')",
        )?;
        if unfinished > 0 {
            return Err(say::CARE_PLAN_PARTIAL.into());
        }
        Ok(())
    }
    /// Works that keep no file group at all.
    fn emptied_works(c: &Connection) -> R<i64> {
        count(
            c,
            "SELECT count(*) FROM gone_works w WHERE NOT EXISTS(SELECT 1 FROM resource_bindings b JOIN resource_files f ON f.resource_id=b.resource_id WHERE b.work_id=w.id AND b.resource_id NOT IN (SELECT id FROM gone_resources))
               AND NOT EXISTS(SELECT 1 FROM resources r JOIN resource_files f ON f.resource_id=r.id WHERE r.work_id=w.id AND r.id NOT IN (SELECT id FROM gone_resources))",
        )
    }
    /// Removes the records. Every table that refers to a file or a file group has to be cleared here;
    /// a test walks the schema and fails when a new one is missing.
    fn forget(c: &Connection) -> R<()> {
        sql(c.execute_batch(
            "UPDATE plans SET state='superseded',approved=NULL WHERE id IN (SELECT id FROM gone_plans) AND state NOT IN ('completed','superseded');
             DELETE FROM plan_origins WHERE plan_id IN (SELECT l.plan_id FROM plan_locations l JOIN gone_resources g ON g.id=l.resource_id);
             DELETE FROM plan_locations WHERE resource_id IN (SELECT id FROM gone_resources);
             UPDATE resources SET revision=revision+1 WHERE id NOT IN (SELECT id FROM gone_resources) AND id IN (SELECT rf.resource_id FROM resource_files rf JOIN gone_files g ON g.id=rf.file_id);
             DELETE FROM match_items WHERE resource_id IN (SELECT id FROM gone_resources);
             DELETE FROM match_suggestions WHERE resource_id IN (SELECT id FROM gone_resources);
             DELETE FROM resource_bindings WHERE resource_id IN (SELECT id FROM gone_resources);
             DELETE FROM issues WHERE resource_id IN (SELECT id FROM gone_resources);
             DELETE FROM resource_files WHERE file_id IN (SELECT id FROM gone_files);
             DELETE FROM hash_entries WHERE file_id IN (SELECT id FROM gone_files);
             DELETE FROM observations WHERE file_id IN (SELECT id FROM gone_files);
             DELETE FROM files WHERE id IN (SELECT id FROM gone_files);
             DELETE FROM resources WHERE id IN (SELECT id FROM gone_resources);
             UPDATE works SET revision=revision+1 WHERE id IN (SELECT id FROM gone_works);",
        ))
    }
    fn end(c: &Connection) -> R<()> {
        sql(c.execute_batch(
            "DROP TABLE gone_files; DROP TABLE gone_resources; DROP TABLE gone_works; DROP TABLE gone_plans;",
        ))
    }
}

/// What taking a source out would do. `digest` changes with anything the numbers stand for.
fn removal(c: &Connection, rid: &str) -> R<Value> {
    let (path, label, role): (String, String, String) = sql(c
        .query_row("SELECT path,label,role FROM roots WHERE id=?1", [rid], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional())?
    .ok_or(say::NOT_FOUND)?;
    let fixed: Option<String> = sql(c
        .query_row("SELECT value FROM settings WHERE key=?1", [crate::managed_root::KEY], |r| r.get(0))
        .optional())?;
    if role != "source" || fixed.as_deref() == Some(path.as_str()) {
        return Err(say::CARE_SOURCE_FIXED.into());
    }
    crate::roots::require_files_idle(c)?;
    let isolated = {
        let mut s = sql(c.prepare("SELECT original FROM quarantine WHERE state='isolated'"))?;
        let rows =
            sql(sql(s.query_map([], |r| r.get::<_, String>(0)))?.collect::<rusqlite::Result<Vec<_>>>())?;
        rows.iter().any(|original| Path::new(original).starts_with(&path))
    };
    if isolated {
        return Err(say::CARE_SOURCE_QUARANTINE.into());
    }
    Gone::begin(c)?;
    sql(c.execute("INSERT INTO gone_files SELECT id FROM files WHERE root_id=?1", [rid]))?;
    // Groups of this source whose files were all detached before have nothing left to keep them for.
    sql(c.execute("INSERT INTO gone_resources SELECT id FROM resources r WHERE root_id=?1 AND NOT EXISTS(SELECT 1 FROM resource_files f WHERE f.resource_id=r.id)", [rid]))?;
    Gone::follow(c)?;
    Gone::refuse_unfinished_plans(c)?;
    let undo: i64 = sql(c.query_row(
        "SELECT count(*) FROM plans p JOIN plan_origins o ON o.plan_id=p.id WHERE p.state='completed' AND (p.id IN (SELECT id FROM gone_plans) OR json_extract(o.snapshot,'$.root_id')=?1)
           AND NOT EXISTS(SELECT 1 FROM plan_reversals v JOIN plans d ON d.id=v.plan_id WHERE v.original_plan_id=p.id AND d.state='completed')",
        [rid],
        |r| r.get(0),
    ))?;
    let mut value = json!({
        "root_id":rid,"label":label,"path":path,
        "files":count(c, "SELECT count(*) FROM gone_files")?,
        "bytes":count(c, "SELECT coalesce(sum(size),0) FROM files WHERE id IN (SELECT id FROM gone_files)")?,
        "resources":count(c, "SELECT count(*) FROM gone_resources")?,
        "matched":count(c, "SELECT count(*) FROM gone_resources g WHERE EXISTS(SELECT 1 FROM resource_bindings b WHERE b.resource_id=g.id)")?,
        "works":count(c, "SELECT count(*) FROM gone_works")?,
        "emptied":Gone::emptied_works(c)?,
        "plans":count(c, "SELECT count(*) FROM plans WHERE id IN (SELECT id FROM gone_plans) AND state NOT IN ('completed','superseded')")?,
        "undo":undo,
    });
    let state = count(
        c,
        "SELECT coalesce(sum(revision),0) FROM resources WHERE id IN (SELECT id FROM gone_resources)",
    )?;
    value["digest"] = json!(hex::encode(Sha256::digest(format!("{value}|{state}").as_bytes())));
    Ok(value)
}
fn remove(c: &Connection, rid: &str, digest: &str) -> R<Value> {
    let preview = removal(c, rid)?;
    if preview["digest"] != digest {
        return Err(say::SOURCE_MAPPING_CHANGED.into());
    }
    crate::automatch::step_aside(c)?;
    Gone::forget(c)?;
    // A group that also holds files kept elsewhere, such as in the managed folder, goes with those.
    sql(c.execute("UPDATE resources SET manual_group=1,revision=revision+1,root_id=(SELECT f.root_id FROM resource_files rf JOIN files f ON f.id=rf.file_id WHERE rf.resource_id=resources.id LIMIT 1) WHERE root_id=?1", [rid]))?;
    sql(c.execute("DELETE FROM plan_origins WHERE json_extract(snapshot,'$.root_id')=?1", [rid]))?;
    sql(c.execute(
        "UPDATE jobs SET state='superseded',message=?2,updated=?3 WHERE state NOT IN ('completed','superseded') AND json_extract(spec,'$.root_id')=?1",
        params![rid, say::JOB_SOURCE_REMOVED.text, now()],
    ))?;
    for statement in [
        "DELETE FROM issues WHERE root_id=?1",
        "DELETE FROM source_watch WHERE root_id=?1",
        "DELETE FROM root_history WHERE root_id=?1",
        "DELETE FROM roots WHERE id=?1",
    ] {
        sql(c.execute(statement, [rid]))?;
    }
    Gone::end(c)?;
    Ok(preview)
}
pub async fn preview_removal(
    State(a): State<App>,
    h: HeaderMap,
    Route(rid): Route<String>,
) -> Result<Json<Value>, ApiError> {
    crate::access::authenticate(&a, &h)?;
    crate::off_thread(move || {
        let mut c = a.db.lock().map_err(|e| ApiError(e.to_string()))?;
        // Rolled back at the end: the count and the removal are the same code.
        let tx = c.transaction()?;
        Ok(Json(removal(&tx, &rid)?))
    })
    .await
}
#[derive(Deserialize)]
pub struct Confirmed {
    digest: String,
}
pub async fn remove_source(
    State(a): State<App>,
    h: HeaderMap,
    Route(rid): Route<String>,
    Json(v): Json<Confirmed>,
) -> Result<Json<Value>, ApiError> {
    crate::access::authenticate(&a, &h)?;
    crate::off_thread(move || {
        // Scans, file plans and removal take turns.
        let _gate = a.mutation_lock.lock().map_err(|e| ApiError(e.to_string()))?;
        let mut c = a.db.lock().map_err(|e| ApiError(e.to_string()))?;
        let tx = c.transaction()?;
        let done = remove(&tx, &rid, &v.digest)?;
        tx.commit()?;
        Ok(Json(done))
    })
    .await
}

/// Why the missing files of a source cannot be cleared now. A share that is not mounted looks like an empty folder,
/// and then nothing in it is really gone.
fn hold(path: &Path, remaining: i64) -> Option<&'static str> {
    if !path.is_dir() {
        return Some("offline");
    }
    let readable = std::fs::read_dir(path).map(|mut entries| entries.next().is_some());
    match readable {
        Err(_) => Some("offline"),
        Ok(false) => Some("empty"),
        Ok(true) if remaining == 0 => Some("all"),
        Ok(true) => None,
    }
}
const PAGE: i64 = 100;
#[derive(Deserialize)]
pub struct MissingQuery {
    root: Option<String>,
    #[serde(default)]
    offset: i64,
}
/// Sources with missing files, and one page of the file groups that miss some.
pub async fn missing(
    State(a): State<App>,
    h: HeaderMap,
    Query(q): Query<MissingQuery>,
) -> Result<Json<Value>, ApiError> {
    let mut value = crate::blocking_read(&a, &h, move |c| {
        let mut s = c.prepare("SELECT r.id,r.label,r.path,sum(f.availability='missing'),sum(f.availability<>'missing') FROM roots r JOIN files f ON f.root_id=r.id WHERE r.role<>'quarantine' GROUP BY r.id HAVING sum(f.availability='missing')>0 ORDER BY r.label,r.id")?;
        let sources = s
            .query_map([], |r| {
                Ok(json!({"id":r.get::<_,String>(0)?,"label":r.get::<_,String>(1)?,"path":r.get::<_,String>(2)?,"missing":r.get::<_,i64>(3)?,"remaining":r.get::<_,i64>(4)?}))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let root = q.root.or_else(|| Some(sources.first()?["id"].as_str()?.to_owned()));
        let mut s = c.prepare("SELECT r.id,r.title,r.relative_path,(SELECT w.title FROM works w WHERE w.id=r.work_id),count(*),(SELECT count(*) FROM resource_files a WHERE a.resource_id=r.id),coalesce(sum(f.size),0) FROM files f JOIN resource_files rf ON rf.file_id=f.id JOIN resources r ON r.id=rf.resource_id WHERE f.root_id=?1 AND f.availability='missing' GROUP BY r.id ORDER BY r.relative_path,r.id LIMIT ?2 OFFSET ?3")?;
        let items = s
            .query_map(params![root, PAGE, q.offset.max(0)], |r| {
                Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"path":r.get::<_,String>(2)?,"work":r.get::<_,Option<String>>(3)?,"missing":r.get::<_,i64>(4)?,"files":r.get::<_,i64>(5)?,"bytes":r.get::<_,i64>(6)?}))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let total: i64 = c.query_row("SELECT count(DISTINCT rf.resource_id) FROM files f JOIN resource_files rf ON rf.file_id=f.id WHERE f.root_id=?1 AND f.availability='missing'", [&root], |r| r.get(0))?;
        Ok(json!({"sources":sources,"root":root,"items":items,"total":total}))
    })
    .await?;
    // An offline NAS share can block for seconds; keep it off the async workers and out of the catalog's way.
    crate::off_thread(move || {
        for source in value["sources"].as_array_mut().into_iter().flatten() {
            let path = source["path"].as_str().unwrap_or_default().to_owned();
            source["hold"] = json!(hold(Path::new(&path), source["remaining"].as_i64().unwrap_or(0)));
        }
        Ok(Json(value))
    })
    .await
}
#[derive(Deserialize)]
pub struct Clear {
    root: String,
    /// The chosen file groups, or none for every missing file of the source.
    resources: Option<Vec<String>>,
    /// How many missing files the person saw for that choice, added up over the file groups.
    files: usize,
}
type MissingFile = (String, String);
fn chosen(c: &Connection, v: &Clear) -> R<Vec<MissingFile>> {
    let picked = v.resources.as_ref().map(|ids| json!(ids).to_string());
    let mut s = sql(c.prepare("SELECT f.id,f.path FROM files f WHERE f.root_id=?1 AND f.availability='missing' AND (?2 IS NULL OR EXISTS(SELECT 1 FROM resource_files rf WHERE rf.file_id=f.id AND rf.resource_id IN (SELECT value FROM json_each(?2)))) ORDER BY f.id"))?;
    let rows = sql(sql(s.query_map(params![v.root, picked], |r| Ok((r.get(0)?, r.get(1)?))))?
        .collect::<rusqlite::Result<Vec<MissingFile>>>())?;
    Ok(rows)
}
fn clear(a: &App, v: &Clear) -> R<Value> {
    let _gate = a.mutation_lock.lock().map_err(|e| e.to_string())?;
    let (path, remaining, files, seen) = {
        let c = a.db.read();
        let (path, role): (String, String) = sql(c
            .query_row("SELECT path,role FROM roots WHERE id=?1", [&v.root], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional())?
        .ok_or(say::NOT_FOUND)?;
        if role == "quarantine" {
            return Err(say::CARE_SOURCE_FIXED.into());
        }
        let remaining: i64 = sql(c.query_row(
            "SELECT count(*) FROM files WHERE root_id=?1 AND availability<>'missing'",
            [&v.root],
            |r| r.get(0),
        ))?;
        let files = chosen(&c, v)?;
        let seen = match &v.resources {
            None => files.len(),
            // A file in two groups is listed with both.
            Some(ids) => sql(c.query_row(
                "SELECT count(*) FROM files f JOIN resource_files rf ON rf.file_id=f.id WHERE f.root_id=?1 AND f.availability='missing' AND rf.resource_id IN (SELECT value FROM json_each(?2))",
                params![v.root, json!(ids).to_string()],
                |r| r.get::<_, i64>(0),
            ))? as usize,
        };
        (path, remaining, files, seen)
    };
    if seen != v.files {
        return Err(say::CARE_MISSING_CHANGED.into());
    }
    let refuse = |held: Option<&str>| match held {
        None => Ok(()),
        Some("all") => Err(say::CARE_ALL_MISSING.to_string()),
        Some(_) => Err(say::CARE_SOURCE_OFFLINE.to_string()),
    };
    refuse(hold(Path::new(&path), remaining))?;
    // The last word belongs to the disk: only a file it does not know is gone. Any other answer keeps the record.
    let gone = files
        .iter()
        .filter(|(_, path)| {
            std::fs::symlink_metadata(path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
        })
        .map(|(id, _)| id.as_str())
        .collect::<Vec<_>>();
    // A share that went away during the check answers "not found" for everything.
    refuse(hold(Path::new(&path), remaining))?;
    let mut c = a.db.lock().map_err(|e| e.to_string())?;
    let tx = sql(c.transaction())?;
    crate::roots::require_files_idle(&tx)?;
    crate::automatch::step_aside(&tx)?;
    Gone::begin(&tx)?;
    let cleared = sql(tx.execute(
        "INSERT INTO gone_files SELECT id FROM files WHERE root_id=?1 AND availability='missing' AND id IN (SELECT value FROM json_each(?2))",
        params![v.root, json!(gone).to_string()],
    ))?;
    Gone::follow(&tx)?;
    Gone::refuse_unfinished_plans(&tx)?;
    let groups = count(&tx, "SELECT count(*) FROM gone_resources")?;
    Gone::forget(&tx)?;
    Gone::end(&tx)?;
    sql(tx.commit())?;
    Ok(json!({"files":cleared,"resources":groups,"kept":files.len()-cleared}))
}
pub async fn clear_missing(
    State(a): State<App>,
    h: HeaderMap,
    Json(v): Json<Clear>,
) -> Result<Json<Value>, ApiError> {
    crate::access::authenticate(&a, &h)?;
    crate::off_thread(move || Ok(Json(clear(&a, &v)?))).await
}

#[derive(Deserialize)]
pub struct SkippedQuery {
    root: Option<String>,
    reason: Option<String>,
    #[serde(default)]
    q: String,
    #[serde(default)]
    offset: i64,
}
/// The dimension of [`crate::job_summary`] that says why a scan left an entry out.
pub const SKIP_REASON: &str = "skip_reason";
/// What the last complete scan of each source, and the partial scans since, left out.
fn skipped_rows(c: &Connection) -> rusqlite::Result<Vec<(String, String, String)>> {
    let mut roots = c.prepare("SELECT id,path FROM roots ORDER BY label,id")?;
    let mut scans = c.prepare("SELECT id FROM jobs WHERE kind='scan' AND json_extract(spec,'$.root_id')=?1 AND rowid>=coalesce((SELECT max(rowid) FROM jobs WHERE kind='scan' AND state='completed' AND json_extract(spec,'$.root_id')=?1 AND json_extract(spec,'$.scope')='' AND coalesce(json_extract(spec,'$.recursive'),1)=1),0) ORDER BY rowid")?;
    let mut entries = c.prepare("SELECT s.subject,coalesce(w.value,'unknown') FROM job_summary_entries s LEFT JOIN job_summary_entries w ON w.job_id=s.job_id AND w.dimension=?2 AND w.subject=s.subject WHERE s.job_id=?1 AND s.dimension='skipped'")?;
    let mut rows = Vec::new();
    for root in roots.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (id, path) = root?;
        // The newest scan has the last word on an entry.
        let mut found = std::collections::BTreeMap::new();
        for job in scans.query_map([&id], |r| r.get::<_, String>(0))? {
            for entry in entries.query_map([job?.as_str(), SKIP_REASON], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })? {
                let (subject, reason) = entry?;
                // Entries from before the source moved name a place that is no longer its own.
                if let Ok(relative) = Path::new(&subject).strip_prefix(&path) {
                    found.insert(relative.to_string_lossy().into_owned(), reason);
                }
            }
        }
        rows.extend(found.into_iter().map(|(relative, reason)| (id.clone(), relative, reason)));
    }
    Ok(rows)
}
pub async fn skipped(
    State(a): State<App>,
    h: HeaderMap,
    Query(q): Query<SkippedQuery>,
) -> Result<Json<Value>, ApiError> {
    crate::blocking_read(&a, &h, move |c| {
        let wanted = q.q.trim().to_lowercase();
        let rows = skipped_rows(c)?
            .into_iter()
            .filter(|(root, path, _)| {
                q.root.as_ref().is_none_or(|r| r == root) && path.to_lowercase().contains(&wanted)
            })
            .collect::<Vec<_>>();
        // Counted before the reason is applied, so each choice says how many it would show.
        let mut reasons = std::collections::BTreeMap::<&str, i64>::new();
        for (_, _, reason) in &rows {
            *reasons.entry(reason).or_default() += 1;
        }
        let matching = rows
            .iter()
            .filter(|(_, _, reason)| q.reason.as_ref().is_none_or(|r| r == reason))
            .collect::<Vec<_>>();
        let items = matching
            .iter()
            .skip(q.offset.max(0) as usize)
            .take(PAGE as usize)
            .map(|(root, path, reason)| json!({"root":root,"path":path,"reason":reason}))
            .collect::<Vec<_>>();
        Ok(Json(json!({"items":items,"total":matching.len(),"reasons":reasons})))
    })
    .await
}
#[cfg(test)]
mod tests;
