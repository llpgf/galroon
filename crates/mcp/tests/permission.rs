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
    assert_eq!(overview["can_write"], false);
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
    server.abort();
}
