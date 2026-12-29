//! The monthly batch: matched resources that are not in the managed folder yet, with where each would go.
//! Read only. Moving still goes through one reviewed organize plan per resource, so each move can be undone.
use crate::filing::{Language, Parts, Planner};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::path::Path;
type R<T> = Result<T, String>;

/// `language` names the folders until one is chosen for the collection.
pub fn candidates(c: &Connection, limit: usize, language: Language) -> R<Value> {
    let managed = crate::filing::managed_folder(c)?;
    let mut planner = Planner::new(c, managed.as_deref().map(std::path::Path::new), language)?;
    let (items, more) = page(c, managed.as_deref().unwrap_or(""), limit, &mut planner)?;
    let (unmatched, more_unmatched) = match &mut planner {
        Some(planner) => unmatched(c, limit, planner)?,
        None => (vec![], false),
    };
    let chosen = crate::filing::stored(c)?.map(|l| l.language);
    Ok(json!({
        "managed_root":managed,"items":items,"more":more,"unmatched":unmatched,"more_unmatched":more_unmatched,
        "unfinished":unfinished(c).map_err(|e| e.to_string())?,
        "layout":planner.map(|p| json!({"version":p.layout.version,"language":p.layout.language,"chosen":chosen.is_some()})),
    }))
}
/// Moves that were cut short with some files already in the new place. Each has to be finished before its
/// resource can be filed again.
fn unfinished(c: &Connection) -> rusqlite::Result<Vec<Value>> {
    c.prepare_cached("SELECT p.id,r.title,p.kind FROM plans p JOIN plan_locations l ON l.plan_id=p.id JOIN resources r ON r.id=l.resource_id WHERE p.state='partial' ORDER BY p.created,p.id LIMIT 100")?
        .query_map([], |r| {
            Ok(json!({"plan_id":r.get::<_, String>(0)?,"title":r.get::<_, String>(1)?,"kind":r.get::<_, String>(2)?}))
        })?
        .collect()
}
/// The page usually ends long before the last resource, so everything is ordered first and only the
/// resources that are reached have their details and files read.
fn page(c: &Connection, managed: &str, limit: usize, planner: &mut Option<Planner>) -> R<(Vec<Value>, bool)> {
    let mut items = Vec::new();
    let mut more = false;
    for (id, files, bytes) in waiting(c, managed, limit, &mut more).map_err(|e| e.to_string())? {
        items.push(item(c, &id, files, bytes, planner)?);
    }
    Ok((items, more))
}
/// Files of no work that are still in a source. They stay there unless a person files them all the same.
fn unmatched(c: &Connection, limit: usize, planner: &mut Planner) -> R<(Vec<Value>, bool)> {
    let found: Vec<(String, i64, String, String, String)> = c
        .prepare_cached("SELECT r.id,r.revision,r.title,r.relative_path,t.label FROM resources r JOIN roots t ON t.id=r.root_id WHERE r.work_id IS NULL AND t.role NOT IN ('managed','quarantine') AND NOT EXISTS(SELECT 1 FROM resource_bindings b WHERE b.resource_id=r.id) AND NOT EXISTS(SELECT 1 FROM plan_locations l JOIN plans p ON p.id=l.plan_id WHERE l.resource_id=r.id AND p.state IN ('executing','partial')) ORDER BY r.title,r.id")
        .and_then(|mut s| {
            s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?.collect()
        })
        .map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    for (id, revision, title, path, label) in found {
        let Some((files, bytes)) = movable_files(c, &id, &[]).map_err(|e| e.to_string())? else { continue };
        if items.len() == limit {
            return Ok((items, true));
        }
        let members = members(c, &id)?;
        let parts = crate::filing::parts_in_catalog(&path, &title, &members);
        let place = planner.unmatched(&parts, None);
        let mut item = json!({"resource_id":id,"revision":revision,"title":title,"path":path,"root_label":label,"files":files,"bytes":bytes});
        set_target(&mut item, &place, &parts, &members);
        items.push(item);
    }
    Ok((items, false))
}
fn members(c: &Connection, id: &str) -> R<Vec<String>> {
    c.prepare_cached("SELECT f.relative_path FROM resource_files rf JOIN files f ON f.id=rf.file_id WHERE rf.resource_id=?1 ORDER BY f.path")
        .and_then(|mut s| s.query_map([id], |r| r.get(0))?.collect())
        .map_err(|e| e.to_string())
}
fn set_target(item: &mut Value, place: &crate::filing::Place, parts: &Parts, members: &[String]) {
    let target: Vec<String> =
        place.relative().components().map(|p| p.as_os_str().to_string_lossy().into_owned()).collect();
    let target = target.join("/");
    // Windows and some programs stop at 260 characters for a whole path, counted in UTF-16.
    let units = |s: &str| s.encode_utf16().count();
    let from = units(item["path"].as_str().unwrap_or_default());
    let inside = members.iter().map(|f| units(f).saturating_sub(from)).max().unwrap_or(0);
    item["length"] = json!(units(&target) + if matches!(parts, Parts::Folder(_)) { inside } else { 0 });
    item["target"] = json!(target);
}
/// Resources with the number and size of their files, in the order they are shown.
type Waiting = Vec<(String, i64, i64)>;
fn waiting(c: &Connection, managed: &str, limit: usize, more: &mut bool) -> rusqlite::Result<Waiting> {
    let managed_roots = c
        .prepare_cached("SELECT id FROM roots WHERE path=?1 OR role='managed'")?
        .query_map([managed], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    // A file that was filed without a work moves on once it has one.
    let moves_on = crate::filing::stored(c).ok().flatten().is_some();
    let mut ordered = c.prepare_cached("SELECT r.id,r.relative_path FROM resources r JOIN works w ON w.id=r.work_id
  WHERE w.merged_into IS NULL
   AND NOT EXISTS(SELECT 1 FROM plan_locations l JOIN plans p ON p.id=l.plan_id WHERE l.resource_id=r.id AND p.state IN ('executing','partial'))
  ORDER BY w.title,w.id,r.title,r.id")?;
    let mut items = Vec::new();
    let mut ids = ordered.query([])?;
    while let Some(row) = ids.next()? {
        let id = row.get_ref(0)?.as_str()?;
        let top = Path::new(row.get_ref(1)?.as_str()?).components().next();
        let waits =
            moves_on && top.and_then(|p| p.as_os_str().to_str()).is_some_and(crate::filing::is_unmatched);
        let filed = if waits { &[][..] } else { &managed_roots[..] };
        let Some((files, bytes)) = movable_files(c, id, filed)? else { continue };
        if items.len() == limit {
            *more = true;
            break;
        }
        items.push((id.to_owned(), files, bytes));
    }
    Ok(items)
}
/// The number and total size of a resource's files, or None when nothing can be moved: it has no files, some
/// are not available, or some are in the managed folder already.
fn movable_files(c: &Connection, id: &str, managed: &[String]) -> rusqlite::Result<Option<(i64, i64)>> {
    let mut statement = c.prepare_cached("SELECT f.size,f.availability,f.root_id FROM resource_files rf JOIN files f ON f.id=rf.file_id WHERE rf.resource_id=?1")?;
    let mut rows = statement.query([id])?;
    let (mut files, mut bytes) = (0, 0);
    while let Some(row) = rows.next()? {
        let root = row.get_ref(2)?.as_str()?;
        if row.get_ref(1)?.as_str()? != "present" || managed.iter().any(|m| m == root) {
            return Ok(None);
        }
        files += 1;
        bytes = i64::saturating_add(bytes, row.get(0)?);
    }
    Ok((files > 0).then_some((files, bytes)))
}
fn item(c: &Connection, id: &str, files: i64, bytes: i64, planner: &mut Option<Planner>) -> R<Value> {
    let mut found = describe(c, id, files, bytes).map_err(|e| e.to_string())?;
    if let Some(planner) = planner {
        let members = members(c, id)?;
        let text = |key: &str| found[key].as_str().unwrap_or_default();
        let parts = crate::filing::parts_in_catalog(text("path"), text("title"), &members);
        let place = planner.place(c, text("work_id"), found["role"].as_str(), &parts, None)?;
        set_target(&mut found, &place, &parts, &members);
    }
    Ok(found)
}
/// What the list shows of a resource, with its place under the old names.
fn describe(c: &Connection, id: &str, files: i64, bytes: i64) -> rusqlite::Result<Value> {
    c.prepare_cached("SELECT r.title,r.relative_path,rt.label,w.id,w.title,w.original_title,w.vndb_id,r.release_label,b.release_id,b.role,r.revision
  FROM resources r JOIN roots rt ON rt.id=r.root_id JOIN works w ON w.id=r.work_id
  LEFT JOIN resource_bindings b ON b.resource_id=r.id AND b.work_id=r.work_id WHERE r.id=?1")?.query_row([id], |r| {
        let title: String = r.get(0)?;
        let work: String = r.get(3)?;
        let external: Option<String> = r.get(6)?;
        let edition: Option<String> = r.get(8)?;
        let role: Option<String> = r.get(9)?;
        let (folder, sub) = crate::plans::layout(
            r.get_ref(5)?.as_str()?,
            external.as_deref(),
            &work,
            r.get_ref(7)?.as_str()?,
            edition.as_deref(),
            role.as_deref(),
            id,
            &title,
        );
        Ok(json!({"resource_id":id,"revision":r.get::<_, i64>(10)?,"title":title,"path":r.get::<_, String>(1)?,"root_label":r.get::<_, String>(2)?,"work_id":work,"work_title":r.get::<_, String>(4)?,"role":role.unwrap_or_else(||"unknown".into()),"files":files,"bytes":bytes,"target":format!("{folder}/{sub}")}))
    })
}
#[derive(serde::Deserialize)]
pub struct Query {
    language: Option<String>,
}
pub async fn read(
    axum::extract::State(a): axum::extract::State<crate::App>,
    h: axum::http::HeaderMap,
    axum::extract::Query(q): axum::extract::Query<Query>,
) -> crate::Result<Value> {
    crate::access::authenticate(&a, &h)?;
    let language = q.language.as_deref().map(Language::parse).transpose()?.unwrap_or_default();
    let db = a.db.clone();
    let value = tokio::task::spawn_blocking(move || {
        let c = db.read();
        candidates(&c, 500, language)
    })
    .await
    .map_err(|e| crate::ApiError(e.to_string()))??;
    Ok(axum::Json(value))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lists_matched_resources_outside_the_managed_folder_with_their_type_folder() {
        let t = tempfile::tempdir().unwrap();
        let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
        let c = db.lock().unwrap();
        c.execute_batch("INSERT INTO roots(id,path,label,role) VALUES('s','/nas/new','NAS','source'),('m','/nas/library','Library','managed');
   INSERT INTO settings(key,value) VALUES('organization.managed_root','/nas/library');
   INSERT INTO works(id,title,original_title,vndb_id) VALUES('w','Game','ゲーム','v17'),('x','Merged','Merged',NULL);UPDATE works SET merged_into='w' WHERE id='x';
   INSERT INTO resources(id,root_id,relative_path,title,kind,work_id) VALUES('game0000a','s','Game','Game','folder','w'),('ost00000b','s','Game OST','Game OST','folder','w'),('done0000c','m','ゲーム [v17]/x','Done','folder','w'),('miss0000d','s','Gone','Gone','folder','w'),('free0000e','s','Loose','Loose','folder',NULL);
   INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job,availability) VALUES('f1','s','/nas/new/Game/g.exe','Game/g.exe',100,'0','exe','j','present'),('f2','s','/nas/new/Game OST/1.flac','Game OST/1.flac',5,'0','flac','j','present'),('f3','m','/nas/library/x/a','x/a',1,'0','bin','j','present'),('f4','s','/nas/new/Gone/a','Gone/a',1,'0','bin','j','missing'),('f5','s','/nas/new/Loose/a','Loose/a',1,'0','bin','j','present');
   INSERT INTO resource_files VALUES('game0000a','f1'),('ost00000b','f2'),('done0000c','f3'),('miss0000d','f4'),('free0000e','f5');
   INSERT INTO resource_bindings(resource_id,work_id,role) VALUES('game0000a','w','unknown'),('ost00000b','w','soundtrack'),('done0000c','w','main'),('miss0000d','w','main');").unwrap();
        let found = candidates(&c, 10, Language::TraditionalChinese).unwrap();
        let items = found["items"].as_array().unwrap();
        assert_eq!(found["managed_root"], "/nas/library");
        assert_eq!(
            items.iter().map(|i| i["resource_id"].as_str().unwrap()).collect::<Vec<_>>(),
            ["game0000a", "ost00000b"]
        );
        // A library that was filed before keeps the old names until someone asks for the new ones.
        assert_eq!(found["layout"], Value::Null);
        assert_eq!(items[0]["target"], "ゲーム [v17]/Unclassified edition [game0000]");
        assert_eq!(items[1]["target"], "ゲーム [v17]/Soundtrack/Game OST [ost00000]");
        assert_eq!(items[1]["bytes"], 5);
        assert_eq!(items[1]["revision"], 1);
        let one = candidates(&c, 1, Language::English).unwrap();
        assert_eq!(one["items"].as_array().unwrap().len(), 1);
        assert_eq!(one["more"], true);
        c.execute("DELETE FROM settings", []).unwrap();
        let found = candidates(&c, 10, Language::TraditionalChinese).unwrap();
        assert_eq!(found["layout"], json!({"version":2,"language":"zh-TW","chosen":false}));
        assert_eq!(found["items"][0]["target"], "_未知品牌/[日期不明] ゲーム/遊戲本體/Game");
        assert_eq!(found["items"][1]["target"], "_未知品牌/[日期不明] ゲーム/原聲帶/Game OST");
    }
}
