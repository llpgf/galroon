//! A live view of one folder, with the catalog's missing entries alongside it.
use crate::{blocking_read, filing, scan, ApiError, App};
use axum::{
    extract::{Query, State},
    http::HeaderMap,
    Json,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, MAIN_SEPARATOR},
};

#[derive(Deserialize, Default)]
pub struct Folder {
    root_id: String,
    #[serde(default)]
    path: String,
    #[serde(default)]
    cursor: usize,
    #[serde(default)]
    problems: bool,
}

#[derive(Serialize)]
struct Entry {
    name: String,
    folder: bool,
    size: Option<u64>,
    status: &'static str,
    works: Vec<String>,
}

fn list(c: &Connection, q: &Folder) -> Result<Vec<Entry>, ApiError> {
    let (base, managed): (String, bool) = c.query_row(
        "SELECT path,role='managed' FROM roots WHERE id=?1 AND role!='quarantine'",
        [&q.root_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let root = scan::canonical(Path::new(&base))?;
    let dir = scan::in_scope(&root, &q.path)?;
    crate::plans::validate_chain(&root.join(&q.path))?;
    if crate::backup::protected_path(&dir) {
        return Err(crate::say::SCAN_BACKUP_FOLDER.to_string().into());
    }
    let relative = dir.strip_prefix(&root).unwrap();
    let mut entries = BTreeMap::new();
    let io = |e: std::io::Error| ApiError(e.to_string());
    for child in fs::read_dir(&dir).map_err(io)? {
        let child = child.map_err(io)?;
        let name = child.file_name().to_string_lossy().into_owned();
        let meta = child.metadata().map_err(io)?;
        let folder = meta.is_dir() && !scan::link(&meta);
        let own = scan::system_entry(&name) || managed && crate::info::own_path(&relative.join(&name));
        entries.insert(
            name.clone(),
            Entry {
                name,
                folder,
                size: meta.is_file().then_some(meta.len()),
                status: if own { "ok" } else { "extra" },
                works: vec![],
            },
        );
    }
    // Seek past each child directory using the (root_id,path) index. Even a whole missing
    // directory needs just its first catalog path. Do not walk its contents on disk.
    let (prefix, end) = scan::below(&dir.to_string_lossy());
    let mut start = prefix.clone();
    let mut next = c.prepare_cached(
        "SELECT path,id,size FROM files WHERE root_id=?1 AND path>=?2 AND path<?3 ORDER BY path LIMIT 1",
    )?;
    let mut binding = c.prepare_cached("SELECT r.id,r.work_id,b.role,r.relative_path FROM resource_files rf JOIN resources r ON r.id=rf.resource_id LEFT JOIN resource_bindings b ON b.resource_id=r.id AND b.work_id=r.work_id WHERE rf.file_id=?1")?;
    let mut exact = c.prepare_cached("SELECT r.id,r.work_id,b.role,r.relative_path FROM resources r LEFT JOIN resource_bindings b ON b.resource_id=r.id AND b.work_id=r.work_id WHERE r.root_id=?1 AND r.relative_path=?2")?;
    let mut owners = c.prepare_cached(
        "SELECT DISTINCT work_id FROM resource_bindings WHERE resource_id=?1 ORDER BY work_id",
    )?;
    let planner = if managed { filing::Planner::new(c, None, Default::default())? } else { None };
    let mut resources = HashMap::new();
    while let Some((path, id, size)) = next
        .query_row(params![q.root_id, start, end], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)? as u64))
        })
        .optional()?
    {
        let tail = &path[prefix.len()..];
        let (name, folder) = match tail.split_once(MAIN_SEPARATOR) {
            Some((name, _)) => (name, true),
            None => (tail, false),
        };
        start = if folder { scan::below(&format!("{prefix}{name}")).1 } else { format!("{path}\0") };
        let entry = entries.entry(name.to_owned()).or_insert_with(|| Entry {
            name: name.to_owned(),
            folder,
            size: (!folder).then_some(size),
            status: "missing",
            works: vec![],
        });
        if entry.folder != folder {
            continue;
        }
        if entry.status != "missing" {
            entry.status = "ok";
        }
        // A folder can contain unrelated works. Only give it a work if the folder itself is a resource.
        let resource = |r: &rusqlite::Row<'_>| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, String>(3)?,
            ))
        };
        let found = if folder {
            exact.query_row(params![q.root_id, relative.join(name).to_string_lossy()], resource)
        } else {
            binding.query_row([id], resource)
        }
        .optional()?;
        let Some((rid, work, role, location)) = found else { continue };
        if !resources.contains_key(&rid) {
            let mut ids = owners
                .query_map([&rid], |row| row.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            if let Some(w) = &work {
                if !ids.contains(w) {
                    ids.insert(0, w.clone());
                }
            }
            let status = match (&planner, work) {
                _ if ids.is_empty() => "unmatched",
                (Some(p), Some(w))
                    if !p.matches_location(c, &w, role.as_deref(), Path::new(&location))? =>
                {
                    "outdated"
                }
                _ => "ok",
            };
            resources.insert(rid.clone(), (ids, status));
        }
        let (ids, status) = &resources[&rid];
        entry.works = ids.clone();
        if entry.status != "missing" {
            entry.status = status;
        }
    }
    let mut rows: Vec<_> = entries.into_values().collect();
    rows.sort_by_key(|e| !e.folder);
    Ok(rows)
}

fn counts(rows: &[Entry]) -> Value {
    let mut counts = json!({"ok":0,"extra":0,"missing":0,"outdated":0,"unmatched":0});
    for item in rows {
        counts[item.status] = json!(counts[item.status].as_u64().unwrap() + 1);
    }
    counts
}
pub async fn read(State(a): State<App>, h: HeaderMap, Query(q): Query<Folder>) -> crate::Result<Value> {
    blocking_read(&a, &h, move |c| {
        let mut rows = list(c, &q)?;
        let summary = counts(&rows);
        if q.problems {
            rows.retain(|e| e.status != "ok");
        }
        let end = q.cursor.saturating_add(200);
        let next = (end < rows.len()).then_some(end);
        let items = rows.into_iter().skip(q.cursor).take(200).collect::<Vec<_>>();
        Ok(Json(json!({"items":items,"next":next,"summary":summary})))
    })
    .await
}
pub async fn summary(State(a): State<App>, h: HeaderMap, Query(q): Query<Folder>) -> crate::Result<Value> {
    blocking_read(&a, &h, move |c| Ok(Json(counts(&list(c, &q)?)))).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::filing::{tests::Shelf, Language};
    #[test]
    fn the_folder_on_disk_and_the_catalog_are_both_visible() {
        let shelf = Shelf::new(&["Game/a.bin", "Game/b.bin", "Other/another.bin", "Gone/file.bin"]);
        shelf.work("v1", "Title", "2020-01-01", "Brand");
        shelf.matched("Game", "v1", "main");
        let root = shelf.t.path().join("Incoming");
        fs::remove_file(root.join("Game/b.bin")).unwrap();
        fs::remove_dir_all(root.join("Gone")).unwrap();
        fs::write(root.join("Game/unscanned.bin"), "abc").unwrap();
        let c = shelf.db.read();
        let rows =
            |path: &str| list(&c, &Folder { root_id: "in".into(), path: path.into(), ..Default::default() });
        let items = rows("").map_err(|e| e.0).unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].works, ["v1"]);
        assert_eq!(items[1].status, "missing");
        assert_eq!(items[2].status, "unmatched");
        let files = rows("Game").map_err(|e| e.0).unwrap();
        assert_eq!(files[0].works, ["v1"]);
        assert_eq!(files[1].status, "missing");
        assert_eq!(files[2].size, Some(3));
        assert_eq!(counts(&files), json!({"ok":1,"extra":1,"missing":1,"unmatched":0,"outdated":0}));
        assert_eq!(rows("Other").map_err(|e| e.0).unwrap()[0].status, "unmatched");
        assert!(rows("..").is_err());
        assert!(rows(root.to_str().unwrap()).is_err());
    }
    #[test]
    #[ignore = "large catalog benchmark"]
    fn one_level_of_a_large_catalog() {
        let shelf = Shelf::new(&[]);
        let dir = shelf.t.path().join("Incoming").canonicalize().unwrap();
        for n in 0..200 {
            fs::create_dir(dir.join(format!("Studio {n}"))).unwrap();
        }
        let c = shelf.db.lock().unwrap();
        c.execute("WITH RECURSIVE seq(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM seq WHERE n<199999)
        INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job)
        SELECT n,'in',?1 || ?2 || 'Studio ' || (n/1000) || ?2 || n || '.bin','Studio ' || (n/1000) || ?2 || n || '.bin',1,'0','bin','a' FROM seq",params![dir.to_string_lossy(), MAIN_SEPARATOR.to_string()]).unwrap();
        let start = std::time::Instant::now();
        let rows = list(&c, &Folder { root_id: "in".into(), ..Default::default() }).map_err(|e| e.0).unwrap();
        let took = start.elapsed();
        assert_eq!(rows.len(), 200);
        assert!(rows.iter().all(|e| e.folder && e.status == "ok"));
        println!("200 directories, 200,000 catalog paths: {took:?}");
        assert!(took.as_millis() < 300);
    }
    #[test]
    fn changing_the_language_flags_a_move_but_does_not_make_it() {
        let shelf = Shelf::new(&["Game.rar"]);
        shelf.language(Language::English);
        shelf.work("v1", "Title", "2020-01-01", "Brand");
        shelf.file("Game.rar", "v1", "main");
        let q = Folder {
            root_id: shelf.library_id(),
            path: "Brand/[2020-01-01] Title/Game files".into(),
            ..Default::default()
        };
        let status = || list(&shelf.db.read(), &q).map_err(|e| e.0).unwrap()[0].status;
        assert_eq!(status(), "ok");
        shelf.language(Language::Japanese);
        assert_eq!(status(), "outdated");
        assert!(shelf.library.join(q.path).join("Game.rar").exists());
    }
}
