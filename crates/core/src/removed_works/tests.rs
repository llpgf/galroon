use super::*;
use std::collections::BTreeMap;

fn open() -> (tempfile::TempDir, crate::db::Db) {
    let t = tempfile::tempdir().unwrap();
    let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
    (t, db)
}
/// A work with something in every place that can name one, another merged into it, and one beside it.
fn fill(c: &Connection) {
    c.execute_batch(
        "INSERT INTO works(id,title,original_title,vndb_id,status,favorite,notes,personal_rating,overrides) VALUES
           ('w','Sky','空','v1','completed',1,'Mine',85,'{\"title\":\"Sky\"}'),('m','Sky demo','空 体験版',NULL,'none',0,'',NULL,'{}'),
           ('plain','No provider','No provider',NULL,'playing',0,'',NULL,'{}'),('o','Other','Other','v2','none',0,'',NULL,'{}');
         UPDATE works SET merged_into='w' WHERE id='m';
         UPDATE works SET added_at=1000 WHERE id IN ('w','m'); UPDATE works SET status_since=900 WHERE id='w'; UPDATE works SET added_at=NULL WHERE id='plain';
         INSERT INTO releases(id,label) VALUES('own','Own edition'),('shared','Shared edition');
         INSERT INTO work_releases(work_id,release_id) VALUES('w','own'),('w','shared'),('o','shared');
         INSERT INTO work_preferences(work_id,preferred_release_id) VALUES('w','own');
         INSERT INTO custom_tags(id,name,name_key) VALUES('t','Cosy','cosy'),('gone','Later deleted','later deleted');
         INSERT INTO custom_tag_works(tag_id,work_id) VALUES('t','w'),('t','m'),('t','plain'),('gone','w'),('t','o');
         INSERT INTO bangumi_links(work_id,subject_id,base_status) VALUES('w',7,'completed');
         INSERT INTO bangumi_vndb(work_id,state,candidates,checked) VALUES('w','found','[]',1);
         INSERT INTO vndb_sync_links(work_id,subject_id,base_status) VALUES('w',1,'completed');
         INSERT INTO curated_lists(id,name) VALUES('l','Summer'),('k','Kept');
         INSERT INTO list_entries(id,list_id,work_key,title,position,notes,preferred_release_id,added) VALUES
           ('e0','l','local:o','Other',0,'',NULL,5),('e1','l','local:w','Sky',1,'First','own',6),('e2','l','local:plain','No provider',2,'Second',NULL,7),('e3','l','vndb:v9','Elsewhere',3,'',NULL,8);
         INSERT INTO list_entry_variants(id,entry_id,original_json) VALUES('v','e2','{}');
         INSERT INTO list_details(list_id,smart,cover) VALUES('l',0,'local:plain');",
    )
    .unwrap();
}
const COUNTED: &[&str] = &["works", "releases", "list_entries", "list_entry_variants", "list_details"];
/// Every row that a removal touches, without the revisions that move on each change.
fn all(c: &Connection) -> BTreeMap<String, Vec<String>> {
    OWNED
        .iter()
        .chain(COUNTED)
        .chain(&["bangumi_ignored", "vndb_sync_ignored"])
        .map(|table| {
            let mut found = rows(c, table, "?1=?1", "")
                .unwrap()
                .into_iter()
                .map(|mut row| {
                    row.as_object_mut().unwrap().remove("revision");
                    row.to_string()
                })
                .collect::<Vec<_>>();
            found.sort();
            ((*table).to_owned(), found)
        })
        .collect()
}
fn ids(ids: &[&str]) -> BTreeSet<String> {
    ids.iter().map(|id| (*id).to_owned()).collect()
}
fn sound(c: &Connection) {
    let broken: i64 = c.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0)).unwrap();
    assert_eq!(broken, 0);
}

#[test]
fn a_removed_work_leaves_nothing_behind_and_comes_back_whole() {
    let (_t, db) = open();
    let c = db.lock().unwrap();
    fill(&c);
    let before = all(&c);
    assert_eq!(
        remove_all(&c, &ids(&["w", "plain", "never"])).map_err(|e| e.0).unwrap(),
        json!({"removed":["plain","w"],"with_files":0})
    );
    sound(&c);
    let left = |query: &str| c.query_row(query, [], |r| r.get::<_, String>(0)).unwrap();
    assert_eq!(left("SELECT group_concat(id) FROM works"), "o");
    assert_eq!(left("SELECT group_concat(id) FROM releases"), "shared");
    // What VNDB knows stays on the list as a work that is not here; the other one leaves it without a hole.
    assert_eq!(
        left(
            "SELECT group_concat(position||work_key,' ') FROM (SELECT * FROM list_entries ORDER BY position)"
        ),
        "0local:o 1vndb:v1 2vndb:v9"
    );
    assert_eq!(left("SELECT notes FROM list_entries WHERE id='e1'"), "First");
    // The accounts do not offer it as something new.
    assert_eq!(left("SELECT group_concat(subject_id) FROM bangumi_ignored"), "7");
    assert_eq!(left("SELECT group_concat(subject_id) FROM vndb_sync_ignored"), "1");

    assert_eq!(
        restore_all(&c, &ids(&["w", "plain"])).map_err(|e| e.0).unwrap(),
        json!({"restored":["plain","w"],"taken":0})
    );
    sound(&c);
    let mut after = all(&c);
    // It is the same entry, only named after VNDB now, which means the same work.
    for entry in after.get_mut("list_entries").unwrap() {
        *entry = entry.replace("vndb:v1\"", "local:w\"");
    }
    assert_eq!(after, before);
    assert_eq!(left("SELECT count(*)||'' FROM removed_works"), "0");
}
#[test]
fn a_work_with_files_stays_and_one_that_lost_them_can_go() {
    let (_t, db) = open();
    let c = db.lock().unwrap();
    fill(&c);
    c.execute_batch(
        "INSERT INTO roots(id,path,label,role) VALUES('r','/x','X','source');
         INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job) VALUES('f','r','/x/a','a',1,'1','zip','');
         INSERT INTO resources(id,root_id,relative_path,title,kind,work_id) VALUES('g','r','a','A','archive','m'),('ghost','r','b','B','archive','plain');
         INSERT INTO resource_files(resource_id,file_id) VALUES('g','f');
         INSERT INTO resource_bindings(resource_id,work_id,release_id,role) VALUES('g','m',NULL,'main'),('ghost','plain',NULL,'main');",
    )
    .unwrap();
    let done = remove_all(&c, &ids(&["w", "plain"])).map_err(|e| e.0).unwrap();
    assert_eq!(done, json!({"removed":["plain"],"with_files":1}), "files of a work merged into it count too");
    sound(&c);
    assert!(remove_all(&c, &ids(&[])).is_err());
}
#[test]
fn what_changed_in_the_meantime_is_newer() {
    let (_t, db) = open();
    let c = db.lock().unwrap();
    fill(&c);
    remove_all(&c, &ids(&["w", "plain"])).map_err(|e| e.0).unwrap();
    c.execute_batch(
        "DELETE FROM custom_tag_works WHERE tag_id='gone'; DELETE FROM custom_tags WHERE id='gone'; DELETE FROM list_entries WHERE id='e1';
         INSERT INTO works(id,title,original_title,vndb_id) VALUES('again','Sky','空','v1');",
    )
    .unwrap();
    // The same work was added anew, so there is no room for the old card.
    assert_eq!(restore_all(&c, &ids(&["w"])).map_err(|e| e.0).unwrap(), json!({"restored":[],"taken":1}));
    c.execute_batch(
        "DELETE FROM collection_downloads WHERE work_id='again'; DELETE FROM works WHERE id='again'",
    )
    .unwrap();
    assert_eq!(restore_all(&c, &ids(&["w"])).map_err(|e| e.0).unwrap(), json!({"restored":["w"],"taken":0}));
    sound(&c);
    let count = |query: &str| c.query_row(query, [], |r| r.get::<_, i64>(0)).unwrap();
    assert_eq!(count("SELECT count(*) FROM custom_tag_works WHERE work_id='w'"), 1);
    assert_eq!(count("SELECT count(*) FROM list_entries WHERE id='e1'"), 0, "taken off by hand");
}
/// A table that starts to belong to works has to be kept here too, or a removal fails or loses it.
#[test]
fn every_table_that_belongs_to_a_work_is_known_here() {
    let (_t, db) = open();
    let c = db.lock().unwrap();
    let found = c
        .prepare("SELECT DISTINCT m.name FROM sqlite_schema m WHERE m.type='table' AND (EXISTS(SELECT 1 FROM pragma_foreign_key_list(m.name) f WHERE f.\"table\"='works') OR EXISTS(SELECT 1 FROM pragma_table_info(m.name) i WHERE i.name='work_id')) ORDER BY 1")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .collect::<rusqlite::Result<BTreeSet<_>>>()
        .unwrap();
    let elsewhere = [
        "works",
        "resources",
        "resource_bindings",
        "collection_downloads",
        "match_items",
        "preference_history",
    ];
    let known = OWNED.iter().chain(&elsewhere).map(|t| (*t).to_owned()).collect::<BTreeSet<_>>();
    assert_eq!(found, known);
}
#[test]
fn two_thousand_works_go_and_come_back_in_a_moment() {
    let (_t, db) = open();
    let mut c = db.lock().unwrap();
    c.execute_batch("WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<2000) INSERT INTO works(id,title,original_title,vndb_id) SELECT 'n'||x,'N','N','v'||x FROM n;").unwrap();
    let all = (1..=2_000).map(|n| format!("n{n}")).collect::<BTreeSet<_>>();
    let started = std::time::Instant::now();
    let tx = c.transaction().unwrap();
    remove_all(&tx, &all).map_err(|e| e.0).unwrap();
    restore_all(&tx, &all).map_err(|e| e.0).unwrap();
    tx.commit().unwrap();
    assert!(started.elapsed().as_secs() < 60, "{:?}", started.elapsed());
}
