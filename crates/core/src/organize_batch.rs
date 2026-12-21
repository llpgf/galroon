//! The monthly batch: matched resources that are not in the managed folder yet, with where each would go.
//! Read only. Moving still goes through one reviewed organize plan per resource, so each move can be undone.
use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Value};
type R<T> = Result<T, String>;

pub fn candidates(c: &Connection, limit: usize) -> R<Value> {
    let managed: Option<String> = c
        .query_row("SELECT value FROM settings WHERE key=?1", [crate::managed_root::KEY], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    let mut s=c.prepare("SELECT r.id,r.title,r.relative_path,rt.label,w.id,w.title,w.original_title,w.vndb_id,r.release_label,b.release_id,b.role,
   count(f.id),coalesce(sum(f.size),0),coalesce(sum(f.availability<>'present'),0),coalesce(sum(rt2.path=?1 OR rt2.role='managed'),0)
  FROM resources r JOIN roots rt ON rt.id=r.root_id JOIN works w ON w.id=r.work_id
  LEFT JOIN resource_bindings b ON b.resource_id=r.id AND b.work_id=r.work_id
  JOIN resource_files rf ON rf.resource_id=r.id JOIN files f ON f.id=rf.file_id JOIN roots rt2 ON rt2.id=f.root_id
  WHERE w.merged_into IS NULL
   AND NOT EXISTS(SELECT 1 FROM plan_locations l JOIN plans p ON p.id=l.plan_id WHERE l.resource_id=r.id AND p.state IN ('approved','executing','partial'))
  GROUP BY r.id ORDER BY w.title,w.id,r.title,r.id").map_err(|e|e.to_string())?;
    let rows = s
        .query_map([managed.as_deref().unwrap_or("")], |r| {
            Ok((
                (
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ),
                (
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, Option<String>>(7)?,
                ),
                (r.get::<_, String>(8)?, r.get::<_, Option<String>>(9)?, r.get::<_, Option<String>>(10)?),
                (r.get::<_, i64>(11)?, r.get::<_, i64>(12)?, r.get::<_, i64>(13)?, r.get::<_, i64>(14)?),
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    let mut more = false;
    for row in rows {
        let (
            (rid, title, path, root_label),
            (wid, work_title, original, external),
            (release, edition, role),
            (files, bytes, unavailable, inside),
        ) = row.map_err(|e| e.to_string())?;
        if files == 0 || unavailable > 0 || inside > 0 {
            continue;
        }
        if items.len() == limit {
            more = true;
            break;
        }
        let (folder, sub) = crate::plans::layout(
            &original,
            external.as_deref(),
            &wid,
            &release,
            edition.as_deref(),
            role.as_deref(),
            &rid,
            &title,
        );
        items.push(json!({"resource_id":rid,"title":title,"path":path,"root_label":root_label,"work_id":wid,"work_title":work_title,"role":role.unwrap_or_else(||"unknown".into()),"files":files,"bytes":bytes,"target":format!("{folder}/{sub}")}));
    }
    Ok(json!({"managed_root":managed,"items":items,"more":more}))
}
pub async fn read(
    axum::extract::State(a): axum::extract::State<crate::App>,
    h: axum::http::HeaderMap,
) -> crate::Result<Value> {
    crate::access::authenticate(&a, &h)?;
    let db = a.db.clone();
    let value = tokio::task::spawn_blocking(move || {
        let c = db.lock().map_err(|e| e.to_string())?;
        candidates(&c, 500)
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
        let found = candidates(&c, 10).unwrap();
        let items = found["items"].as_array().unwrap();
        assert_eq!(found["managed_root"], "/nas/library");
        assert_eq!(
            items.iter().map(|i| i["resource_id"].as_str().unwrap()).collect::<Vec<_>>(),
            ["game0000a", "ost00000b"]
        );
        assert_eq!(items[0]["target"], "ゲーム [v17]/Unclassified edition [game0000]");
        assert_eq!(items[1]["target"], "ゲーム [v17]/Soundtrack/Game OST [ost00000]");
        assert_eq!(items[1]["bytes"], 5);
        let one = candidates(&c, 1).unwrap();
        assert_eq!(one["items"].as_array().unwrap().len(), 1);
        assert_eq!(one["more"], true);
    }
}
