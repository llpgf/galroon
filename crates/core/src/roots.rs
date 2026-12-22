//! Catalog-only source relocation. File identities and manual bindings survive a path change.
use crate::{
    db::{id, now, Db},
    plans, scan,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
type R<T> = Result<T, String>;
#[derive(Serialize, Deserialize)]
pub struct Preview {
    pub root_id: String,
    pub old_path: String,
    pub new_path: String,
    pub files: usize,
    pub found: usize,
    pub missing: usize,
    pub changed: usize,
    pub jobs: usize,
    pub plans: usize,
    pub digest: String,
}
fn sql<T>(r: rusqlite::Result<T>) -> R<T> {
    r.map_err(|e| e.to_string())
}
/// Refuse while another task or file operation is active. Artwork downloads run beside everything.
pub fn require_idle(c: &Connection) -> R<()> {
    idle(c, &["artwork"])
}
/// For work on files that are filed already. Matching only looks at files without a work, and after a large scan it
/// can take many minutes, so it does not stand in the way.
pub fn require_files_idle(c: &Connection) -> R<()> {
    idle(c, &["artwork", "match"])
}
fn idle(c: &Connection, beside: &[&str]) -> R<()> {
    let active: i64 = sql(c.query_row(
        "SELECT (SELECT count(*) FROM jobs WHERE kind NOT IN (SELECT value FROM json_each(?1)) AND state IN ('queued','running','pausing','cancelling'))+(SELECT count(*) FROM plans WHERE state='executing')",
        [serde_json::json!(beside).to_string()],
        |r| r.get(0),
    ))?;
    if active > 0 {
        return Err(crate::say::TASKS_RUNNING.into());
    }
    Ok(())
}
fn relative(value: &str) -> R<String> {
    crate::backup::normalize_relative_path(value)
}
/// Joins a stored relative path one component at a time. A catalog moved from Windows or macOS
/// may store "\" or "/"; pushing component by component works on Unix and Windows verbatim roots.
fn under(target: &Path, rel: &str) -> R<PathBuf> {
    let mut out = target.to_path_buf();
    for part in relative(rel)?.split('/') {
        out.push(part);
    }
    Ok(out)
}
/// The stored name (with separators normalized), or its NFC form when only that exists. macOS reports
/// SMB names decomposed (NFD) while the share keeps them composed, and Windows compares names byte for byte.
fn locate(target: &Path, rel: &str) -> R<(PathBuf, String)> {
    use unicode_normalization::UnicodeNormalization;
    let norm = relative(rel)?;
    let raw = under(target, &norm)?;
    if std::fs::symlink_metadata(&raw).is_ok() {
        return Ok((raw, norm));
    }
    let composed: String = norm.nfc().collect();
    if composed != norm {
        let nfc = under(target, &composed)?;
        if std::fs::symlink_metadata(&nfc).is_ok() {
            return Ok((nfc, composed));
        }
    }
    Ok((raw, norm))
}
fn snapshot(c: &Connection, rid: &str, target: &Path) -> R<(Preview, Vec<(String, String, String)>)> {
    require_files_idle(c)?;
    plans::validate_chain(target)?;
    let target = scan::canonical(target)?;
    if !target.is_dir() {
        return Err(crate::say::SOURCE_FOLDER_EXISTING.into());
    }
    let old: String = sql(c.query_row("SELECT path FROM roots WHERE id=?1", [rid], |r| r.get(0)))?;
    if Path::new(&old) == target {
        return Err(crate::say::SOURCE_EXISTS.into());
    }
    // A partial plan has already moved some files while its resource and remaining items still use the old location.
    // Superseding it would lose that record, so the user must finish it first.
    let partial:bool=sql(c.query_row("SELECT EXISTS(SELECT 1 FROM plans p WHERE p.state='partial' AND (EXISTS(SELECT 1 FROM json_each(p.items) i JOIN files f ON f.id=json_extract(i.value,'$.file_id') WHERE f.root_id=?1) OR EXISTS(SELECT 1 FROM plan_locations l LEFT JOIN resources r ON r.id=l.resource_id WHERE l.plan_id=p.id AND (r.root_id=?1 OR l.root_path=?2))))",params![rid,old],|r|r.get(0)))?;
    if partial {
        return Err(crate::say::SOURCE_PLAN_PARTIAL.into());
    }
    let mut roots = sql(c.prepare("SELECT path FROM roots WHERE id!=?1"))?;
    for row in sql(roots.query_map([rid], |r| r.get::<_, String>(0)))? {
        let other = PathBuf::from(sql(row)?);
        let other = other.canonicalize().unwrap_or(other);
        if target.starts_with(&other) || other.starts_with(&target) {
            return Err(crate::say::SOURCE_OVERLAPS.into());
        }
    }
    let mut s = sql(c.prepare("SELECT id,path,relative_path,size FROM files WHERE root_id=?1 ORDER BY id"))?;
    let rows = sql(sql(s.query_map([rid], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?))
    }))?
    .collect::<rusqlite::Result<Vec<_>>>())?;
    let mut mapped = Vec::new();
    let (mut found, mut missing, mut changed) = (0, 0, 0);
    let mut evidence = Vec::new();
    for (fid, old_file, rel, size) in rows {
        let (new, found_rel) = locate(&target, &rel)?;
        plans::validate_chain(&new)?;
        let status = match std::fs::symlink_metadata(&new) {
            Ok(m) if m.is_file() && !scan::link(&m) && m.len() == size as u64 => {
                found += 1;
                "found"
            }
            Ok(_) => {
                changed += 1;
                "changed"
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                missing += 1;
                "missing"
            }
            Err(e) => return Err(e.to_string()),
        };
        evidence.push(serde_json::json!([fid, old_file, rel, size, status, found_rel]));
        mapped.push((fid, new.to_string_lossy().into_owned(), found_rel));
    }
    let mut s = sql(
        c.prepare("SELECT id,state FROM jobs WHERE state NOT IN ('completed','superseded') ORDER BY id")
    )?;
    let jobs = sql(sql(s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))))?
        .collect::<rusqlite::Result<Vec<_>>>())?;
    let mut s = sql(c.prepare(
        "SELECT id,state,digest FROM plans WHERE state NOT IN ('completed','superseded') ORDER BY id",
    ))?;
    let plans =
        sql(sql(s.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
        }))?
        .collect::<rusqlite::Result<Vec<_>>>())?;
    let payload = serde_json::json!([rid, old, target, evidence, jobs, plans]);
    let digest = hex::encode(Sha256::digest(payload.to_string().as_bytes()));
    Ok((
        Preview {
            root_id: rid.into(),
            old_path: old,
            new_path: target.to_string_lossy().into(),
            files: mapped.len(),
            found,
            missing,
            changed,
            jobs: jobs.len(),
            plans: plans.len(),
            digest,
        },
        mapped,
    ))
}
pub fn preview(db: &Db, rid: &str, target: &Path) -> R<Preview> {
    let c = db.lock().map_err(|e| e.to_string())?;
    Ok(snapshot(&c, rid, target)?.0)
}
pub fn remap(db: &Db, rid: &str, target: &Path, digest: &str) -> R<Preview> {
    let mut c = db.lock().map_err(|e| e.to_string())?;
    let tx = sql(c.transaction())?;
    let (preview, mapped) = snapshot(&tx, rid, target)?;
    if preview.digest != digest {
        return Err(crate::say::SOURCE_MAPPING_CHANGED.into());
    }
    for (fid, path, rel) in mapped {
        sql(tx.execute(
            "UPDATE files SET path=?2,relative_path=?3,availability='unverified',hash=NULL WHERE id=?1",
            params![fid, path, rel],
        ))?;
    }
    // Resource names follow the same rule, so a later scan of the new location finds the same resources.
    let resources = {
        let mut s =
            sql(tx.prepare("SELECT id,relative_path FROM resources WHERE root_id=?1 AND manual_group=0"))?;
        let rows = sql(sql(s.query_map([rid], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))))?
            .collect::<rusqlite::Result<Vec<_>>>())?;
        rows
    };
    for (id, rel) in resources {
        if let Ok((_, found)) = locate(Path::new(&preview.new_path), &rel) {
            if found != rel {
                let _ = tx.execute("UPDATE resources SET relative_path=?2 WHERE id=?1", params![id, found]);
            }
        }
    }
    sql(tx.execute("UPDATE roots SET path=?2 WHERE id=?1", params![rid, preview.new_path]))?;
    crate::watching::follow_moves(&tx)?;
    sql(tx.execute(
        "UPDATE settings SET value=?2 WHERE key=?3 AND value=?1",
        params![preview.old_path, preview.new_path, crate::managed_root::KEY],
    ))?;
    // Old manifests are immutable history. Never silently rewrite their approved destinations.
    sql(tx.execute("UPDATE jobs SET state='superseded',message='Source mapping changed. Start a new task; previous staging is retained.',updated=?1 WHERE state NOT IN ('completed','superseded')",[now()]))?;
    // Partial plans have moved files already; they stay partial so they can still be finished.
    sql(tx.execute("UPDATE plans SET state='superseded',approved=NULL WHERE state NOT IN ('completed','superseded','partial')",[]))?;
    let rows = {
        let mut s = sql(tx.prepare("SELECT id,original,current FROM quarantine"))?;
        let rows = sql(sql(s.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
        }))?
        .collect::<rusqlite::Result<Vec<_>>>())?;
        rows
    };
    let rewrite = |p: &str| -> String {
        if let Ok(rel) = Path::new(p).strip_prefix(&preview.old_path) {
            return Path::new(&preview.new_path).join(rel).to_string_lossy().into_owned();
        }
        let old_trim = preview.old_path.trim_end_matches(['/', '\\']);
        if let Some(rest) = p.strip_prefix(old_trim).and_then(|s| s.strip_prefix(['/', '\\'])) {
            if let Ok(joined) = under(Path::new(&preview.new_path), rest) {
                return joined.to_string_lossy().into_owned();
            }
        }
        p.into()
    };
    for (q, original, current) in rows {
        sql(tx.execute(
            "UPDATE quarantine SET original=?2,current=?3 WHERE id=?1",
            params![q, rewrite(&original), rewrite(&current)],
        ))?;
    }
    sql(tx.execute(
        "INSERT INTO root_history(id,root_id,old_path,new_path,created) VALUES(?1,?2,?3,?4,?5)",
        params![id(), rid, preview.old_path, preview.new_path, now()],
    ))?;
    sql(tx.commit())?;
    Ok(preview)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stored_relative_paths_join_by_component() {
        let root = Path::new("root");
        assert_eq!(under(root, "a/b.rar").unwrap(), root.join("a").join("b.rar"));
        assert_eq!(under(root, r"a\b.rar").unwrap(), root.join("a").join("b.rar"));
        assert!(under(root, "../x").is_err());
        assert!(under(root, r"..\x").is_err());
        // A name stored decomposed (NFD) is found under its composed form, and the found form is reported.
        let t = tempfile::tempdir().unwrap();
        let composed = "ガ.rar";
        std::fs::write(t.path().join(composed), b"x").unwrap();
        let decomposed: String = unicode_normalization::UnicodeNormalization::nfd(composed).collect();
        let (path, found) = locate(t.path(), &decomposed).unwrap();
        assert!(path.exists());
        assert!(found == composed || found == decomposed);
        #[cfg(windows)]
        {
            let verbatim = Path::new(r"\\?\UNC\nas\share");
            assert_eq!(
                under(verbatim, "dir/file.rar").unwrap().to_string_lossy(),
                r"\\?\UNC\nas\share\dir\file.rar"
            );
        }
    }
    #[test]
    fn remap_keeps_bindings_requires_review_and_reindex() {
        let t = tempfile::tempdir().unwrap();
        let source = t.path().join("old");
        let target = t.path().join("new");
        std::fs::create_dir(&source).unwrap();
        std::fs::create_dir(&target).unwrap();
        std::fs::write(source.join("story.zip"), b"original").unwrap();
        std::fs::write(target.join("story.zip"), b"original").unwrap();
        let db = crate::db::open(&t.path().join("state/library.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute("INSERT INTO roots(id,path,label) VALUES('r',?1,'Story')", [source.to_string_lossy()])
            .unwrap();
        let j = scan::create(&db, scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] })
            .unwrap();
        scan::run(db.clone(), j);
        let fid: String = db.lock().unwrap().query_row("SELECT id FROM files", [], |r| r.get(0)).unwrap();
        let rid: String = db.lock().unwrap().query_row("SELECT id FROM resources", [], |r| r.get(0)).unwrap();
        db.lock().unwrap().execute_batch("INSERT INTO works(id,title,original_title,notes) VALUES('w','Title','Title','Keep these notes'); UPDATE resources SET work_id='w'; INSERT INTO plans(id,kind,state,items,digest,created,approved) VALUES('p','organize','approved','[]','old',1,1);").unwrap();
        let preview = preview(&db, "r", &target).unwrap();
        assert_eq!(preview.found, 1);
        assert!(remap(&db, "r", &target, "wrong").is_err());
        remap(&db, "r", &target, &preview.digest).unwrap();
        let c = db.lock().unwrap();
        assert_eq!(
            c.query_row("SELECT availability FROM files WHERE id=?1", [&fid], |r| r.get::<_, String>(0))
                .unwrap(),
            "unverified"
        );
        assert_eq!(
            c.query_row("SELECT state FROM plans WHERE id='p'", [], |r| r.get::<_, String>(0)).unwrap(),
            "superseded"
        );
        drop(c);
        let j = scan::create(&db, scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] })
            .unwrap();
        scan::run(db.clone(), j);
        let c = db.lock().unwrap();
        assert_eq!(c.query_row("SELECT count(*) FROM files", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        assert_eq!(
            c.query_row("SELECT work_id FROM resources WHERE id=?1", [rid], |r| r.get::<_, String>(0))
                .unwrap(),
            "w"
        );
        assert_eq!(
            c.query_row("SELECT availability FROM files WHERE id=?1", [fid], |r| r.get::<_, String>(0))
                .unwrap(),
            "present"
        );
        assert_eq!(std::fs::read(source.join("story.zip")).unwrap(), b"original");
        assert_eq!(std::fs::read(target.join("story.zip")).unwrap(), b"original");
    }
    #[test]
    fn partial_plan_for_the_source_blocks_remap_and_other_partial_plans_survive_it() {
        let t = tempfile::tempdir().unwrap();
        let source = t.path().join("old");
        let target = t.path().join("new");
        std::fs::create_dir(&source).unwrap();
        std::fs::create_dir(&target).unwrap();
        std::fs::write(source.join("story.zip"), b"original").unwrap();
        std::fs::write(target.join("story.zip"), b"original").unwrap();
        let db = crate::db::open(&t.path().join("state/library.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute("INSERT INTO roots(id,path,label) VALUES('r',?1,'Story')", [source.to_string_lossy()])
            .unwrap();
        let j = scan::create(&db, scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] })
            .unwrap();
        scan::run(db.clone(), j);
        let fid: String = db.lock().unwrap().query_row("SELECT id FROM files", [], |r| r.get(0)).unwrap();
        db.lock().unwrap().execute("INSERT INTO plans(id,kind,state,items,digest,created) VALUES('mine','organize','partial',?1,'d',1),('other','quarantine','partial','[{\"file_id\":\"elsewhere\"}]','d',1)",[serde_json::json!([{"file_id":fid}]).to_string()]).unwrap();
        assert!(preview(&db, "r", &target).err().unwrap().contains("partly executed"));
        db.lock().unwrap().execute("UPDATE plans SET state='completed' WHERE id='mine'", []).unwrap();
        let p = preview(&db, "r", &target).unwrap();
        remap(&db, "r", &target, &p.digest).unwrap();
        let c = db.lock().unwrap();
        assert_eq!(
            c.query_row("SELECT state FROM plans WHERE id='other'", [], |r| r.get::<_, String>(0)).unwrap(),
            "partial"
        );
    }
    #[test]
    fn remap_normalizes_windows_backslash_relative_paths_across_platforms() {
        let t = tempfile::tempdir().unwrap();
        let target = t.path().join("nas-games");
        std::fs::create_dir_all(target.join("Bundle/Game")).unwrap();
        std::fs::write(target.join("Bundle/Game/story.zip"), b"original").unwrap();
        let db = crate::db::open(&t.path().join("state/library.sqlite")).unwrap();
        {
            let c = db.lock().unwrap();
            c.execute_batch(r#"
    INSERT INTO roots(id,path,label) VALUES('r','D:\Games','Windows source');
    INSERT INTO works(id,title,original_title) VALUES('w','Story','Story');
    INSERT INTO resources(id,root_id,relative_path,title,kind,work_id) VALUES('res','r','Bundle\Game','Game','directory','w');
    INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job) VALUES('f','r','D:\Games\Bundle\Game\story.zip','Bundle\Game\story.zip',8,'1','zip','');
    INSERT INTO resource_files(resource_id,file_id) VALUES('res','f');
    INSERT INTO quarantine(id,plan_id,original,current) VALUES('q','p','D:\Games\Bundle\Game\story.zip','D:\Games\Quarantine\story.zip');
   "#).unwrap();
        }
        assert!(under(&target, r"..\escape").is_err());
        assert!(under(&target, r"C:\abs\file").is_err());
        let p = preview(&db, "r", &target).unwrap();
        assert_eq!(p.found, 1);
        assert_eq!(p.missing, 0);
        remap(&db, "r", &target, &p.digest).unwrap();
        let c = db.lock().unwrap();
        assert_eq!(
            c.query_row("SELECT relative_path FROM files WHERE id='f'", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "Bundle/Game/story.zip"
        );
        assert_eq!(
            c.query_row("SELECT relative_path FROM resources WHERE id='res'", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "Bundle/Game"
        );
        let q_orig: String =
            c.query_row("SELECT original FROM quarantine WHERE id='q'", [], |r| r.get(0)).unwrap();
        assert!(
            q_orig.ends_with(
                &std::path::PathBuf::from("Bundle")
                    .join("Game")
                    .join("story.zip")
                    .to_string_lossy()
                    .into_owned()
            ),
            "{q_orig}"
        );
        drop(c);
        let j = scan::create(&db, scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] })
            .unwrap();
        scan::run(db.clone(), j);
        let c = db.lock().unwrap();
        assert_eq!(c.query_row("SELECT count(*) FROM files", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        assert_eq!(
            c.query_row("SELECT availability FROM files WHERE id='f'", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "present"
        );
        assert_eq!(
            c.query_row("SELECT work_id FROM resources WHERE id='res'", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "w"
        );
    }
}
