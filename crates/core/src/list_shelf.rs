//! How lists are arranged: folders, a picture of their own and the day they were last changed. None of it is part of
//! a list itself, so it lives beside both kinds of lists and leaves their revisions alone.
use crate::ApiError;
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
type R<T> = Result<T, ApiError>;

pub fn migrate(c: &Connection) -> rusqlite::Result<()> {
    // Schema 59. A list from before has no row here, so nobody claims to know when it was changed.
    c.execute_batch("CREATE TABLE IF NOT EXISTS list_folders(id TEXT PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS list_details(list_id TEXT NOT NULL,smart INTEGER NOT NULL,folder_id TEXT REFERENCES list_folders(id),cover TEXT,modified INTEGER,PRIMARY KEY(list_id,smart));")
}
/// The person changed what is on a list or what it says. Pinning, deleting and merging works do not count.
pub(crate) fn touch(c: &Connection, id: &str, smart: bool) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO list_details(list_id,smart,modified) VALUES(?1,?2,?3) ON CONFLICT(list_id,smart) DO UPDATE SET modified=excluded.modified",
        params![id, smart, crate::db::now()],
    )?;
    Ok(())
}
/// A copy of a hand-made list stands where the original does and looks like it.
pub(crate) fn copy(c: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO list_details(list_id,smart,folder_id,cover) SELECT ?2,0,folder_id,cover FROM list_details WHERE list_id=?1 AND smart=0",
        [from, to],
    )?;
    Ok(())
}
/// A picture taken from a work follows it into the one it was merged with.
pub(crate) fn merge_work(c: &Connection, source: &str, target: &str) -> rusqlite::Result<()> {
    c.execute(
        "UPDATE list_details SET cover=?2 WHERE cover=?1",
        [format!("local:{source}"), format!("local:{target}")],
    )?;
    Ok(())
}

/// Every list with what the sidebar and the overview show of it, in one answer.
pub fn read(c: &Connection, include_deleted: bool) -> R<Value> {
    let mut lists = {
        let mut q = c.prepare("SELECT l.id,0,l.name,l.description,l.pinned,l.deleted,l.revision,(SELECT count(*) FROM list_entries WHERE list_id=l.id),NULL,d.folder_id,d.cover,d.modified FROM curated_lists l LEFT JOIN list_details d ON d.list_id=l.id AND d.smart=0 WHERE l.deleted=0 OR ?1
            UNION ALL SELECT l.id,1,l.name,l.description,l.pinned,l.deleted,l.revision,s.total,s.id,d.folder_id,d.cover,d.modified FROM smart_lists l LEFT JOIN smart_snapshots s ON s.rowid=(SELECT max(rowid) FROM smart_snapshots WHERE list_id=l.id) LEFT JOIN list_details d ON d.list_id=l.id AND d.smart=1 WHERE l.deleted=0 OR ?1 ORDER BY 2,1")?;
        let rows = q
            .query_map([include_deleted], |r| {
                Ok((
                    json!({"id":r.get::<_,String>(0)?,"smart":r.get::<_,bool>(1)?,"name":r.get::<_,String>(2)?,"description":r.get::<_,String>(3)?,"pinned":r.get::<_,bool>(4)?,"deleted":r.get::<_,bool>(5)?,"revision":r.get::<_,i64>(6)?,"count":r.get::<_,Option<i64>>(7)?,"folder_id":r.get::<_,Option<String>>(9)?,"cover":r.get::<_,Option<String>>(10)?,"modified":r.get::<_,Option<i64>>(11)?}),
                    r.get::<_, Option<String>>(8)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };
    let mut made =
        c.prepare("SELECT work_key FROM list_entries WHERE list_id=?1 ORDER BY position,id LIMIT 4")?;
    let mut found = c.prepare(
        "SELECT work_key FROM smart_snapshot_entries WHERE snapshot_id=?1 ORDER BY position LIMIT 4",
    )?;
    for (list, snapshot) in &mut lists {
        let (q, key) = match (list["smart"] == true, snapshot.as_deref()) {
            (true, None) => {
                list["cover_keys"] = json!([]);
                continue;
            }
            (true, Some(snapshot)) => (&mut found, snapshot.to_owned()),
            (false, _) => (&mut made, list["id"].as_str().unwrap_or_default().to_owned()),
        };
        let keys = q.query_map([key], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        list["cover_keys"] = json!(keys);
    }
    let mut q = c.prepare("SELECT id,name FROM list_folders ORDER BY id")?;
    let folders = q
        .query_map([], |r| Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?})))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"lists":lists.into_iter().map(|(list, _)| list).collect::<Vec<_>>(),"folders":folders}))
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum FolderEdit {
    Save { name: String },
    Delete,
}
/// Making, renaming and deleting a folder can be repeated without harm, so they need neither revision nor receipt.
pub fn change_folder(c: &Connection, id: &str, edit: &FolderEdit) -> R<Value> {
    if id.is_empty() || id.len() > 128 {
        return Err(ApiError("Folder ID required".into()));
    }
    match edit {
        FolderEdit::Save { name } => {
            c.execute(
                "INSERT INTO list_folders(id,name) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET name=excluded.name",
                params![id, crate::lists::name(name)?],
            )?;
        }
        // The lists in it stay and stand outside again.
        FolderEdit::Delete => {
            c.execute("UPDATE list_details SET folder_id=NULL WHERE folder_id=?1", [id])?;
            c.execute("DELETE FROM list_folders WHERE id=?1", [id])?;
        }
    }
    Ok(json!({"id":id}))
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Placement {
    /// Into a folder, or out of any.
    File { smart: bool, folder_id: Option<String> },
    /// A work (`local:` or `vndb:` key) or an uploaded picture; without one the first works stand for the list.
    Cover { smart: bool, cover: Option<String> },
}
pub fn place(c: &Connection, id: &str, edit: &Placement) -> R<Value> {
    let (smart, column, value) = match edit {
        Placement::File { smart, folder_id } => (*smart, "folder_id", folder_id),
        Placement::Cover { smart, cover } => (*smart, "cover", cover),
    };
    let table = if smart { "smart_lists" } else { "curated_lists" };
    let deleted: Option<bool> =
        c.query_row(&format!("SELECT deleted FROM {table} WHERE id=?1"), [id], |r| r.get(0)).optional()?;
    match deleted {
        None => return Err(ApiError(crate::say::LIST_NOT_FOUND.into())),
        Some(true) => return Err(ApiError(crate::say::LIST_DELETED.into())),
        Some(false) => {}
    }
    match edit {
        Placement::File { folder_id: Some(folder), .. } => {
            if !c.query_row("SELECT EXISTS(SELECT 1 FROM list_folders WHERE id=?1)", [folder], |r| {
                r.get::<_, bool>(0)
            })? {
                return Err(ApiError(crate::say::LIST_FOLDER_NOT_FOUND.into()));
            }
        }
        Placement::Cover { cover: Some(cover), .. } => picture(c, cover)?,
        _ => {}
    }
    c.execute(
        &format!("INSERT INTO list_details(list_id,smart,{column}) VALUES(?1,?2,?3) ON CONFLICT(list_id,smart) DO UPDATE SET {column}=excluded.{column}"),
        params![id, smart, value],
    )?;
    Ok(json!({"id":id}))
}
fn picture(c: &Connection, cover: &str) -> R<()> {
    let valid = if cover.starts_with("local://") {
        crate::artwork::allowed(cover)
    } else if let Some(work) = cover.strip_prefix("local:") {
        c.query_row("SELECT EXISTS(SELECT 1 FROM works WHERE id=?1 AND merged_into IS NULL)", [work], |r| {
            r.get(0)
        })?
    } else {
        cover.strip_prefix("vndb:").is_some_and(|id| crate::exploration::valid_id(id, 'v'))
    };
    valid.then_some(()).ok_or_else(|| ApiError(crate::say::LIST_COVER_INVALID.into()))
}

#[derive(Deserialize, Default)]
pub struct Shelf {
    #[serde(default)]
    pub include_deleted: bool,
}
pub async fn index(
    State(a): State<crate::App>,
    h: HeaderMap,
    Query(q): Query<Shelf>,
) -> crate::Result<Value> {
    let who = crate::access::authenticate(&a, &h)?;
    if q.include_deleted && who.role == "web" {
        return Err(ApiError(crate::say::DESKTOP_ONLY.into()));
    }
    crate::read_blocking(&a, move |c| Ok(Json(read(c, q.include_deleted)?))).await
}
fn write(a: &crate::App, h: &HeaderMap, work: impl FnOnce(&Connection) -> R<Value>) -> crate::Result<Value> {
    crate::auth(a, h)?;
    let mut c = a.db.lock().map_err(|e| ApiError(e.to_string()))?;
    let tx = c.transaction()?;
    let result = work(&tx)?;
    tx.commit()?;
    Ok(Json(result))
}
pub async fn edit(
    State(a): State<crate::App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<Placement>,
) -> crate::Result<Value> {
    write(&a, &h, |c| place(c, &id, &input))
}
pub async fn folder(
    State(a): State<crate::App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<FolderEdit>,
) -> crate::Result<Value> {
    write(&a, &h, |c| change_folder(c, &id, &input))
}
pub async fn upload(
    State(a): State<crate::App>,
    h: HeaderMap,
    Json(v): Json<crate::artwork::UploadCover>,
) -> crate::Result<Value> {
    crate::auth(&a, &h)?;
    crate::artwork::keep_upload(&a, v).await
}

#[cfg(test)]
#[path = "list_shelf_tests.rs"]
mod tests;
