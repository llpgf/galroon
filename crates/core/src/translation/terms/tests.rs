use super::*;

fn collection() -> (tempfile::TempDir, App, HeaderMap) {
    let t = tempfile::tempdir().unwrap();
    let app = crate::initialize(t.path().join("state")).unwrap();
    app.db
        .lock()
        .unwrap()
        .execute_batch(
            r#"INSERT INTO works(id,title,original_title,tags) VALUES('w1','A','A','["Drama","Brand New Tag","校园","Lolicon"]');
            INSERT INTO settings(key,value) VALUES('vndb.term.g99999','{"name":"Brand New Tag"}'),
            ('vndb.term.i99999','{"name":"Brand New Trait","group":"Hair"}'),('vndb.term.i1','{"name":"Hair"}');"#,
        )
        .unwrap();
    let mut owner = HeaderMap::new();
    owner.insert("authorization", format!("Bearer {}", app.token).parse().unwrap());
    (t, app, owner)
}
async fn names(app: &App, owner: &HeaderMap, lang: &str) -> Value {
    get(State(app.clone()), owner.clone(), Query(Language { lang: lang.into() }))
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0
}
async fn listed(app: &App, owner: &HeaderMap) -> Value {
    list(State(app.clone()), owner.clone(), Query(Language { lang: "zh-TW".into() }))
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0
}
async fn name_it(app: &App, owner: &HeaderMap, term: &str, text: Option<&str>) -> Result<(), String> {
    let change = Change { lang: "zh-TW".into(), term: term.into(), text: text.map(Into::into) };
    save(State(app.clone()), owner.clone(), Json(change)).await.map(|_| ()).map_err(|e| e.0)
}
fn entry<'a>(list: &'a Value, name: &str) -> &'a Value {
    list["items"].as_array().unwrap().iter().find(|item| item["name"] == name).unwrap()
}

#[test]
fn every_tag_and_trait_has_a_name_in_each_language() {
    let mut ids = HashSet::new();
    for line in TABLE.lines() {
        let cells: Vec<_> = line.split('\t').collect();
        assert_eq!(cells.len(), 5, "{line}");
        assert!(valid_term(cells[0]) && ids.insert(cells[0]), "{line}");
        assert!(cells[2..].iter().all(|name| valid_name(name) == Some(*name)), "{line}");
    }
    assert_eq!(ids.iter().filter(|id| id.starts_with('g')).count(), 3020);
    assert_eq!(ids.iter().filter(|id| id.starts_with('i')).count(), 3338);
}
#[tokio::test]
async fn an_own_name_goes_first_and_the_service_only_fills_gaps() {
    let (_t, app, owner) = collection();
    let before = listed(&app, &owner).await;
    assert_eq!(before["missing"], 2, "{before}");
    let drama = entry(&before, "Drama").clone();
    assert_eq!(drama["source"], "built_in");
    assert_eq!(entry(&before, "校园")["kept"], true);
    assert_eq!(entry(&before, "Lolicon")["source"], "built_in");
    let term = drama["term"].as_str().unwrap();
    name_it(&app, &owner, term, Some(" 我的劇情 ")).await.unwrap();
    app.db
        .lock()
        .unwrap()
        .execute("INSERT INTO term_names VALUES('g99999','zh-TW','服務譯名',0,1)", [])
        .unwrap();
    let now = names(&app, &owner, "zh-TW").await;
    assert_eq!(now["tags"]["Drama"], "我的劇情");
    assert_eq!(now["tags"]["Brand New Tag"], "服務譯名");
    assert_ne!(names(&app, &owner, "zh-CN").await["tags"]["Drama"], "我的劇情");
    assert_eq!(entry(&listed(&app, &owner).await, "Brand New Tag")["source"], "service");
    name_it(&app, &owner, term, None).await.unwrap();
    assert_eq!(names(&app, &owner, "zh-TW").await["tags"]["Drama"], drama["built_in"]);
    for wrong in ["", "  ", "a\nb"] {
        assert!(name_it(&app, &owner, term, Some(wrong)).await.is_err());
    }
    assert!(name_it(&app, &owner, "x1", Some("名")).await.is_err());
    assert!(name_it(&app, &HeaderMap::new(), term, Some("名")).await.is_err());
}
#[test]
fn an_answer_gives_only_names_that_were_asked_for() {
    let (_t, app, _) = collection();
    let mut asked = entries(&app.db.lock().unwrap(), "zh-TW").unwrap();
    asked.retain(|entry| entry.text.is_none() && !entry.kept);
    assert_eq!(asked.iter().map(|entry| entry.term.as_str()).collect::<Vec<_>>(), ["g99999", "i99999"]);
    let text = "Here:\n```json\n{\"g99999\":\"新標籤\",\"g1\":\"別的\",\"i99999\":\"\"}\n```";
    assert_eq!(answered(text, &asked).unwrap(), [("g99999".to_owned(), "新標籤".to_owned())]);
    assert!(answered("no", &asked).is_err() && answered("}{", &asked).is_err());
}
#[tokio::test(flavor = "multi_thread")]
async fn the_translation_service_is_asked_for_what_is_missing() {
    use axum::{routing::post, Router};
    let (_t, app, owner) = collection();
    let go = || fill(State(app.clone()), owner.clone(), Json(Language { lang: "zh-TW".into() }));
    let service = Router::new().route(
        "/v1/chat/completions",
        post(|Json(body): Json<Value>| async move {
            let question = body["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap();
            let asked: Vec<Value> = serde_json::from_str(question).unwrap();
            let names: serde_json::Map<_, _> = asked
                .iter()
                .map(|one| (one["id"].as_str().unwrap().to_owned(), json!(format!("譯{}", asked.len()))))
                .collect();
            Json(json!({"id":"1","object":"chat.completion","model":"m","choices":[{"index":0,"message":{"role":"assistant","content":json!(names).to_string()},"finish_reason":"stop"}]}))
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}/v1/", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
    save_settings(
        &app.device_dir,
        &StoredSettings { base_url, model: "m".into(), ..StoredSettings::default() },
    )
    .unwrap();
    assert_eq!(go().await.map_err(|e| e.0).unwrap().0["total"], 2);
    for _ in 0..100 {
        if !app.translation_batch.snapshot().running {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let done = app.translation_batch.snapshot();
    assert_eq!((done.running, done.translated, done.failed), (false, 2, 0), "{:?}", done.last_error);
    let now = names(&app, &owner, "zh-TW").await;
    assert_eq!((&now["tags"]["Brand New Tag"], &now["traits"]["i99999"]), (&json!("譯2"), &json!("譯2")));
    assert_eq!(listed(&app, &owner).await["missing"], 0);
    assert_eq!(go().await.map_err(|e| e.0).unwrap().0["total"], 0);
    server.abort();
}
