use super::*;
use crate::lists::{change, Action, Edit, Member};

fn library() -> (tempfile::TempDir, crate::db::Db) {
    let t = tempfile::tempdir().unwrap();
    let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
    db.lock().unwrap().execute_batch("INSERT INTO works(id,title,original_title,vndb_id) VALUES('a','A','A','v1'),('b','B','B',NULL),('c','C','C',NULL);
        INSERT INTO curated_lists(id,name) VALUES('from','From'),('to','To');
        INSERT INTO list_entries(id,list_id,work_key,title,position,notes,added) VALUES('e1','from','local:a','A',0,'',1),('e2','from','local:b','B',1,'Mine',1),('e3','from','local:c','C',2,'',1),('t1','to','vndb:v1','A',0,'Theirs',1);").unwrap();
    (t, db)
}
fn run(db: &crate::db::Db, list: &str, revision: i64, edit: Action) -> R<Value> {
    let mut c = db.lock().unwrap();
    let tx = c.transaction()?;
    let result = change(&tx, list, &Edit { request_id: crate::db::id(), revision, edit })?;
    tx.commit()?;
    Ok(result)
}
fn entries(db: &crate::db::Db, list: &str) -> Vec<(String, i64, String)> {
    let c = db.lock().unwrap();
    let mut q = c
        .prepare("SELECT work_key,position,notes FROM list_entries WHERE list_id=?1 ORDER BY position")
        .unwrap();
    let rows = q.query_map([list], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
    rows.map(Result::unwrap).collect()
}
fn row(key: &str, position: i64, notes: &str) -> (String, i64, String) {
    (key.into(), position, notes.into())
}
fn shelf(db: &crate::db::Db, id: &str) -> Value {
    let all = read(&db.lock().unwrap(), true).ok().unwrap();
    all["lists"].as_array().unwrap().iter().find(|list| list["id"] == id).unwrap().clone()
}
fn ids(list: &[&str]) -> Vec<String> {
    list.iter().map(|id| id.to_string()).collect()
}
fn revision(db: &crate::db::Db, list: &str) -> i64 {
    shelf(db, list)["revision"].as_i64().unwrap()
}

#[test]
fn several_entries_leave_together_or_not_at_all() {
    let (_t, db) = library();
    let gone = Action::RemoveMany { entry_ids: ids(&["e1", "t1"]) };
    assert!(run(&db, "from", 1, gone).is_err(), "an entry of another list");
    assert_eq!(entries(&db, "from").len(), 3);
    assert!(run(&db, "from", 1, Action::RemoveMany { entry_ids: vec![] }).is_err());
    let done = run(&db, "from", 1, Action::RemoveMany { entry_ids: ids(&["e3", "e1"]) }).ok().unwrap();
    assert_eq!(done["removed"], 2);
    assert_eq!(entries(&db, "from"), [row("local:b", 0, "Mine")]);
}
#[test]
fn copying_keeps_notes_and_leaves_the_first_list_alone() {
    let (_t, db) = library();
    db.lock().unwrap().execute("INSERT INTO list_entry_variants VALUES('v','e2','{}')", []).unwrap();
    let edit = Action::Transfer { entry_ids: ids(&["e2", "e1"]), to: "to".into(), keep: true };
    let done = run(&db, "from", 1, edit).ok().unwrap();
    // The other list knows the first work by its VNDB identity.
    assert_eq!((&done["added"], &done["skipped"], &done["left"]), (&json!(1), &json!(1), &json!(0)));
    assert_eq!(done["revision"], 1);
    assert_eq!((revision(&db, "from"), revision(&db, "to")), (1, 2));
    assert_eq!(entries(&db, "from").len(), 3);
    assert_eq!(entries(&db, "to"), [row("vndb:v1", 0, "Theirs"), row("local:b", 1, "Mine")]);
    let variants = "SELECT count(*) FROM list_entry_variants";
    assert_eq!(db.lock().unwrap().query_row(variants, [], |r| r.get::<_, i64>(0)).unwrap(), 2);
    assert!(shelf(&db, "from")["modified"].is_null());
    assert!(shelf(&db, "to")["modified"].is_i64());
}
#[test]
fn moving_never_loses_a_note() {
    let (_t, db) = library();
    db.lock().unwrap().execute_batch("INSERT INTO list_entries(id,list_id,work_key,title,position,notes,added) VALUES('t2','to','local:b','B',1,'Other note',1)").unwrap();
    let edit = Action::Transfer { entry_ids: ids(&["e1", "e2", "e3"]), to: "to".into(), keep: false };
    let done = run(&db, "from", 1, edit).ok().unwrap();
    assert_eq!((&done["added"], &done["skipped"], &done["left"]), (&json!(1), &json!(2), &json!(1)));
    assert_eq!(entries(&db, "from"), [row("local:b", 0, "Mine")]);
    let to = [row("vndb:v1", 0, "Theirs"), row("local:b", 1, "Other note"), row("local:c", 2, "")];
    assert_eq!(entries(&db, "to"), to);
}
#[test]
fn works_only_move_to_another_list_that_is_there() {
    let (_t, db) = library();
    run(&db, "to", 1, Action::Delete).ok().unwrap();
    for to in ["from", "to", "nowhere"] {
        let edit = Action::Transfer { entry_ids: ids(&["e1"]), to: to.into(), keep: false };
        assert!(run(&db, "from", 1, edit).is_err(), "{to}");
    }
    assert_eq!(entries(&db, "from").len(), 3);
}
#[test]
fn only_a_change_to_the_list_itself_dates_it() {
    let (_t, db) = library();
    let update = |name: &str, pinned| Action::Update { name: name.into(), description: "".into(), pinned };
    let dated = || shelf(&db, "from")["modified"].as_i64();
    run(&db, "from", 1, update("From", true)).ok().unwrap();
    run(&db, "from", 2, Action::Delete).ok().unwrap();
    run(&db, "from", 3, Action::Restore).ok().unwrap();
    let known = Action::Add { members: vec![Member { work_key: "local:a".into(), title: "A".into() }] };
    run(&db, "from", 4, known).ok().unwrap();
    crate::grouping::merge(&db, "c", "b", 1, 1).unwrap();
    assert_eq!(dated(), None);
    run(&db, "from", revision(&db, "from"), update("Renamed", true)).ok().unwrap();
    assert!(dated().is_some());
    run(&db, "new", 0, Action::Create { name: "New".into() }).ok().unwrap();
    assert!(shelf(&db, "new")["modified"].is_i64());
}
#[test]
fn folders_hold_both_kinds_and_deleting_one_keeps_its_lists() {
    let (_t, db) = library();
    let c = db.lock().unwrap();
    c.execute_batch("INSERT INTO smart_lists(id,name,description,revision,definition) VALUES('from','Smart twin','',4,'{}')").unwrap();
    let into = |smart, folder: Option<&str>| Placement::File { smart, folder_id: folder.map(str::to_owned) };
    assert!(place(&c, "from", &into(false, Some("f"))).is_err(), "no such folder");
    assert!(change_folder(&c, "f", &FolderEdit::Save { name: "  ".into() }).is_err());
    change_folder(&c, "f", &FolderEdit::Save { name: " Summer ".into() }).ok().unwrap();
    place(&c, "from", &into(true, Some("f"))).ok().unwrap();
    let all = read(&c, false).ok().unwrap();
    assert_eq!(all["folders"], json!([{"id":"f","name":"Summer"}]));
    let folder = |smart: bool| {
        let all = read(&c, false).ok().unwrap();
        let lists = all["lists"].as_array().unwrap().clone();
        lists.into_iter().find(|l| l["id"] == "from" && l["smart"] == smart).unwrap()
    };
    assert_eq!((&folder(true)["folder_id"], &folder(false)["folder_id"]), (&json!("f"), &Value::Null));
    assert_eq!(folder(true)["revision"], 4, "arranging is not editing");
    assert!(folder(true)["modified"].is_null());
    change_folder(&c, "f", &FolderEdit::Delete).ok().unwrap();
    assert!(folder(true)["folder_id"].is_null());
    assert!(place(&c, "missing", &into(false, None)).is_err());
}
#[test]
fn a_picture_is_a_work_or_an_upload_and_follows_a_merge() {
    let (_t, db) = library();
    let upload = format!("local://artwork/{}.png", "0".repeat(64));
    let set = |cover: &str| {
        place(&db.lock().unwrap(), "from", &Placement::Cover { smart: false, cover: Some(cover.into()) })
    };
    for bad in ["", "local:nobody", "vndb:x", "https://example.com/a.png", "local://artwork/../x.png"] {
        assert!(set(bad).is_err(), "{bad}");
    }
    for good in [&upload, "vndb:v17", "local:c"] {
        set(good).ok().unwrap();
        assert_eq!(shelf(&db, "from")["cover"], good);
    }
    let copy = run(&db, "from", 1, Action::Duplicate { name: "Copy".into() }).ok().unwrap();
    crate::grouping::merge(&db, "c", "b", 1, 1).unwrap();
    assert_eq!(shelf(&db, "from")["cover"], "local:b");
    assert_eq!(shelf(&db, copy["id"].as_str().unwrap())["cover"], "local:b");
}
#[test]
fn one_answer_has_the_number_and_covers_of_every_list() {
    let (_t, db) = library();
    let c = db.lock().unwrap();
    c.execute_batch("INSERT INTO smart_lists(id,name,description,revision,definition) VALUES('s','Smart','What',1,'{}'),('new','Not worked out','',1,'{}');
        INSERT INTO smart_snapshots VALUES('old','s',1,1,9,0,9,0,''),('now','s',1,2,5,0,5,0,'');").unwrap();
    for n in 0..5 {
        c.execute(
            "INSERT INTO smart_snapshot_entries VALUES('now',?1,?2,'T')",
            params![n, format!("local:w{n}")],
        )
        .unwrap();
    }
    c.execute("UPDATE curated_lists SET deleted=1 WHERE id='to'", []).unwrap();
    let all = read(&c, false).ok().unwrap();
    let seen = all["lists"].as_array().unwrap();
    let find = |id: &str| seen.iter().find(|l| l["id"] == id);
    assert!(find("to").is_none());
    let smart = find("s").unwrap();
    assert_eq!((&smart["count"], &smart["description"]), (&json!(5), &json!("What")));
    assert_eq!(smart["cover_keys"], json!(["local:w0", "local:w1", "local:w2", "local:w3"]));
    assert!(find("new").unwrap()["count"].is_null());
    assert_eq!(find("from").unwrap()["cover_keys"], json!(["local:a", "local:b", "local:c"]));
}
#[test]
fn folders_pictures_and_dates_come_back_from_a_backup() {
    let (t, db) = library();
    {
        let c = db.lock().unwrap();
        change_folder(&c, "f", &FolderEdit::Save { name: "Summer".into() }).ok().unwrap();
        place(&c, "from", &Placement::File { smart: false, folder_id: Some("f".into()) }).ok().unwrap();
        place(&c, "from", &Placement::Cover { smart: false, cover: Some("local:a".into()) }).ok().unwrap();
        touch(&c, "from", false).unwrap();
    }
    let before = read(&db.lock().unwrap(), true).ok().unwrap();
    let backup = crate::backup::export(&db, t.path()).unwrap();
    let place = crate::backup::restore_new(&backup, &t.path().join("restored"), None).unwrap();
    let restored = crate::db::open(&place.join("library.sqlite")).unwrap();
    assert_eq!(read(&restored.lock().unwrap(), true).ok().unwrap(), before);
}
