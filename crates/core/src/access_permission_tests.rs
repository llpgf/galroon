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
