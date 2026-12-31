use super::*;

fn collection() -> (tempfile::TempDir, App, HeaderMap) {
    let t = tempfile::tempdir().unwrap();
    let app = crate::initialize(t.path().join("state")).unwrap();
    app.db
        .lock()
        .unwrap()
        .execute_batch(
            r#"INSERT INTO works(id,title,original_title,tags) VALUES('w1','A','A','["Drama","Brand New Tag","幼なじみ","Lolicon"]');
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
        let (name, translations) = known().terms[cells[0]];
        assert_eq!(name, cells[1]);
        assert_eq!(translations, cells[2..]);
    }
    for id in include_str!("../ero.txt").lines() {
        assert!(ids.contains(id), "missing name for {id}");
    }
}
#[tokio::test]
async fn two_source_ids_with_the_same_label_keep_their_own_names() {
    let (_t, app, owner) = collection();
    app.db
        .lock()
        .unwrap()
        .execute(
            r#"INSERT INTO settings VALUES('vndb.term.g99998','{"name":"Brand New Tag","group":"tech"}')"#,
            [],
        )
        .unwrap();
    name_it(&app, &owner, "g99998", Some("技術譯名")).await.unwrap();
    name_it(&app, &owner, "g99999", Some("題材譯名")).await.unwrap();
    let table = names(&app, &owner, "zh-TW").await;
    assert_eq!(table["tag_ids"]["g99998"], "技術譯名");
    assert_eq!(table["tag_ids"]["g99999"], "題材譯名");
    assert!(table["tags"]["Brand New Tag"].is_null());
}

#[tokio::test]
async fn an_own_name_goes_first_and_the_service_only_fills_gaps() {
    let (_t, app, owner) = collection();
    let before = listed(&app, &owner).await;
    assert_eq!(before["missing"], 2, "{before}");
    let drama = entry(&before, "Drama").clone();
    assert_eq!(drama["source"], "built_in");
    assert_eq!(entry(&before, "幼なじみ")["text"], "青梅竹馬");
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
    let mut asked = entries(&app.db.lock().unwrap(), "zh-TW", &Default::default()).unwrap();
    asked.retain(|entry| entry.text.is_none());
    assert_eq!(asked.iter().map(|entry| entry.term.as_str()).collect::<Vec<_>>(), ["g99999", "i99999"]);
    let text = "Here:\n```json\n{\"g99999\":\"新標籤\",\"g1\":\"別的\",\"i99999\":\"\"}\n```";
    assert_eq!(answered(text, &asked).unwrap(), [("g99999".to_owned(), "新標籤".to_owned())]);
    assert!(answered("no", &asked).is_err() && answered("}{", &asked).is_err());
}
#[tokio::test(flavor = "multi_thread")]
async fn the_translation_service_is_asked_for_what_is_missing() {
    use axum::{routing::post, Router};
    let (_t, app, owner) = collection();
    app.db
        .lock()
        .unwrap()
        .execute_batch(
            r#"
        UPDATE settings SET value='{"name":"制服","group":"Hair"}' WHERE key='vndb.term.i99999';
        INSERT INTO settings(key,value) VALUES ('vndb.term.i99998','{"name":"制服","group":"Clothes"}');
    "#,
        )
        .unwrap();
    let (tx, mut sent) = tokio::sync::mpsc::unbounded_channel();
    let service = Router::new().route(
        "/v1/chat/completions",
        post(move |Json(body): Json<Value>| {
            let tx = tx.clone();
            async move {
                let question =
                    body["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap();
                let asked: Vec<Value> = serde_json::from_str(question).unwrap();
                let ids = asked.iter().map(|one| one["id"].as_str().unwrap().to_owned());
                tx.send(ids.collect::<HashSet<_>>()).unwrap();
                let names: serde_json::Map<_, _> = asked
                    .iter()
                    .filter(|one| asked.len() == 1 || one["id"] != "i99998")
                    .map(|one| (one["id"].as_str().unwrap().to_owned(), json!(format!("譯{}", asked.len()))))
                    .collect();
                let reply = json!({"role":"assistant","content":json!(names).to_string()});
                Json(json!({
                    "id":"1", "object":"chat.completion", "model":"m",
                    "choices":[{"index":0,"message":reply,"finish_reason":"stop"}]
                }))
            }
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
    for lang in LANGUAGES {
        let go = || fill(State(app.clone()), owner.clone(), Json(Language { lang: lang.into() }));
        let gaps = || {
            entries(&app.db.read(), lang, &Default::default())
                .unwrap()
                .into_iter()
                .filter(|e| e.text.is_none())
                .map(|e| e.term)
                .collect::<HashSet<_>>()
        };
        for count in [3, 1] {
            let wanted = gaps();
            assert_eq!(wanted.len(), count);
            if count == 1 && lang == "zh-TW" {
                name_it(&app, &owner, "i99998", Some("手動")).await.unwrap();
                break;
            }
            assert_eq!(go().await.map_err(|e| e.0).unwrap().0["total"], count);
            for _ in 0..100 {
                if !app.translation_batch.snapshot().running {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            let done = app.translation_batch.snapshot();
            assert_eq!(sent.try_recv().unwrap(), wanted);
            assert_eq!(
                (done.running, done.translated, done.failed),
                if count == 3 { (false, 2, 1) } else { (false, 1, 0) },
                "{:?}",
                done.last_error
            );
        }
        assert!(gaps().is_empty());
        assert_eq!(go().await.map_err(|e| e.0).unwrap().0["total"], 0);
        let now = names(&app, &owner, lang).await;
        assert_eq!(now["tags"]["Brand New Tag"], "譯3");
        assert_eq!(now["traits"]["i99999"], "譯3");
        assert_eq!(now["traits"]["i99998"], if lang == "zh-TW" { "手動" } else { "譯1" });
    }
    server.abort();
}

#[test]
fn store_tags_have_both_translations_and_unique_source_names() {
    let mut names = HashSet::new();
    for line in STORE_TAGS.lines() {
        let cells: Vec<_> = line.split('\t').collect();
        assert_eq!(cells.len(), 3, "{line}");
        let name = cells[0].strip_prefix("n:").unwrap();
        assert!(valid_term(cells[0]) && names.insert(name.to_lowercase()), "{line}");
        assert!(cells[1..].iter().all(|name| valid_name(name) == Some(*name)), "{line}");
        assert_eq!(spoken(name).collect::<Vec<_>>(), [cells[1], cells[2], name]);
    }
    let tags = TABLE.lines().filter(|line| line.starts_with('g')).count();
    assert_eq!(known().tags.len(), tags + names.len() + FORMER_TAGS.len());
}

#[tokio::test]
async fn store_and_former_names_keep_their_filter_keys_and_share_edits_by_id() {
    let (_t, app, owner) = collection();
    let old = "Varying Ending Songs";
    let current = "Multiple Ending Songs";
    app.db
        .lock()
        .unwrap()
        .execute_batch(
            r#"
        INSERT INTO settings(key,value) VALUES('vndb.term.g1403','{"name":"Varying Ending Songs"}');
        INSERT INTO works(id,title,original_title,tags) VALUES('w2','B','B',
        '["Multiple Ending Songs","Varying Ending Songs","新しいタグ","陵辱","カジュアル"]');
    "#,
        )
        .unwrap();
    let list = listed(&app, &owner).await;
    assert_eq!(list["items"].as_array().unwrap().iter().filter(|e| e["term"] == "g1403").count(), 1);
    assert!(entry(&list, "新しいタグ")["text"].is_null());
    assert_eq!(list["missing"], 3);
    assert_eq!(entry(&list, "陵辱")["text"], "凌辱");
    assert_eq!(entry(&list, "カジュアル")["text"], "休閒");
    for (lang, friend, songs) in [
        ("zh-TW", "青梅竹馬", "多首片尾曲"),
        ("zh-CN", "青梅竹马", "多首片尾曲"),
        ("ja", "幼なじみ", "ED曲複数"),
    ] {
        let table = names(&app, &owner, lang).await;
        assert_eq!(table["tags"]["幼なじみ"], friend);
        assert_eq!(table["tags"][old], songs);
        assert_eq!(table["tags"][current], songs);
        assert!(spoken(old).any(|n| n == songs));
    }
    name_it(&app, &owner, "g1403", Some("多首ED")).await.unwrap();
    name_it(&app, &owner, "n:幼なじみ", Some("兒時玩伴")).await.unwrap();
    let table = names(&app, &owner, "zh-TW").await;
    let search = saved_tags(&app.db.read()).unwrap();
    for name in [old, current] {
        assert_eq!(table["tags"][name], "多首ED");
        assert_eq!(search[&name.to_lowercase()], ["多首ED"]);
    }
    assert_eq!(table["tags"]["幼なじみ"], "兒時玩伴");
    assert_eq!(search["幼なじみ"], ["兒時玩伴"]);
    name_it(&app, &owner, "g1403", None).await.unwrap();
    name_it(&app, &owner, "n:幼なじみ", None).await.unwrap();
    let table = names(&app, &owner, "zh-TW").await;
    assert_eq!(table["tags"][old], "多首片尾曲");
    assert_eq!(table["tags"]["幼なじみ"], "青梅竹馬");
}

#[tokio::test]
async fn offline_character_terms_are_editable_and_every_missing_name_counts() {
    let (_t, app, owner) = collection();
    let library = crate::artwork_library::Library::open(&app.state_dir).unwrap();
    library.save_profile("collection.v1.character.c1",&json!({"character":{"id":"c1","description":"Original","traits":[{"id":"i99998","name":"Child of Spring","spoiler":0,"group_name":"Role"}]}})).unwrap();
    let list = listed(&app, &owner).await;
    assert_eq!(entry(&list, "Child of Spring")["term"], "i99998");
    assert_eq!(list["missing"], 3);
    let c = app.db.lock().unwrap();
    c.execute_batch("UPDATE works SET description='Revised';
    INSERT INTO translations(target_kind,target_id,target_lang,source_hash,translated_text,provider,model,updated) VALUES('work','w1','zh-TW','old','Old','openai','model',1),('character','c1','zh-TW','old','Old','openai','model',1);").unwrap();
    drop(c);
    let counts = count_translation_targets(&app, "zh-TW").map_err(|e| e.0).unwrap();
    assert_eq!((counts.stale_characters, counts.stale_works), (1, 1));
    assert_eq!((counts.untranslated_characters, counts.untranslated_works), (0, 0));
}
