use super::*;
use axum::body::Body;
use tower::ServiceExt;
fn fixture() -> (tempfile::TempDir, App) {
    let t = tempfile::tempdir().unwrap();
    let app = crate::initialize(t.path().join("data")).unwrap();
    setup(&app.db, "Permission test owner password", false).unwrap();
    (t, app)
}
async fn call(app: &App, method: &str, path: &str, token: &str, value: Option<Value>) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::HOST, "localhost")
        .header(header::AUTHORIZATION, format!("Bearer {token}"));
    if value.is_some() {
        request = request.header(header::CONTENT_TYPE, "application/json");
    }
    let response = crate::router_for(app.clone(), Transport::Loopback)
        .oneshot(request.body(value.map_or(Body::empty(), |v| Body::from(v.to_string()))).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}
fn blocked(result: &(StatusCode, Value)) -> bool {
    result.0 == StatusCode::FORBIDDEN && result.1["code"] == "permission_mode"
}
async fn paired(app: &App, permission: Option<&str>) -> (String, String) {
    let token = app.token.clone();
    let mut request = json!({"name":"AI assistant","role":"desktop"});
    if let Some(p) = permission {
        request["permission"] = json!(p);
    }
    let (status, code) = call(app, "POST", "/api/access/pairing", &token, Some(request)).await;
    assert_eq!(status, StatusCode::OK, "{code}");
    assert_eq!(code["permission"], permission.unwrap_or("bypass"));
    let session = redeem(&app.db, code["code"].as_str().unwrap()).unwrap();
    assert_eq!(session["permission"], permission.unwrap_or("bypass"));
    (session["token"].as_str().unwrap().to_owned(), session["id"].as_str().unwrap().to_owned())
}
fn list_edit(action: Value) -> Value {
    json!({"request_id":db::id(),"revision":0,"edit":action})
}

#[tokio::test]
async fn core_enforces_each_mode_and_the_owner_can_change_it_live() {
    let (_t, app) = fixture();
    let owner = app.token.clone();
    let (token, id) = paired(&app, Some("suggest")).await;
    let pending = call(&app, "GET", "/api/access/pairing-codes", &owner, None).await;
    assert_eq!(pending.1, json!([]));
    let me = call(&app, "GET", "/api/access/me", &token, None).await.1;
    assert_eq!(me["permission"], "suggest");
    assert_eq!(me["can_write"], false);
    assert_eq!(call(&app, "GET", "/api/works", &token, None).await.0, StatusCode::OK);
    assert!(blocked(
        &call(
            &app,
            "POST",
            "/api/works",
            &token,
            Some(json!({"title":"Assistant work","original_title":"Assistant work"}))
        )
        .await
    ));
    assert!(!blocked(
        &call(
            &app,
            "POST",
            "/api/resources/missing/suggestions",
            &token,
            Some(json!({"revision":1,"works":["v1"],"query":"q","rationale":"r"}))
        )
        .await
    ));
    assert!(blocked(
        &call(
            &app,
            "POST",
            "/api/lists/l1",
            &token,
            Some(list_edit(json!({"action":"create","name":"Picks"})))
        )
        .await
    ));

    // The device cannot raise its own mode; only the local owner can.
    let own = format!("/api/access/devices/{id}/permission");
    assert!(blocked(&call(&app, "POST", &own, &token, Some(json!({"permission":"bypass"}))).await));
    assert_eq!(call(&app, "POST", &own, &owner, Some(json!({"permission":"auto"}))).await.0, StatusCode::OK);
    let devices = call(&app, "GET", "/api/access/devices", &owner, None).await.1;
    assert_eq!(
        devices.as_array().unwrap().iter().find(|d| d["id"] == id.as_str()).unwrap()["permission"],
        "auto"
    );

    let created = call(
        &app,
        "POST",
        "/api/works",
        &token,
        Some(json!({"title":"Assistant work","original_title":"Assistant work"})),
    )
    .await;
    assert_eq!(created.0, StatusCode::OK, "{}", created.1);
    assert_eq!(
        call(
            &app,
            "POST",
            "/api/lists/l1",
            &token,
            Some(list_edit(json!({"action":"create","name":"Picks"})))
        )
        .await
        .0,
        StatusCode::OK
    );
    assert!(blocked(
        &call(
            &app,
            "POST",
            "/api/lists/l1",
            &token,
            Some(json!({"request_id":db::id(),"revision":1,"edit":{"action":"delete"}}))
        )
        .await
    ));
    assert!(blocked(&call(&app, "POST", "/api/lists/l1", &token, Some(json!("not an object"))).await));
    for path in [
        "/api/plans/p/approve",
        "/api/plans/p/execute",
        "/api/quarantine",
        "/api/scans",
        "/api/backups/run",
        "/api/updates/apply",
        "/api/access/pairing",
    ] {
        assert!(blocked(&call(&app, "POST", path, &token, Some(json!({}))).await), "{path}");
    }
    assert!(blocked(&call(&app, "DELETE", "/api/backups/b1", &token, None).await));
    assert!(blocked(&call(&app, "POST", &own, &token, Some(json!({"permission":"bypass"}))).await));

    assert_eq!(call(&app, "POST", &own, &owner, Some(json!({"permission":"read"}))).await.0, StatusCode::OK);
    assert!(blocked(
        &call(
            &app,
            "POST",
            "/api/resources/missing/suggestions",
            &token,
            Some(json!({"revision":1,"works":["v1"],"query":"q","rationale":"r"}))
        )
        .await
    ));
    assert_eq!(call(&app, "GET", "/api/works", &token, None).await.0, StatusCode::OK);

    assert_eq!(
        call(&app, "POST", &own, &owner, Some(json!({"permission":"bypass"}))).await.0,
        StatusCode::OK
    );
    let me = call(&app, "GET", "/api/access/me", &token, None).await.1;
    assert_eq!(me["permission"], "bypass");
    assert_eq!(me["can_write"], true);
    assert!(!blocked(&call(&app, "POST", "/api/scans", &token, Some(json!({}))).await));
    // Bypass is today's paired-desktop access, which still excludes owner-only routes.
    assert_eq!(
        call(&app, "POST", &own, &token, Some(json!({"permission":"bypass"}))).await.0,
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn pairing_defaults_and_invalid_modes() {
    let (_t, app) = fixture();
    let owner = app.token.clone();
    // A plain desktop pairing keeps full rights, as before.
    let (_token, id) = paired(&app, None).await;
    assert_eq!(
        call(
            &app,
            "POST",
            "/api/access/pairing",
            &owner,
            Some(json!({"name":"Bad","role":"desktop","permission":"full"}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(
            &app,
            "POST",
            "/api/access/pairing",
            &owner,
            Some(json!({"name":"Browser","role":"web","permission":"auto"}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let browser =
        call(&app, "POST", "/api/access/pairing", &owner, Some(json!({"name":"Browser","role":"web"}))).await;
    assert_eq!(browser.0, StatusCode::OK);
    assert!(browser.1.get("permission").is_none());
    let codes = call(&app, "GET", "/api/access/pairing-codes", &owner, None).await.1;
    assert!(codes[0]["permission"].is_null());
    assert_eq!(
        call(
            &app,
            "POST",
            &format!("/api/access/devices/{id}/permission"),
            &owner,
            Some(json!({"permission":"everything"}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let (web_token, web) =
        redeem_from(&app.db, browser.1["code"].as_str().unwrap(), "web", Ipv4Addr::LOCALHOST.into()).unwrap();
    assert!(!web_token.is_empty());
    assert_eq!(
        call(
            &app,
            "POST",
            &format!("/api/access/devices/{}/permission", web["id"].as_str().unwrap()),
            &owner,
            Some(json!({"permission":"auto"}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let devices = call(&app, "GET", "/api/access/devices", &owner, None).await.1;
    for d in devices.as_array().unwrap() {
        if d["role"] == "desktop" {
            assert_eq!(d["permission"], "bypass");
        } else {
            assert!(d["permission"].is_null());
        }
    }
    let revoked = format!("/api/access/devices/{id}/revoke");
    assert_eq!(call(&app, "POST", &revoked, &owner, Some(json!({}))).await.0, StatusCode::OK);
    assert_eq!(
        call(
            &app,
            "POST",
            &format!("/api/access/devices/{id}/permission"),
            &owner,
            Some(json!({"permission":"read"}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
}

#[test]
fn upgrade_keeps_existing_pairings_at_full_access() {
    let (_t, app) = fixture();
    let code = create_pair(&app.db, "Pending from 0.4.0", "desktop", None).unwrap();
    let (token, _) =
        issue(&app.db.lock().unwrap(), "Paired before permission modes", "desktop", Mode::Bypass, None)
            .unwrap();
    {
        let c = app.db.lock().unwrap();
        c.execute_batch(
            "ALTER TABLE sessions DROP COLUMN permission; ALTER TABLE pairing_codes DROP COLUMN permission;",
        )
        .unwrap();
        migrate(&c, 54).unwrap();
        let modes: Vec<String> = c
            .prepare("SELECT permission FROM sessions")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert!(!modes.is_empty() && modes.iter().all(|m| m == "bypass"));
        assert!(c.execute("UPDATE sessions SET permission='everything'", []).is_err());
    }
    let mut h = HeaderMap::new();
    h.insert(header::AUTHORIZATION, format!("Bearer {token}").parse().unwrap());
    assert_eq!(authenticate(&app, &h).unwrap().permission, Mode::Bypass);
    assert_eq!(redeem(&app.db, code["code"].as_str().unwrap()).unwrap()["permission"], "bypass");
}

fn ids(list: &Value) -> Vec<&str> {
    list.as_array().unwrap().iter().map(|v| v["id"].as_str().unwrap()).collect()
}
#[tokio::test]
async fn the_owner_ticks_what_an_assistant_may_do() {
    let (_t, app) = fixture();
    let owner = app.token.clone();
    let pair = |body: Value| {
        let (app, owner) = (app.clone(), owner.clone());
        async move { call(&app, "POST", "/api/access/assistants/pairing", &owner, Some(body)).await }
    };
    for bad in [
        json!({"name":"A"}),
        json!({"name":"A","permission":"everything"}),
        json!({"name":"A","permission":"custom"}),
        json!({"name":"A","permission":"custom","scopes":["tags","files"]}),
        json!({"name":"A","permission":"custom","scopes":[1]}),
        json!({"name":" ","permission":"read"}),
    ] {
        assert_eq!(pair(bad.clone()).await.0, StatusCode::BAD_REQUEST, "{bad}");
    }
    let (status, code) =
        pair(json!({"name":"Claude","permission":"custom","scopes":["ratings","progress"]})).await;
    assert_eq!(status, StatusCode::OK, "{code}");
    assert_eq!((&code["permission"], &code["scopes"]), (&json!("custom"), &json!(["progress", "ratings"])));
    let list = call(&app, "GET", "/api/access/assistants", &owner, None).await.1;
    assert_eq!(list["configured"], true);
    assert_eq!(list["codes"][0]["scopes"], json!(["progress", "ratings"]));
    assert!(list["codes"][0].get("code").is_none() && list["codes"][0].get("hash").is_none());

    let session = redeem(&app.db, code["code"].as_str().unwrap()).unwrap();
    let (token, id) = (session["token"].as_str().unwrap(), session["id"].as_str().unwrap());
    assert_eq!(session["scopes"], json!(["progress", "ratings"]));
    let me = call(&app, "GET", "/api/access/me", token, None).await.1;
    assert_eq!((&me["permission"], &me["scopes"]), (&json!("custom"), &json!(["progress", "ratings"])));
    let work = app.db.lock().unwrap().query_row(
        "INSERT INTO works(id,title,original_title) VALUES('w','W','W') RETURNING id",
        [],
        |r| r.get::<_, String>(0),
    );
    assert_eq!(work.unwrap(), "w");
    let post = |path: &'static str, body: Value| {
        let (app, token) = (app.clone(), token.to_owned());
        async move { call(&app, "POST", path, &token, Some(body)).await }
    };
    // Status and score are ticked; the title goes through the same route and is not.
    let status = post("/api/works/w", json!({"revision":1,"status":"playing"})).await;
    assert_eq!(status.0, StatusCode::OK, "{}", status.1);
    assert!(blocked(&post("/api/works/w", json!({"revision":2,"title":"Renamed"})).await));
    let rating = post("/api/vndb_sync/rating", json!({"work_id":"w","revision":2,"rating":80})).await;
    assert_eq!(rating.0, StatusCode::OK, "{}", rating.1);
    for path in ["/api/custom-tags", "/api/works", "/api/resources/r/suggestions", "/api/plans/p/execute"] {
        assert!(blocked(&post(path, json!({})).await), "{path}");
    }

    // Changing the ticks counts from the next request; the assistant cannot do it or read who else is paired.
    let own = format!("/api/access/assistants/{id}/permission");
    let tags = json!({"permission":"custom","scopes":["tags"]});
    assert!(blocked(&call(&app, "POST", &own, token, Some(tags.clone())).await));
    assert_eq!(call(&app, "GET", "/api/access/assistants", token, None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(call(&app, "POST", &own, &owner, Some(tags)).await.1["scopes"], json!(["tags"]));
    assert!(blocked(&post("/api/works/w", json!({"revision":3,"status":"completed"})).await));
    let batch = |more: Value| {
        let mut body = json!({"request_id":db::id(),"work_ids":["w"]});
        body.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        post("/api/custom-tags/batch", body)
    };
    let made = batch(json!({"create":["Short"]})).await;
    assert_eq!(made.0, StatusCode::OK, "{}", made.1);
    assert!(blocked(&batch(json!({"remove":[made.1["tags"][0]["id"]]})).await));

    // Full access is still an assistant's, so it stays where the owner can find it.
    let full = call(&app, "POST", &own, &owner, Some(json!({"permission":"bypass"}))).await;
    assert_eq!((full.0, &full.1["scopes"]), (StatusCode::OK, &Value::Null));
    let list = call(&app, "GET", "/api/access/assistants", &owner, None).await.1;
    assert_eq!(ids(&list["assistants"]), [id]);
    let gone = format!("/api/access/assistants/{id}/revoke");
    assert_eq!(call(&app, "POST", &gone, &owner, Some(json!({}))).await.0, StatusCode::OK);
    assert_eq!(call(&app, "GET", "/api/access/me", token, None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(
        call(&app, "POST", &own, &owner, Some(json!({"permission":"read"}))).await.0,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn a_password_browser_at_home_manages_assistants_and_nothing_else() {
    let (_t, app) = fixture();
    let (cookie, _) = login(&app.db, "Permission test owner password", "Mac").unwrap();
    let (_, desktop) = paired(&app, None).await;
    let (_, assistant) = paired(&app, Some("suggest")).await;
    let ask = |method: &'static str, path: String, cookie: String, origin: bool, body: Value| {
        let app = app.clone();
        async move {
            let mut request = Request::builder()
                .method(method)
                .uri(path)
                .header(header::HOST, "localhost")
                .header(header::COOKIE, format!("{}={cookie}", cookie_name(&app)))
                .header(header::CONTENT_TYPE, "application/json");
            if origin {
                request = request.header(header::ORIGIN, "http://localhost");
            }
            let body = if method == "GET" { Body::empty() } else { Body::from(body.to_string()) };
            let response = crate::router_for(app, Transport::Loopback)
                .oneshot(request.body(body).unwrap())
                .await
                .unwrap();
            let status = response.status();
            let bytes = axum::body::to_bytes(response.into_body(), 1 << 20).await.unwrap();
            (status, serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null))
        }
    };
    let list = ask("GET", "/api/access/assistants".into(), cookie.clone(), false, json!({})).await;
    assert_eq!(list.0, StatusCode::OK);
    assert_eq!(ids(&list.1["assistants"]), [assistant.as_str()]);
    let permission = |id: &str| format!("/api/access/assistants/{id}/permission");
    let tags = json!({"permission":"custom","scopes":["tags"]});
    let saved = ask("POST", permission(&assistant), cookie.clone(), true, tags.clone()).await;
    assert_eq!((saved.0, &saved.1["scopes"]), (StatusCode::OK, &json!(["tags"])));
    // Not from another site.
    let forged = ask("POST", permission(&assistant), cookie.clone(), false, tags.clone()).await;
    assert_eq!(forged.0, StatusCode::FORBIDDEN);
    // A paired desktop is not an assistant: it is neither listed, limited nor signed out here.
    assert_eq!(
        ask("POST", permission(&desktop), cookie.clone(), true, tags.clone()).await.0,
        StatusCode::BAD_REQUEST
    );
    ask("POST", format!("/api/access/assistants/{desktop}/revoke"), cookie.clone(), true, json!({})).await;
    let active: i64 = app
        .db
        .lock()
        .unwrap()
        .query_row("SELECT count(*) FROM sessions WHERE id=?1 AND revoked=0", [&desktop], |r| r.get(0))
        .unwrap();
    assert_eq!(active, 1);
    for (method, path) in [
        ("GET", "/api/access/devices"),
        ("POST", "/api/access/pairing"),
        ("POST", "/api/access/devices/x/permission"),
    ] {
        assert_eq!(
            ask(method, path.into(), cookie.clone(), true, json!({"name":"x"})).await.0,
            StatusCode::FORBIDDEN,
            "{path}"
        );
    }
    // A browser that may only look has no business here either.
    let code = create_pair(&app.db, "Tablet", "web", None).unwrap();
    let (reader, _) =
        redeem_from(&app.db, code["code"].as_str().unwrap(), "web", Ipv4Addr::LOCALHOST.into()).unwrap();
    assert_eq!(
        ask("GET", "/api/access/assistants".into(), reader.clone(), false, json!({})).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(ask("POST", permission(&assistant), reader, true, tags).await.0, StatusCode::FORBIDDEN);
}

#[test]
fn schema_59_limited_pairings_become_assistants_and_keep_their_mode() {
    let t = tempfile::tempdir().unwrap();
    let path = t.path().join("library.sqlite");
    drop(db::open(&path).unwrap());
    {
        let c = Connection::open(&path).unwrap();
        c.execute_batch("ALTER TABLE sessions DROP COLUMN scopes; ALTER TABLE sessions DROP COLUMN assistant; ALTER TABLE pairing_codes DROP COLUMN scopes; ALTER TABLE pairing_codes DROP COLUMN assistant;
        INSERT INTO sessions(token_hash,role,created,id,permission) VALUES('a','desktop',0,'limited','auto'),('b','desktop',0,'full','bypass'),('c','web',0,'browser','read');
        INSERT INTO pairing_codes(hash,name,expires,id,permission) VALUES('d','Code',9999999999,'code','suggest'); PRAGMA user_version=59;").unwrap();
    }
    for _ in 0..2 {
        let db = db::open(&path).unwrap();
        let c = db.lock().unwrap();
        let rows = c
            .prepare("SELECT id,permission,scopes,assistant FROM sessions UNION ALL SELECT id,permission,scopes,assistant FROM pairing_codes")
            .unwrap()
            .query_map([], |r| {
                Ok((r.get::<_, String>(0)?, stored_mode(r, 1)?.as_str(), r.get::<_, bool>(3)?))
            })
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        let is = |id: &str, mode, assistant| rows.contains(&(id.to_owned(), mode, assistant));
        assert!(is("limited", "auto", true) && is("full", "bypass", false), "{rows:?}");
        assert!(is("browser", "read", false) && is("code", "suggest", true), "{rows:?}");
    }
}
