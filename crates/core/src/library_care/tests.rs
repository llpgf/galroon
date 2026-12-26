use super::*;
use crate::{db::Db, scan, LockExt};
use std::path::PathBuf;

/// Two scanned sources: `a` (Alpha with two files, Beta) and `b` (Gamma). Alpha and Gamma are one work.
/// Stored paths have the separator of the system, so queries name a file as `LIKE 'Beta_1.bin'`.
fn fixture() -> (tempfile::TempDir, App, PathBuf) {
    let t = tempfile::tempdir().unwrap();
    let base = t.path().canonicalize().unwrap();
    let app = crate::initialize(base.join("state")).unwrap();
    for (root, files) in [("a", vec!["Alpha/1.bin", "Alpha/2.bin", "Beta/1.bin"]), ("b", vec!["Gamma/1.bin"])]
    {
        for file in files {
            let path = base.join(root).join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, file).unwrap();
        }
        let path = base.join(root);
        app.db
            .lock_or_recover()
            .execute(
                "INSERT INTO roots(id,path,label) VALUES(?1,?2,?1)",
                params![root, path.to_str().unwrap()],
            )
            .unwrap();
        crate::watching::ensure(&app.db.lock_or_recover()).unwrap();
        rescan(&app.db, root);
    }
    app.db
        .lock_or_recover()
        .execute_batch(
            "INSERT INTO works(id,title,original_title,notes,status,personal_rating) VALUES('w','Alpha','Alpha','Keep these notes','completed',90),('x','Beta','Beta','Also mine','playing',NULL);
             UPDATE resources SET work_id='w' WHERE relative_path IN ('Alpha','Gamma'); UPDATE resources SET work_id='x' WHERE relative_path='Beta';
             INSERT INTO resource_bindings(resource_id,work_id,role) SELECT id,work_id,'main' FROM resources;
             INSERT INTO custom_tags(id,name,name_key) VALUES('t','Mine','mine'); INSERT INTO custom_tag_works(tag_id,work_id) VALUES('t','x');",
        )
        .unwrap();
    (t, app, base)
}
fn rescan(db: &Db, root: &str) {
    let job =
        scan::create(db, scan::ScanSpec { root_id: root.into(), scope: "".into(), exclude: vec![] }).unwrap();
    scan::run(db.clone(), job);
}
fn number(app: &App, query: &str) -> i64 {
    app.db.lock_or_recover().query_row(query, [], |r| r.get(0)).unwrap()
}
fn text(app: &App, query: &str) -> String {
    app.db.lock_or_recover().query_row(query, [], |r| r.get(0)).unwrap()
}
fn preview(app: &App, root: &str) -> R<Value> {
    let mut c = app.db.lock_or_recover();
    let tx = c.transaction().unwrap();
    removal(&tx, root)
}
fn take_out(app: &App, root: &str, digest: &str) -> R<Value> {
    let mut c = app.db.lock_or_recover();
    let tx = c.transaction().unwrap();
    let done = remove(&tx, root, digest)?;
    tx.commit().unwrap();
    Ok(done)
}
fn disk(base: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut found = Vec::new();
    let mut folders = vec![base.join("a"), base.join("b")];
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                folders.push(path);
            } else {
                found.push((path.clone(), std::fs::read(path).unwrap()));
            }
        }
    }
    found.sort();
    found
}
fn sound(app: &App) {
    assert_eq!(number(app, "SELECT count(*) FROM pragma_foreign_key_check"), 0);
}

#[test]
fn removing_a_source_keeps_works_other_sources_and_the_disk() {
    let (_t, app, base) = fixture();
    let files = disk(&base);
    let shown = preview(&app, "a").unwrap();
    assert_eq!(
        [&shown["files"], &shown["resources"], &shown["matched"], &shown["works"], &shown["emptied"]],
        [3, 2, 2, 2, 1]
    );
    // Looking changed nothing, and an answer to something else is refused.
    assert_eq!(number(&app, "SELECT count(*) FROM files"), 4);
    assert!(take_out(&app, "a", "other").is_err());
    app.db.lock_or_recover().execute("UPDATE resources SET revision=revision+1", []).unwrap();
    assert!(take_out(&app, "a", shown["digest"].as_str().unwrap()).is_err());
    let seq = crate::catalog_changes::seq(&app.db.lock_or_recover()).unwrap();
    take_out(&app, "a", preview(&app, "a").unwrap()["digest"].as_str().unwrap()).unwrap();
    assert!(crate::catalog_changes::seq(&app.db.lock_or_recover()).unwrap() > seq);
    assert_eq!(number(&app, "SELECT count(*) FROM roots"), 1);
    assert_eq!(number(&app, "SELECT count(*) FROM files"), 1);
    assert_eq!(number(&app, "SELECT count(*) FROM resources"), 1);
    assert_eq!(number(&app, "SELECT count(*) FROM source_watch"), 1);
    assert_eq!(number(&app, "SELECT count(*) FROM works"), 2);
    assert_eq!(
        text(&app, "SELECT notes||status||personal_rating FROM works WHERE id='w'"),
        "Keep these notescompleted90"
    );
    assert_eq!(number(&app, "SELECT count(*) FROM custom_tag_works"), 1);
    sound(&app);
    assert_eq!(disk(&base), files);
    // The same folder can come back, and its files are found again as new ones.
    app.db
        .lock_or_recover()
        .execute(
            "INSERT INTO roots(id,path,label) VALUES('again',?1,'Again')",
            [base.join("a").to_str().unwrap()],
        )
        .unwrap();
    rescan(&app.db, "again");
    assert_eq!(number(&app, "SELECT count(*) FROM files"), 4);
}
#[test]
fn removal_waits_for_tasks_plans_and_quarantine_and_leaves_galroons_own_folders() {
    let (_t, app, base) = fixture();
    let refused = |change: &str, back: &str, message: &str| {
        app.db.lock_or_recover().execute_batch(change).unwrap();
        assert_eq!(preview(&app, "a").unwrap_err(), message, "{change}");
        app.db.lock_or_recover().execute_batch(back).unwrap();
        preview(&app, "a").unwrap();
    };
    refused(
        "INSERT INTO jobs(id,kind,state,spec,created,updated) VALUES('m','hash','running','{}',1,1)",
        "DELETE FROM jobs WHERE id='m'",
        say::TASKS_RUNNING.text,
    );
    let item = "json_array(json_object('file_id',(SELECT id FROM files WHERE root_id='a' LIMIT 1)))";
    refused(
        &format!("INSERT INTO plans(id,kind,state,items,digest,created) VALUES('p','organize','partial',{item},'d',1)"),
        "DELETE FROM plans WHERE id='p'",
        say::CARE_PLAN_PARTIAL.text,
    );
    let original = base.join("a/Alpha/3.bin");
    refused(
        &format!(
            "INSERT INTO quarantine(id,plan_id,original,current) VALUES('q','p','{}','elsewhere')",
            original.display()
        ),
        "DELETE FROM quarantine",
        say::CARE_SOURCE_QUARANTINE.text,
    );
    refused(
        "UPDATE roots SET role='managed' WHERE id='a'",
        "UPDATE roots SET role='source' WHERE id='a'",
        say::CARE_SOURCE_FIXED.text,
    );
    assert_eq!(preview(&app, "nobody").unwrap_err(), say::NOT_FOUND.text);
}
#[test]
fn removal_ends_what_referred_to_the_source_and_keeps_groups_with_files_elsewhere() {
    let (_t, app, _base) = fixture();
    app.db.lock_or_recover().execute_batch(
        "INSERT INTO jobs(id,kind,state,spec,created,updated) VALUES('paused','scan','paused','{\"root_id\":\"a\"}',1,1),('hash','hash','completed','{}',1,1),('match','match','running','{}',1,1),('other','scan','paused','{\"root_id\":\"b\"}',1,1);
         INSERT INTO hash_entries(job_id,file_id,path,size,mtime) SELECT 'hash',id,path,size,mtime FROM files;
         INSERT INTO match_items(job_id,resource_id,revision) SELECT 'hash',id,revision FROM resources;
         INSERT INTO plans(id,kind,state,items,digest,created) SELECT 'ready','isolate','ready',json_array(json_object('file_id',id)),'d',1 FROM files WHERE relative_path LIKE 'Beta_1.bin';
         INSERT INTO plans(id,kind,state,items,digest,created) VALUES('done','organize','completed','[]','d',1),('unrelated','organize','ready','[]','d',1);
         INSERT INTO plan_locations(plan_id,resource_id,root_path,relative_path) SELECT 'done',id,'x','y' FROM resources WHERE relative_path='Beta';
         INSERT INTO plan_origins(plan_id,snapshot) VALUES('done','{\"root_id\":\"a\"}');
         INSERT INTO resource_files(resource_id,file_id) SELECT r.id,f.id FROM resources r,files f WHERE r.relative_path='Alpha' AND f.relative_path LIKE 'Gamma_1.bin';",
    ).unwrap();
    let shown = preview(&app, "a").unwrap();
    assert_eq!([&shown["plans"], &shown["undo"], &shown["resources"]], [1, 1, 1]);
    take_out(&app, "a", shown["digest"].as_str().unwrap()).unwrap();
    sound(&app);
    assert_eq!(
        text(&app, "SELECT group_concat(id||state) FROM (SELECT id,state FROM plans ORDER BY id)"),
        "donecompleted,readysuperseded,unrelatedready"
    );
    assert_eq!(text(&app, "SELECT message FROM jobs WHERE id='paused'"), say::JOB_SOURCE_REMOVED.text);
    assert_eq!(text(&app, "SELECT state FROM jobs WHERE id='other'"), "paused");
    // Matching gives way instead of standing in the way, and carries on with what is left.
    assert_eq!(text(&app, "SELECT state FROM jobs WHERE id='match'"), "cancelled");
    assert_eq!(text(&app, "SELECT value FROM settings WHERE key='auto_match_requested'"), "1");
    assert_eq!(text(&app, "SELECT root_id FROM resources WHERE relative_path='Alpha'"), "b");
    assert_eq!(number(&app, "SELECT count(*) FROM hash_entries"), 1);
}
/// A new table that refers to sources, files or file groups must be cleared by removal, or it cannot be done at all.
#[test]
fn every_table_that_refers_to_files_is_known_to_removal() {
    let (_t, app, _base) = fixture();
    let list = |query: &str| -> Vec<String> {
        let c = app.db.lock_or_recover();
        let mut s = c.prepare(query).unwrap();
        let rows = s.query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap();
        rows
    };
    // By name, because not every table declares what it refers to. Kept on purpose: the history of a file group, which
    // the activity page reads.
    assert_eq!(
        list("SELECT m.name||'.'||c.name FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type='table' AND c.name IN ('root_id','file_id','resource_id') ORDER BY 1"),
        [
            "files.root_id",
            "hash_entries.file_id",
            "issues.resource_id",
            "issues.root_id",
            "match_items.resource_id",
            "match_suggestions.resource_id",
            "observations.file_id",
            "plan_locations.resource_id",
            "resource_bindings.resource_id",
            "resource_files.file_id",
            "resource_files.resource_id",
            "resource_history.resource_id",
            "resources.root_id",
            "root_history.root_id",
            "source_watch.root_id",
        ],
        "teach library_care::Gone::forget or remove() about the new column, then add it here"
    );
    // And nothing may depend on the rows that go with them.
    assert_eq!(
        list("SELECT m.name||'>'||f.\"table\" FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type='table' AND f.\"table\" IN ('hash_entries','issues','match_items','match_suggestions','observations','plan_locations','plan_origins','resource_bindings','resource_files','root_history','source_watch') ORDER BY 1"),
        Vec::<String>::new()
    );
}
#[test]
fn removal_leaves_no_loose_ends() {
    let (_t, app, _base) = fixture();
    app.db.lock_or_recover().execute_batch(
        "INSERT INTO match_suggestions(id,resource_id,resource_revision,works,query,rationale,source,verified,verification,state,created,updated) SELECT id,id,1,'[\"v1\"]','q','r','s',0,'{}','open',1,1 FROM resources;
         INSERT INTO root_history(id,root_id,created,old_path,new_path) VALUES('h','a',1,'x','y');",
    ).unwrap();
    for (kind, id) in
        [("resource_id", "(SELECT id FROM resources WHERE relative_path='Beta')"), ("root_id", "'a'")]
    {
        app.db.lock_or_recover().execute_batch(&format!("INSERT INTO issues({kind},category,kind,reason,evidence_key,created,updated) VALUES({id},'other','k','r','e',1,1)")).unwrap();
    }
    assert!(number(&app, "SELECT count(*) FROM observations") > 1);
    take_out(&app, "a", preview(&app, "a").unwrap()["digest"].as_str().unwrap()).unwrap();
    sound(&app);
    for (table, column, parent) in [
        ("issues", "resource_id", "resources"),
        ("issues", "root_id", "roots"),
        ("match_suggestions", "resource_id", "resources"),
        ("observations", "file_id", "files"),
        ("root_history", "root_id", "roots"),
    ] {
        assert_eq!(number(&app, &format!("SELECT count(*) FROM {table} WHERE {column} IS NOT NULL AND {column} NOT IN (SELECT id FROM {parent})")), 0, "{table}");
    }
}

fn all_missing(app: &App, root: &str, resources: Option<Vec<String>>, files: usize) -> R<Value> {
    clear(app, &Clear { root: root.into(), resources, files })
}
#[test]
fn clearing_missing_files_takes_only_what_the_disk_does_not_know() {
    let (_t, app, base) = fixture();
    for file in ["a/Alpha/2.bin", "a/Beta/1.bin"] {
        std::fs::remove_file(base.join(file)).unwrap();
    }
    rescan(&app.db, "a");
    assert_eq!(number(&app, "SELECT count(*) FROM files WHERE availability='missing'"), 2);
    // The list was about another number of files.
    assert_eq!(all_missing(&app, "a", None, 1).unwrap_err(), say::CARE_MISSING_CHANGED.text);
    // One comes back before the answer: it stays.
    std::fs::write(base.join("a/Beta/1.bin"), "Beta/1.bin").unwrap();
    let files = disk(&base);
    assert_eq!(all_missing(&app, "a", None, 2).unwrap(), json!({"files":1,"resources":0,"kept":1}));
    assert_eq!(number(&app, "SELECT count(*) FROM resource_files rf JOIN resources r ON r.id=rf.resource_id WHERE r.relative_path='Alpha'"), 1);
    // The group goes with its last file, and the work stays.
    std::fs::remove_file(base.join("a/Beta/1.bin")).unwrap();
    let beta = text(&app, "SELECT id FROM resources WHERE relative_path='Beta'");
    assert_eq!(all_missing(&app, "a", Some(vec![beta]), 1).unwrap()["resources"], 1);
    assert_eq!(text(&app, "SELECT notes FROM works WHERE id='x'"), "Also mine");
    assert_eq!(disk(&base).len(), files.len() - 1);
    sound(&app);
}
#[test]
fn an_unmounted_or_emptied_source_loses_nothing() {
    let (_t, app, base) = fixture();
    app.db
        .lock_or_recover()
        .execute("UPDATE files SET availability='missing' WHERE relative_path LIKE 'Beta_1.bin'", [])
        .unwrap();
    let away = base.join("away");
    std::fs::rename(base.join("a"), &away).unwrap();
    assert_eq!(all_missing(&app, "a", None, 1).unwrap_err(), say::CARE_SOURCE_OFFLINE.text);
    // The mount point is there, but nothing is mounted on it.
    std::fs::create_dir(base.join("a")).unwrap();
    assert_eq!(all_missing(&app, "a", None, 1).unwrap_err(), say::CARE_SOURCE_OFFLINE.text);
    std::fs::write(base.join("a/readme.txt"), "another disk").unwrap();
    app.db
        .lock_or_recover()
        .execute("UPDATE files SET availability='missing' WHERE root_id='a'", [])
        .unwrap();
    assert_eq!(all_missing(&app, "a", None, 3).unwrap_err(), say::CARE_ALL_MISSING.text);
    assert_eq!(number(&app, "SELECT count(*) FROM files WHERE root_id='a'"), 3);
}
#[cfg(unix)]
#[test]
fn skipped_entries_say_why_and_follow_the_last_complete_scan() {
    let (_t, app, base) = fixture();
    std::fs::write(base.join("a/Alpha/.DS_Store"), "x").unwrap();
    std::os::unix::fs::symlink(base.join("b"), base.join("a/Linked")).unwrap();
    std::fs::create_dir(base.join("a/galroon-backup-1")).unwrap();
    std::fs::create_dir(base.join("a/Private")).unwrap();
    let job = scan::create(
        &app.db,
        scan::ScanSpec { root_id: "a".into(), scope: "".into(), exclude: vec!["Private".into()] },
    )
    .unwrap();
    scan::run(app.db.clone(), job.clone());
    let rows = || {
        skipped_rows(&app.db.lock_or_recover())
            .unwrap()
            .into_iter()
            .map(|(_, path, reason)| format!("{path}:{reason}"))
            .collect::<Vec<_>>()
    };
    let expected = ["Alpha/.DS_Store:system", "Linked:link", "Private:excluded", "galroon-backup-1:backup"];
    assert_eq!(rows(), expected);
    // The count shown for the task still counts entries, not reasons.
    assert_eq!(crate::job_summary::read(&app.db.lock_or_recover(), &job).unwrap()["skipped"], 4);
    // Scans from before reasons were kept.
    app.db
        .lock_or_recover()
        .execute("DELETE FROM job_summary_entries WHERE dimension=?1", [SKIP_REASON])
        .unwrap();
    assert!(rows().iter().all(|row| row.ends_with(":unknown")));
    // A complete scan replaces what earlier ones said.
    std::fs::remove_file(base.join("a/Linked")).unwrap();
    rescan(&app.db, "a");
    assert_eq!(rows(), ["Alpha/.DS_Store:system", "galroon-backup-1:backup"]);
}
