//! Core enforces the owner's permission mode for an AI assistant pairing, whatever galroon-mcp sends.
use galroon_mcp::{client::Core, tools::Tools};
use serde_json::json;
#[tokio::test]
async fn suggest_mode_blocks_list_edits_and_reports_the_mode() {
    let dir = tempfile::tempdir().unwrap();
    let app = galroon_core::initialize(dir.path().join("state")).unwrap();
    galroon_core::access::setup(&app.db, "Permission test owner password", false).unwrap();
    let owner = app.token.clone();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(galroon_core::serve_listener(app, listener));
    let http = reqwest::Client::new();
    let code: serde_json::Value = http
        .post(format!("{url}/api/access/pairing"))
        .bearer_auth(&owner)
        .json(&json!({"name":"AI assistant","role":"desktop","permission":"suggest"}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    let paired: serde_json::Value = http
        .post(format!("{url}/api/access/pair"))
        .header("Origin", &url)
        .json(&json!({"code":code["code"]}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    let tools = Tools::fixed(Core::new(url.clone(), paired["token"].as_str().unwrap().into(), None).unwrap());
    let overview = tools.call("galroon_overview", &json!({})).await.unwrap();
    assert_eq!(overview["permission"], "suggest");
    assert_eq!(overview["allowed"], json!(["suggest", "plans"]));
    let error = tools.call("create_list", &json!({"name":"Picks"})).await.unwrap_err();
    assert!(error.contains("suggest permission mode"), "{error}");
    http.post(format!("{url}/api/access/devices/{}/permission", paired["id"].as_str().unwrap()))
        .bearer_auth(&owner)
        .json(&json!({"permission":"auto"}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    tools.call("create_list", &json!({"name":"Picks"})).await.unwrap();

    // Every switch in Settings has a tool, and that tool works with that switch alone.
    let allow = |scopes: serde_json::Value| {
        http.post(format!("{url}/api/access/assistants/{}/permission", paired["id"].as_str().unwrap()))
            .bearer_auth(&owner)
            .json(&json!({"permission":"custom","scopes":scopes}))
            .send()
    };
    let refused = |result: Result<serde_json::Value, String>| {
        result.is_err_and(|e| e.contains("permission mode in Galroon, so this change is not allowed"))
    };
    // Nothing here exists, so a call that is let through is answered with some other error.
    let calls = [
        (
            "suggest",
            "suggest_match",
            json!({"resource_id":"r","revision":1,"vndb_ids":["x"],"query":"q","rationale":"r"}),
        ),
        ("plans", "preview_organize", json!({"resource_id":"r","destination":"/nowhere"})),
        ("match", "match_resource", json!({"resource_id":"r","revision":1,"work_id":"w"})),
        ("progress", "update_work", json!({"work_id":"w","revision":1,"status":"none"})),
        ("metadata", "edit_metadata", json!({"work_id":"w","revision":1,"title":"T"})),
        ("lists", "create_list", json!({"name":"Other"})),
        ("tags", "tag_works", json!({"work_ids":["w"],"new_tags":["T"]})),
        ("ratings", "rate_work", json!({"work_id":"w","revision":1,"rating":80})),
        ("favourites", "set_favourite", json!({"entity_id":"s1","favourite":false})),
        ("kinds", "set_resource_kind", json!({"resource_id":"r","revision":1,"work_id":"w","kind":"patch"})),
        ("issues", "update_issue", json!({"issue_id":1,"revision":1,"action":"retry"})),
    ];
    for (scope, _, _) in &calls {
        allow(json!([scope])).await.unwrap().error_for_status().unwrap();
        let overview = tools.call("galroon_overview", &json!({})).await.unwrap();
        assert_eq!(overview["allowed"], json!([scope]));
        for (needs, name, args) in &calls {
            assert_eq!(refused(tools.call(name, args).await), needs != scope, "{name} with only {scope}");
        }
    }
    server.abort();
}
