use super::*;
use crate::db::Db;

/// Works a–d, of which `old` was merged into `d`; tag `one` on a and b, `two` on `old`, `gone` is deleted.
fn fixture() -> (tempfile::TempDir, Db) {
    let t = tempfile::tempdir().unwrap();
    let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
    db.lock().unwrap().execute_batch("INSERT INTO works(id,title,original_title) VALUES('a','A','A'),('b','B','B'),('c','C','C'),('d','D','D'),('old','Old','Old'); UPDATE works SET merged_into='d' WHERE id='old';
 INSERT INTO custom_tags(id,name,name_key,deleted) VALUES('one','One','one',0),('two','Two','two',0),('gone','Gone','gone',1);
 INSERT INTO custom_tag_works VALUES('one','a'),('one','b'),('two','old'),('gone','a');").unwrap();
    (t, db)
}
fn ids(values: &[&str]) -> Vec<String> {
    values.iter().map(|v| v.to_string()).collect()
}
fn request(id: &str, works: &[&str], add: &[&str], remove: &[&str], create: &[&str]) -> Batch {
    Batch {
        request_id: id.into(),
        work_ids: ids(works),
        add: ids(add),
        remove: ids(remove),
        create: ids(create),
    }
}
/// As the routes do it: what fails leaves nothing behind.
fn run(db: &Db, change: impl FnOnce(&Connection) -> R<Value>) -> std::result::Result<Value, String> {
    let mut c = db.lock().unwrap();
    let tx = c.transaction().unwrap();
    let result = change(&tx).map_err(|e| e.0)?;
    tx.commit().unwrap();
    Ok(result)
}
fn save(db: &Db, input: Batch) -> std::result::Result<Value, String> {
    run(db, |c| change(c, &input))
}
fn revert(db: &Db, request: &str, batch: &Value) -> std::result::Result<Value, String> {
    let input = Undo { request_id: request.into(), batch_id: batch["batch_id"].as_str().unwrap().into() };
    run(db, |c| take_back(c, &input))
}
/// Everything a tag edit can change, except revisions.
fn links(db: &Db) -> Vec<String> {
    let c = db.lock().unwrap();
    let mut q = c.prepare("SELECT t.name||':'||t.deleted||':'||coalesce(group_concat(w.work_id),'') FROM custom_tags t LEFT JOIN (SELECT * FROM custom_tag_works ORDER BY work_id) w ON w.tag_id=t.id GROUP BY t.id ORDER BY t.name").unwrap();
    let rows = q.query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap();
    rows
}
fn count(db: &Db, sql: &str) -> i64 {
    db.lock().unwrap().query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn assignments_count_merged_works_once_and_name_what_is_gone() {
    let (_t, db) = fixture();
    let c = db.lock().unwrap();
    // The tag sits on the merged work as well as on the one that took its place.
    c.execute("INSERT INTO custom_tag_works VALUES('two','d')", []).unwrap();
    let state = assignments_data(&c, &ids(&["a", "c", "d", "old", "never"])).ok().unwrap();
    assert_eq!(
        state,
        json!({"works":3,"missing":["never","old"],"deleted_names":["Gone"],
            "tags":[{"id":"one","name":"One","count":1},{"id":"two","name":"Two","count":1}]})
    );
    assert!(assignments_data(&c, &[]).is_err());
    assert!(assignments_data(&c, &vec!["a".to_string(); MAX_WORKS + 1]).is_err());
    assert_eq!(of_work(&c, "d").unwrap(), json!([{"id":"two","name":"Two"}]));
    // A deleted tag is not shown.
    assert_eq!(of_work(&c, "a").unwrap(), json!([{"id":"one","name":"One"}]));
}

#[test]
fn one_batch_adds_removes_and_creates_and_one_undo_takes_it_all_back() {
    let (_t, db) = fixture();
    let before = links(&db);
    let saved = save(&db, request("r1", &["a", "c", "d"], &["one"], &["two"], &[" New "])).unwrap();
    assert_eq!(links(&db), ["Gone:1:a", "New:0:a,c,d", "One:0:a,b,c,d", "Two:0:"]);
    let mut tags = saved["tags"].as_array().unwrap().clone();
    tags.sort_by_key(|tag| tag["name"].as_str().unwrap().to_owned());
    let told = tags.iter().map(|t| json!([t["name"], t["added"], t["removed"], t["created"]]));
    assert_eq!(
        json!(told.collect::<Vec<_>>()),
        json!([["New", 3, 0, true], ["One", 2, 0, false], ["Two", 0, 1, false]])
    );
    revert(&db, "u1", &saved).unwrap();
    assert_eq!(links(&db), before);
    // The same undo again is the same answer; a new one has nothing left to take back.
    revert(&db, "u1", &saved).unwrap();
    assert_eq!(revert(&db, "u2", &saved).unwrap_err(), crate::say::TAG_UNDO_GONE.text);
    // The name is free again.
    save(&db, request("r2", &["b"], &[], &[], &["New"])).unwrap();
}

#[test]
fn a_repeated_request_changes_nothing_more_and_a_reused_id_is_refused() {
    let (_t, db) = fixture();
    let first = save(&db, request("r", &["c"], &["one"], &[], &["New"])).unwrap();
    let after = links(&db);
    assert_eq!(save(&db, request("r", &["c"], &["one"], &[], &["New"])).unwrap(), first);
    assert_eq!(links(&db), after);
    assert_eq!(count(&db, "SELECT count(*) FROM tag_batches"), 1);
    assert!(save(&db, request("r", &["d"], &["one"], &[], &["New"])).is_err());
    assert_eq!(links(&db), after);
}

#[test]
fn a_batch_that_fails_part_way_leaves_nothing() {
    let (_t, db) = fixture();
    let state = |db: &Db| {
        let rows = count(db, "SELECT (SELECT count(*) FROM tag_requests)+(SELECT count(*) FROM tag_batches)+(SELECT count(*) FROM tag_undo)+(SELECT sum(revision) FROM custom_tags)");
        (links(db), rows)
    };
    let before = state(&db);
    for bad in [
        request("r", &["a", "old"], &["one"], &[], &[]),
        request("r", &["a", "never"], &["one"], &[], &[]),
        request("r", &["c"], &["one", "gone"], &[], &[]),
        request("r", &["c"], &["one"], &["one"], &[]),
        request("r", &["c"], &[], &["one"], &["ONE"]),
        request("r", &["c"], &["one"], &[], &["New", "gone"]),
        request("r", &["c"], &["one"], &[], &["New", "  "]),
        request("r", &[], &["one"], &[], &[]),
        request("", &["c"], &["one"], &[], &[]),
    ] {
        assert!(save(&db, bad).is_err());
        assert!(state(&db) == before);
    }
    // Also when the database itself gives up after the first tag was written.
    db.lock().unwrap().execute_batch("CREATE TRIGGER full BEFORE INSERT ON custom_tag_works WHEN NEW.tag_id='two' BEGIN SELECT RAISE(ABORT,'full'); END;").unwrap();
    assert!(save(&db, request("r", &["c"], &["one", "two"], &[], &[])).is_err());
    assert!(state(&db) == before);
}

#[test]
fn tags_that_already_fit_are_left_alone() {
    let (_t, db) = fixture();
    // `d` has "two" through the work merged into it, and a name that exists by now is not made twice.
    let saved = save(&db, request("r", &["d"], &["two"], &["one"], &["TWO"])).unwrap();
    assert_eq!((&saved["batch_id"], &saved["tags"]), (&Value::Null, &json!([])));
    assert_eq!(count(&db, "SELECT sum(revision) FROM custom_tags"), 3);
    let saved = save(&db, request("r2", &["a"], &[], &[], &["Two"])).unwrap();
    assert_eq!(saved["tags"][0]["created"], false);
    revert(&db, "u", &saved).unwrap();
    assert_eq!(links(&db)[2], "Two:0:old");
}

#[test]
fn undo_is_refused_whole_once_any_of_its_tags_moved_on() {
    for later in [
        "UPDATE custom_tags SET name='Renamed',revision=revision+1 WHERE id='two'",
        "UPDATE custom_tags SET deleted=1,revision=revision+1 WHERE id='two'",
        "INSERT INTO custom_tag_works VALUES('two','b')",
        "UPDATE works SET merged_into='b' WHERE id='c'",
        "DELETE FROM tag_undo WHERE tag_id='two'",
    ] {
        let (_t, db) = fixture();
        let saved = save(&db, request("r", &["c"], &["one", "two"], &[], &[])).unwrap();
        db.lock().unwrap().execute_batch(later).unwrap();
        let after = links(&db);
        assert!(revert(&db, "u", &saved).is_err(), "{later}");
        assert_eq!(links(&db), after, "{later}");
    }
}

#[test]
fn undo_keeps_a_new_tag_that_a_smart_list_already_uses() {
    let (_t, db) = fixture();
    let saved = save(&db, request("r", &["c"], &[], &[], &["New"])).unwrap();
    let id = saved["tags"][0]["id"].as_str().unwrap();
    let definition = json!({"schema_version":1,"scope":"collection","sort":"title","rule":{"kind":"field","predicate":{"field":"personal_tags","mode":"any","values":[id]}}});
    let c = db.lock().unwrap();
    c.execute(
        "INSERT INTO smart_lists(id,name,description,revision,definition) VALUES('l','List','',1,?1)",
        [definition.to_string()],
    )
    .unwrap();
    drop(c);
    assert_eq!(revert(&db, "u", &saved).unwrap_err(), crate::say::TAG_UNDO_IN_USE.text);
    assert_eq!(count(&db, "SELECT count(*) FROM custom_tag_works WHERE work_id='c'"), 1);
}

#[test]
fn only_the_latest_batches_and_undo_copies_are_kept() {
    let (_t, db) = fixture();
    for i in 0..KEEP_BATCHES + 5 {
        let (add, remove): (&[&str], &[&str]) = if i % 2 == 0 { (&["one"], &[]) } else { (&[], &["one"]) };
        save(&db, request(&format!("r{i}"), &["c"], add, remove, &[])).unwrap();
    }
    assert_eq!(count(&db, "SELECT count(*) FROM tag_batches"), KEEP_BATCHES);
    assert_eq!(count(&db, "SELECT count(*) FROM tag_undo"), 1);
}

#[test]
fn the_largest_batch_is_quick_enough_to_wait_for() {
    let (_t, db) = fixture();
    db.lock().unwrap().execute_batch("WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<10000) INSERT INTO works(id,title,original_title) SELECT 'n'||x,'N','N' FROM n;").unwrap();
    let works = (1..=MAX_WORKS).map(|i| format!("n{i}")).collect::<Vec<_>>();
    let started = std::time::Instant::now();
    let input = Batch {
        request_id: "r".into(),
        work_ids: works.clone(),
        add: ids(&["one", "two"]),
        remove: vec![],
        create: ids(&["New"]),
    };
    let saved = save(&db, input).unwrap();
    assert_eq!(assignments_data(&db.lock().unwrap(), &works).ok().unwrap()["tags"][0]["count"], 10000);
    revert(&db, "u", &saved).unwrap();
    eprintln!("10,000 works, 3 tags, there and back: {:?}", started.elapsed());
    assert!(started.elapsed() < std::time::Duration::from_secs(20));
}

#[tokio::test]
async fn routes_need_a_writer_and_a_work_tells_its_tags() {
    let t = tempfile::tempdir().unwrap();
    let app = crate::initialize(t.path().join("state")).unwrap();
    app.db
        .lock()
        .unwrap()
        .execute_batch("INSERT INTO works(id,title,original_title) VALUES('w','W','W');")
        .unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/api", listener.local_addr().unwrap());
    let served = app.clone();
    let server = tokio::spawn(async move { axum::serve(listener, crate::router(served)).await.unwrap() });
    let client = reqwest::Client::new();
    let input = json!({"request_id":"r","work_ids":["w"],"create":["Mine"]});
    for route in ["assignments", "batch", "batch/undo"] {
        let answer = client.post(format!("{base}/custom-tags/{route}")).json(&input).send().await.unwrap();
        assert_eq!(answer.status(), reqwest::StatusCode::UNAUTHORIZED);
    }
    let send = async |route: &str, body: Value| -> Value {
        let sent = client.post(format!("{base}/custom-tags/{route}")).bearer_auth(&app.token).json(&body);
        sent.send().await.unwrap().error_for_status().unwrap().json().await.unwrap()
    };
    let read = async |path: &str| -> Value {
        let sent = client.get(format!("{base}/{path}")).bearer_auth(&app.token).send();
        sent.await.unwrap().error_for_status().unwrap().json().await.unwrap()
    };
    let saved = send("batch", input).await;
    assert_eq!(read("works/w").await["custom_tags"][0]["name"], "Mine");
    assert_eq!(read("context").await["capabilities"]["tag_batches"], true);
    assert_eq!(send("assignments", json!({"work_ids":["w"]})).await["tags"][0]["count"], 1);
    send("batch/undo", json!({"request_id":"u","batch_id":saved["batch_id"]})).await;
    assert_eq!(read("works/w").await["custom_tags"], json!([]));
    server.abort();
}
#[test]
fn a_smart_list_on_a_tag_takes_in_what_a_batch_tags_later() {
    let (_dir, db) = fixture();
    let definition = json!({"schema_version":1,"scope":"collection","sort":"title","rule":
        {"kind":"field","predicate":{"field":"personal_tags","mode":"any","values":["one"]}}});
    db.lock()
        .unwrap()
        .execute(
            "INSERT INTO smart_lists(id,name,description,revision,definition) VALUES('s','Ones','',1,?1)",
            [definition.to_string()],
        )
        .unwrap();
    // What the background worker does by itself every few seconds.
    let tick = || {
        crate::smart_updates::tick(&mut db.lock().unwrap(), &Default::default(), &Default::default()).unwrap()
    };
    let total = || {
        crate::smart_snapshots::page(&db.lock().unwrap(), "s", &Default::default()).ok().unwrap()["total"]
            .clone()
    };
    assert!(tick());
    assert_eq!(total(), 2);
    let batch = save(&db, request("r", &["c", "d"], &["one"], &[], &[])).unwrap();
    assert!(tick());
    assert_eq!(total(), 4);
    revert(&db, "u", &batch).unwrap();
    assert!(tick());
    assert_eq!(total(), 2);
    // It waits while a task runs, and catches up after it.
    save(&db, request("r2", &["c"], &["one"], &[], &[])).unwrap();
    db.lock()
        .unwrap()
        .execute(
            "INSERT INTO jobs(id,kind,state,spec,created,updated) VALUES('j','scan','running','{}',1,1)",
            [],
        )
        .unwrap();
    assert!(!tick());
    assert_eq!(total(), 2);
    db.lock().unwrap().execute("UPDATE jobs SET state='completed'", []).unwrap();
    assert!(tick());
    assert_eq!(total(), 3);
}
