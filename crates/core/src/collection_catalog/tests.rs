use super::*;
use rusqlite::params;
#[tokio::test]
async fn burst_of_reads_queues_for_a_slot_and_reports_busy_only_when_slots_stay_taken() {
    let gate = OnceLock::new();
    let a = admit(&gate, "busy").await.map_err(|e| e.0).unwrap();
    let b = admit(&gate, "busy").await.map_err(|e| e.0).unwrap();
    let waiting = tokio::spawn(async move { admit(&gate, "busy").await.map(|_| ()).map_err(|e| e.0) });
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    drop(a);
    assert_eq!(waiting.await.unwrap(), Ok(()));
    let full = OnceLock::new();
    let _held = (
        admit(&full, "busy").await.map_err(|e| e.0).unwrap(),
        admit(&full, "busy").await.map_err(|e| e.0).unwrap(),
    );
    assert_eq!(admit(&full, "busy").await.err().map(|e| e.0), Some("busy".into()));
    drop(b);
}
#[test]
fn busy_refusals_answer_service_unavailable_so_the_browser_does_not_log_a_bad_request() {
    use axum::response::IntoResponse;
    let status = |m: &str| ApiError(m.into()).into_response().status();
    assert_eq!(
        status("Other collection queries are running. Retry in a moment."),
        axum::http::StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(status("Invalid cursor"), axum::http::StatusCode::BAD_REQUEST);
}
fn read(c: &Connection, roots: &Roots, q: &Query, before: Option<&str>) -> Value {
    page(c, roots, q, before).unwrap_or_else(|e| panic!("{}", e.0))
}
#[test]
fn filtering_and_counts_cover_the_whole_collection_and_cursors_bind_view_and_sources() {
    let temp = tempfile::tempdir().unwrap();
    let db = crate::db::open(&temp.path().join("library.sqlite")).unwrap();
    let c = db.lock().unwrap();
    for i in 0..125 {
        c.execute("INSERT INTO works(id,title,original_title,tags,status,developer,released) VALUES(?1,?2,'原題',?3,?4,'Key','2004-04-28')",params![format!("w{i:03}"),format!("Title {i}"),if i%2==0 {"[\"Drama\",\"Ｄｒａｍａ\"]"}else{"[\"Comedy\"]"},if i%2==0 {"backlog"}else{"completed"}]).unwrap();
    }
    c.execute("UPDATE works SET aliases='[\"OnlyFirstWork\"]' WHERE id='w000'", []).unwrap();
    c.execute("UPDATE works SET personal_rating=85,favorite=1 WHERE id='w001'", []).unwrap();
    let roots = Roots::new();
    let q = Query::default();
    let first = read(&c, &roots, &q, None);
    assert_eq!(first["total"], 125);
    assert_eq!(first["filtered"], 125);
    assert_eq!(first["items"].as_array().unwrap().len(), 60);
    assert_eq!(first["tag_counts"]["value:drama"], 63);
    assert_eq!(first["status_counts"]["completed"], 62);
    assert_eq!(first["studio_counts"]["value:key"], 125);
    assert_eq!(first["year_counts"]["value:2004"], 125);
    assert_eq!(first["rating_counts"]["9"], 1);
    assert_eq!(first["favorite_count"], 1);
    let second = read(&c, &roots, &q, first["next"].as_str());
    let third = read(&c, &roots, &q, second["next"].as_str());
    assert_eq!(third["items"].as_array().unwrap().len(), 5);
    assert!(third["next"].is_null());
    let ids = [&first, &second, &third]
        .iter()
        .flat_map(|p| p["items"].as_array().unwrap())
        .map(|w| w["id"].as_str().unwrap())
        .collect::<BTreeSet<_>>();
    assert_eq!(ids.len(), 125);
    let mut filtered = q.clone();
    filtered.query = "OnlyFirstWork".into();
    let found = read(&c, &roots, &filtered, None);
    assert_eq!(found["items"][0]["id"], "w000");
    assert_eq!(found["total"], 125);
    assert_eq!(found["filtered"], 1);
    assert_eq!(found["tag_counts"], first["tag_counts"]);
    filtered.query.clear();
    filtered.filters.tags = vec!["value:drama".into()];
    let selected = read(&c, &roots, &filtered, None);
    assert_eq!(selected["filtered"], 63);
    assert_eq!(read(&c, &roots, &filtered, selected["next"].as_str())["items"].as_array().unwrap().len(), 3);
    let selection = Selection {
        query: filtered.clone(),
        view_token: selected["view_token"].as_str().unwrap().into(),
        ids: None,
    };
    assert_eq!(
        members(&c, &roots, &selection).unwrap_or_else(|e| panic!("{}", e.0))["members"]
            .as_array()
            .unwrap()
            .len(),
        63
    );
    let selection = Selection { ids: Some(vec!["w124".into(), "w064".into(), "w004".into()]), ..selection };
    let resolved = members(&c, &roots, &selection).unwrap_or_else(|e| panic!("{}", e.0));
    assert_eq!(resolved["members"][0]["work_key"], "local:w124");
    assert_eq!(resolved["members"][2]["work_key"], "local:w004");
    assert!(page(&c, &roots, &filtered, first["next"].as_str()).is_err());
    assert!(page(&c, &Roots::from([("new".into(), false)]), &q, first["next"].as_str()).is_err());
    // Opening a work page caches VNDB exploration data; that must not break someone paging through Collection.
    c.execute("INSERT INTO settings(key,value) VALUES('exploration.work.v1','{}')", []).unwrap();
    // A reconciliation scan re-observes files and bumps work revisions without changing the collection.
    c.execute("UPDATE works SET revision=revision+1", []).unwrap();
    assert_eq!(read(&c, &roots, &q, first["next"].as_str())["offset"], 60);
    assert!(members(&c, &roots, &selection).is_ok());
    c.execute("UPDATE works SET title='New title' WHERE id='w000'", []).unwrap();
    assert!(page(&c, &roots, &q, first["next"].as_str()).is_err());
    assert!(members(&c, &roots, &selection).is_err());
}
#[test]
fn shared_languages_multi_copy_availability_and_merged_custom_tags_keep_identity() {
    let temp = tempfile::tempdir().unwrap();
    let db = crate::db::open(&temp.path().join("library.sqlite")).unwrap();
    let c = db.lock().unwrap();
    c.execute_batch("INSERT INTO works(id,title,original_title,tags) VALUES('a','A','','[\"Drama\"]'),('b','B','','[]'),('old','Old','','[]'),('none','None','','[]'); UPDATE works SET merged_into='b' WHERE id='old';
    INSERT INTO custom_tags(id,name,name_key) VALUES('personal','Drama','drama'); INSERT INTO custom_tag_works VALUES('personal','old');
    INSERT INTO roots(id,path,label) VALUES('online','generated-online','Online'),('offline','generated-offline','Offline');
    INSERT INTO releases(id,label,languages) VALUES('shared','Shared','[\" JA \",\"en\",\"ja\"]'); INSERT INTO work_releases VALUES('a','shared'),('b','shared');
    INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES('good','online','good','Good','archive'),('bad','offline','bad','Bad','archive');
    INSERT INTO resource_bindings(resource_id,work_id,role) VALUES('good','a','main'),('good','b','patch'),('bad','a','main');
    INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job,availability) VALUES('f1','online','good','good',1,'1','zip','fixture','present'),('f2','offline','bad','bad',1,'1','zip','fixture','missing'); INSERT INTO resource_files VALUES('good','f1'),('bad','f2');").unwrap();
    let roots = Roots::from([("online".into(), true), ("offline".into(), false)]);
    let mut q = Query::default();
    let p = read(&c, &roots, &q, None);
    assert_eq!(p["total"], 3);
    assert_eq!(p["tag_counts"]["custom:personal"], 1);
    assert_eq!(p["tag_counts"]["value:drama"], 1);
    for state in ["available", "offline", "missing"] {
        q.filters.availability = state.into();
        let p = read(&c, &roots, &q, None);
        assert!(p["items"].as_array().unwrap().iter().any(|w| w["id"] == "a"));
    }
    q.filters.availability = "no_resources".into();
    assert_eq!(read(&c, &roots, &q, None)["items"][0]["id"], "none");
    q.filters.availability.clear();
    q.filters.language = "value:ja".into();
    assert_eq!(read(&c, &roots, &q, None)["filtered"], 2);
    q.filters.tags = vec!["custom:personal".into()];
    assert_eq!(read(&c, &roots, &q, None)["items"][0]["id"], "b");
    q.filters.tags = vec!["value:drama".into()];
    assert_eq!(read(&c, &roots, &q, None)["items"][0]["id"], "a");
    c.execute("UPDATE files SET availability='legacy-unknown' WHERE id='f1'", []).unwrap();
    q.filters.tags.clear();
    q.filters.availability = "available".into();
    assert_eq!(read(&c, &roots, &q, None)["filtered"], 0);
    q.filters.availability = "unknown".into();
    assert_eq!(read(&c, &roots, &q, None)["filtered"], 2);
}
#[test]
fn natural_locale_sort_and_original_title_mode_are_deterministic() {
    let temp = tempfile::tempdir().unwrap();
    let db = crate::db::open(&temp.path().join("library.sqlite")).unwrap();
    let c = db.lock().unwrap();
    c.execute_batch("INSERT INTO works(id,title,original_title,released) VALUES('one','Episode 10','Episode 2',''),('two','Episode 2','Episode 10','2001'),('three','Café','Z','2002');").unwrap();
    let mut q = Query::default();
    q.sort = "title".into();
    let roots = Roots::new();
    let ids = |p: Value| {
        p["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| w["id"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(read(&c, &roots, &q, None)), ["three", "two", "one"]);
    q.title_mode = "original".into();
    assert_eq!(ids(read(&c, &roots, &q, None)), ["one", "two", "three"]);
    q.sort = "oldest".into();
    assert_eq!(ids(read(&c, &roots, &q, None)), ["two", "three", "one"]);
    q.sort = "newest".into();
    assert_eq!(ids(read(&c, &roots, &q, None)), ["three", "two", "one"]);
    c.execute(
        "UPDATE works SET personal_rating=CASE id WHEN 'one' THEN 70 WHEN 'three' THEN 90 ELSE NULL END",
        [],
    )
    .unwrap();
    q.sort = "rating".into();
    assert_eq!(ids(read(&c, &roots, &q, None)), ["three", "one", "two"]);
    q.locale = "not a locale".into();
    assert!(page(&c, &roots, &q, None).is_err());
}
#[test]
fn first_status_date_is_recorded_once_and_drives_status_and_release_sorts() {
    let temp = tempfile::tempdir().unwrap();
    let db = crate::db::open(&temp.path().join("library.sqlite")).unwrap();
    let c = db.lock().unwrap();
    // 'legacy' stands for a work that had a status before schema 54: no recorded date.
    c.execute_batch("INSERT INTO works(id,title,original_title,released) VALUES('legacy','Legacy','','2001-05-01'),('first','First','','2010'),('second','Second','','2010-03-04'),('later','Later','',''),('plain','Plain','','TBA');
     UPDATE works SET status='playing' WHERE id='legacy'; UPDATE works SET status_since=NULL WHERE id='legacy';
     UPDATE works SET status='backlog' WHERE id IN ('first','second');").unwrap();
    let since = |id: &str| {
        c.query_row("SELECT status_since FROM works WHERE id=?1", [id], |r| r.get::<_, Option<i64>>(0))
            .unwrap()
    };
    assert!(since("first").is_some());
    assert_eq!(since("plain"), None);
    c.execute_batch("UPDATE works SET status_since=100 WHERE id='first'; UPDATE works SET status_since=200 WHERE id='second';").unwrap();
    // Later changes, clearing and re-setting keep the first date; a legacy work is never back-dated.
    c.execute_batch("UPDATE works SET status='completed' WHERE id='first'; UPDATE works SET status='none' WHERE id='second'; UPDATE works SET status='dropped' WHERE id='second'; UPDATE works SET status='completed' WHERE id='legacy';").unwrap();
    assert_eq!((since("first"), since("second"), since("legacy")), (Some(100), Some(200), None));
    c.execute(
        "INSERT INTO works(id,title,original_title,status) VALUES('imported','Imported','','on_hold')",
        [],
    )
    .unwrap();
    assert!(since("imported").unwrap() > 200);
    let roots = Roots::new();
    let ids = |q: &Query| {
        read(&c, &roots, q, None)["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| w["id"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    let mut q = Query::default();
    q.sort = "status_changed".into();
    // Dated works newest first, then undated ones in reverse collection order (rowid).
    assert_eq!(ids(&q), ["imported", "second", "first", "plain", "later", "legacy"]);
    assert_eq!(read(&c, &roots, &q, None)["items"][2]["status_since"], 100);
    q.sort = "released".into();
    assert_eq!(ids(&q), ["second", "first", "legacy", "imported", "later", "plain"]);
    q.sort = "newest".into();
    assert_eq!(ids(&q), ["second", "first", "legacy", "imported", "later", "plain"]);
    q.sort = "oldest".into();
    assert_eq!(ids(&q), ["legacy", "first", "second", "imported", "later", "plain"]);
    q.sort = "bogus".into();
    assert!(page(&c, &roots, &q, None).is_err());
}
#[test]
fn newest_and_oldest_sort_by_full_release_date_with_normalization() {
    let temp = tempfile::tempdir().unwrap();
    let db = crate::db::open(&temp.path().join("library.sqlite")).unwrap();
    let c = db.lock().unwrap();
    // Titles intentionally run opposite to release dates within 2024 so year-only sorting would scramble them.
    c.execute_batch(
        "INSERT INTO works(id,title,original_title,released) VALUES
        ('jan','Zeta','','2024-01-26'),
        ('may','Delta','',' 2024-5-1 '),
        ('oct','Charlie','','2024/10/02'),
        ('nov_early','Bravo','','2024-11-05'),
        ('nov_late','Alpha','','2024-11-28'),
        ('year_only','Omega','','2024'),
        ('month_only','Sigma','','2024-11'),
        ('tba','Aa Undated','','TBA'),
        ('empty','Ab Empty','','');",
    )
    .unwrap();
    let roots = Roots::new();
    let ids = |sort: &str| {
        let mut q = Query::default();
        q.sort = sort.into();
        read(&c, &roots, &q, None)["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| w["id"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(
        ids("newest"),
        ["nov_late", "nov_early", "month_only", "oct", "may", "jan", "year_only", "tba", "empty"]
    );
    assert_eq!(
        ids("released"),
        ["nov_late", "nov_early", "month_only", "oct", "may", "jan", "year_only", "tba", "empty"]
    );
    assert_eq!(
        ids("oldest"),
        ["year_only", "jan", "may", "oct", "month_only", "nov_early", "nov_late", "tba", "empty"]
    );
}
#[test]
fn cache_keeps_only_identities_and_cancelled_reads_never_publish_partial_views() {
    let temp = tempfile::tempdir().unwrap();
    let db = crate::db::open(&temp.path().join("library.sqlite")).unwrap();
    let c = db.lock().unwrap();
    for i in 0..125 {
        c.execute("INSERT INTO works(id,title,original_title,description) VALUES(?1,'Generated','','Large description must not be cached')",[format!("w{i}")]).unwrap();
    }
    let roots = Roots::new();
    let q = Query::default();
    let instance = crate::db::id();
    let first = page_cached(&c, &roots, &q, None, None, Some(&instance), &|| false)
        .unwrap_or_else(|e| panic!("{}", e.0));
    let key = format!("{instance}:{}", first["view_token"].as_str().unwrap());
    let view = cached(&key).unwrap();
    assert_eq!(view.ids.len(), 125);
    assert!(view.metadata.get("items").is_none());
    assert!(!view.metadata.to_string().contains("Large description"));
    let second = page_cached(&c, &roots, &q, first["next"].as_str(), None, Some(&instance), &|| false)
        .unwrap_or_else(|e| panic!("{}", e.0));
    assert_eq!(second["offset"], 60);
    assert_eq!(second["items"].as_array().unwrap().len(), 60);
    assert!(page_cached(&c, &roots, &q, first["next"].as_str(), None, Some(&instance), &|| true).is_err());
    let fresh = crate::db::id();
    let checks = std::cell::Cell::new(0);
    assert!(page_cached(&c, &roots, &q, None, None, Some(&fresh), &|| {
        checks.set(checks.get() + 1);
        checks.get() > 10
    })
    .is_err());
    assert!(cached(&format!("{fresh}:{}", first["view_token"].as_str().unwrap())).is_none());
    c.execute("UPDATE works SET title='Changed' WHERE id='w0'", []).unwrap();
    assert!(page_cached(&c, &roots, &q, first["next"].as_str(), None, Some(&instance), &|| false).is_err());
}
#[test]
fn configurable_page_size_supports_up_to_200_and_binds_cursor_limit() {
    let temp = tempfile::tempdir().unwrap();
    let db = crate::db::open(&temp.path().join("library.sqlite")).unwrap();
    let c = db.lock().unwrap();
    for i in 0..210 {
        c.execute(
            "INSERT INTO works(id,title,original_title) VALUES(?1,?2,'')",
            params![format!("w{i:03}"), format!("Title {i:03}")],
        )
        .unwrap();
    }
    let roots = Roots::new();
    let q = Query::default();
    let p1 =
        page_cached(&c, &roots, &q, None, Some(100), None, &|| false).unwrap_or_else(|e| panic!("{}", e.0));
    assert_eq!(p1["items"].as_array().unwrap().len(), 100);
    let p2 = page_cached(&c, &roots, &q, p1["next"].as_str(), Some(100), None, &|| false)
        .unwrap_or_else(|e| panic!("{}", e.0));
    assert_eq!(p2["offset"], 100);
    assert_eq!(p2["items"].as_array().unwrap().len(), 100);
    let p3 = page_cached(&c, &roots, &q, p2["next"].as_str(), Some(100), None, &|| false)
        .unwrap_or_else(|e| panic!("{}", e.0));
    assert_eq!(p3["offset"], 200);
    assert_eq!(p3["items"].as_array().unwrap().len(), 10);
    assert!(p3["next"].is_null());
    // Cursor from limit=100 must not be reused with limit=150.
    assert!(page_cached(&c, &roots, &q, p1["next"].as_str(), Some(150), None, &|| false).is_err());
    let p200 =
        page_cached(&c, &roots, &q, None, Some(200), None, &|| false).unwrap_or_else(|e| panic!("{}", e.0));
    assert_eq!(p200["items"].as_array().unwrap().len(), 200);
    assert!(page_cached(&c, &roots, &q, None, Some(0), None, &|| false).is_err());
    assert!(page_cached(&c, &roots, &q, None, Some(201), None, &|| false).is_err());
}
#[tokio::test]
async fn http_readonly_pages_and_owner_selection_enforce_scope_without_catalog_writes() {
    let temp = tempfile::tempdir().unwrap();
    let app = crate::initialize(temp.path().join("state")).unwrap();
    crate::access::setup(&app.db, "Generated collection test password", false).unwrap();
    {
        let c = app.db.lock().unwrap();
        for i in 0..61 {
            c.execute(
                "INSERT INTO works(id,title,original_title) VALUES(?1,?2,'')",
                params![format!("http-{i}"), format!("Title {i}")],
            )
            .unwrap();
        }
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server_app = app.clone();
    let server = tokio::spawn(async move { axum::serve(listener, crate::router(server_app)).await.unwrap() });
    let client = reqwest::Client::new();
    assert_eq!(
        client.get(format!("{base}/api/collection")).send().await.unwrap().status(),
        reqwest::StatusCode::UNAUTHORIZED
    );
    let login = crate::access::paired_web(axum::extract::State(app.clone())).await.map_err(|e| e.0).unwrap();
    let raw = login.headers()["set-cookie"].to_str().unwrap().to_owned();
    let cookie = raw.split(';').next().unwrap();
    let first: Value = client
        .get(format!("{base}/api/collection"))
        .header("Cookie", cookie)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(first["items"].as_array().unwrap().len(), 60);
    assert_eq!(first["filtered"], 61);
    let selection = json!({"query":Query::default(),"view_token":first["view_token"],"ids":null});
    assert_eq!(
        client
            .post(format!("{base}/api/collection/selection"))
            .header("Cookie", cookie)
            .json(&selection)
            .send()
            .await
            .unwrap()
            .status(),
        reqwest::StatusCode::FORBIDDEN
    );
    let result: Value = client
        .post(format!("{base}/api/collection/selection"))
        .bearer_auth(&app.token)
        .json(&selection)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(result["members"].as_array().unwrap().len(), 61);
    assert_eq!(
        app.db
            .lock()
            .unwrap()
            .query_row("SELECT revision FROM smart_catalog_state", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        first["revision"].as_i64().unwrap()
    );
    let second: Value = client
        .get(format!("{base}/api/collection"))
        .query(&[("before", first["next"].as_str().unwrap())])
        .header("Cookie", cookie)
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
    app.db.lock().unwrap().execute("UPDATE works SET title='Changed' WHERE id='http-0'", []).unwrap();
    assert_eq!(
        client
            .post(format!("{base}/api/collection/selection"))
            .bearer_auth(&app.token)
            .json(&selection)
            .send()
            .await
            .unwrap()
            .status(),
        reqwest::StatusCode::BAD_REQUEST
    );
    server.abort();
    let _ = server.await;
}
