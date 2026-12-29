//! What a stranger, a thief and the owner get from outside.
use super::*;
use crate::{access, second_factor, App, Transport};
use axum::{
    body::{to_bytes, Body},
    http::{Request, StatusCode},
    response::Response,
};
use serde_json::{json, Value};
use tower::ServiceExt;
const PASSWORD: &str = "Password from outside fixture";
const HOST: &str = "nas.example.ts.net";
fn fixture() -> (tempfile::TempDir, App) {
    let t = tempfile::tempdir().unwrap();
    let mut app = crate::initialize(t.path().join("state")).unwrap();
    app.network = Some(crate::network::NetworkSettings::for_test("192.168.1.1".parse().unwrap(), 14830));
    app.remote = std::sync::Arc::new(Remote::for_test(HOST, Via::Tailscale));
    access::setup(&app.db, PASSWORD, false).unwrap();
    second_factor::enable_for_test(&mut app.db.lock().unwrap());
    (t, app)
}
/// A request as the program in front would hand it over.
struct Ask<'a> {
    transport: Transport,
    method: &'a str,
    path: &'a str,
    headers: Vec<(&'a str, String)>,
    body: Value,
}
fn ask<'a>(method: &'a str, path: &'a str) -> Ask<'a> {
    let headers = vec![
        ("host", HOST.into()),
        ("origin", format!("https://{HOST}")),
        ("x-forwarded-proto", "https".into()),
        ("x-forwarded-for", "203.0.113.7".into()),
        ("content-type", "application/json".into()),
    ];
    Ask { transport: Transport::Remote, method, path, headers, body: json!({}) }
}
impl<'a> Ask<'a> {
    fn with(mut self, name: &'a str, value: impl Into<String>) -> Self {
        self.headers.retain(|(n, _)| *n != name);
        self.headers.push((name, value.into()));
        self
    }
    fn without(mut self, name: &str) -> Self {
        self.headers.retain(|(n, _)| *n != name);
        self
    }
    fn json(mut self, body: Value) -> Self {
        self.body = body;
        self
    }
    /// The same browser at home, on the ordinary listeners.
    fn at_home(mut self, transport: Transport) -> Self {
        self.transport = transport;
        let host = if transport == Transport::Lan { "nas.local" } else { "localhost" };
        let scheme = if transport == Transport::Lan { "https" } else { "http" };
        self.without("x-forwarded-proto")
            .without("x-forwarded-for")
            .with("host", host)
            .with("origin", format!("{scheme}://{host}"))
    }
    async fn send(self, app: &App) -> Response {
        let mut request = Request::builder().method(self.method).uri(self.path).extension(
            axum::extract::ConnectInfo(crate::lan_tls::PeerAddr("192.168.1.2:40000".parse().unwrap())),
        );
        for (name, value) in self.headers {
            request = request.header(name, value);
        }
        let body = if self.method == "GET" { Body::empty() } else { Body::from(self.body.to_string()) };
        crate::router_for(app.clone(), self.transport).oneshot(request.body(body).unwrap()).await.unwrap()
    }
    async fn status(self, app: &App) -> u16 {
        self.send(app).await.status().as_u16()
    }
}
async fn value(response: Response) -> Value {
    serde_json::from_slice(&to_bytes(response.into_body(), 1 << 20).await.unwrap()).unwrap()
}
fn code(app: &App) -> String {
    second_factor::code_for_test(&app.db.lock().unwrap(), crate::db::now())
}
fn sign_in(password: &str, code: &str) -> Ask<'static> {
    ask("POST", "/api/access/login").json(json!({"password":password,"code":code,"name":"Phone"}))
}
fn cookie(response: &Response) -> String {
    let cookie = response.headers()["set-cookie"].to_str().unwrap();
    cookie.split(';').next().unwrap().to_owned()
}
async fn signed_in(app: &App) -> String {
    // The code of this half minute can have been spent by an earlier sign-in of the same test.
    app.db.lock().unwrap().execute("DELETE FROM settings WHERE key='second_factor.used'", []).unwrap();
    let response = sign_in(PASSWORD, &code(app)).send(app).await;
    assert_eq!(response.status(), 200);
    cookie(&response)
}

#[test]
fn settings_are_strict_and_a_damaged_file_only_closes_this_way_in() {
    let t = tempfile::tempdir().unwrap();
    for host in ["nas.example.com", "NAS.Tail1234.ts.net"] {
        Settings::new(host, 14840, Via::Proxy, true).unwrap();
    }
    for host in ["", "nas", "nas.local", "a.localhost", "192.168.1.2", "8.8.8.8", "https://nas.example.com"] {
        assert!(Settings::new(host, 14840, Via::Proxy, true).is_err(), "{host}");
    }
    assert!(Settings::new("nas.example.com", 0, Via::Proxy, true).is_err());
    let device = t.path().join("device");
    fs::create_dir(&device).unwrap();
    let remote = Remote::load(&device);
    assert_eq!(remote.describe()["state"], "closed");
    remote.save(&device, Settings::new("nas.example.com", 14840, Via::Cloudflare, true).unwrap()).unwrap();
    assert_eq!(Remote::load(&device).settings(), remote.settings());
    assert_eq!(remote.describe()["state"], "restart_needed");
    let good = fs::read_to_string(device.join(FILE)).unwrap();
    for bad in ["broken".into(), good.replace("\"version\": 1", "\"version\": 2"), good.replace("nas.", "")] {
        fs::write(device.join(FILE), bad.replace("example.com", "local")).unwrap();
        let app = crate::initialize_with_device(t.path().join("catalog"), &device).unwrap();
        assert!(!app.remote.allows_host("nas.example.com"));
        assert!(app.remote.settings().is_none());
    }
}
#[tokio::test]
async fn nothing_listens_until_it_is_opened_and_a_taken_port_does_not_stop_core() {
    let t = tempfile::tempdir().unwrap();
    let taken = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = taken.local_addr().unwrap().port();
    let mut app = crate::initialize(t.path().join("state")).unwrap();
    let listeners = async |app: &App| {
        let loopback = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        crate::configured_listeners(app, loopback).await.unwrap()
    };
    assert_eq!(listeners(&app).await.len(), 1);
    for (enabled, free, wanted) in [(false, true, 1), (true, false, 1), (true, true, 2)] {
        let port = if free { 0 } else { port };
        let remote = Remote::for_test(HOST, Via::Tailscale);
        {
            let mut settings = remote.settings.lock().unwrap();
            let settings = settings.as_mut().unwrap();
            (settings.enabled, settings.port) = (enabled, port);
        }
        app.remote = std::sync::Arc::new(remote);
        let found = listeners(&app).await;
        assert_eq!(found.len(), wanted, "enabled {enabled}, free {free}");
        if let Some(crate::Listener::Remote(listener)) = found.last() {
            assert!(listener.local_addr().unwrap().ip().is_loopback());
        }
    }
}
#[tokio::test]
async fn a_stranger_sees_a_sign_in_page_and_nothing_about_the_collection() {
    let (_t, app) = fixture();
    let response = ask("GET", "/api/health").send(&app).await;
    for (name, wanted) in [
        ("x-robots-tag", "noindex, nofollow"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("cross-origin-opener-policy", "same-origin"),
        ("cache-control", "no-store"),
    ] {
        assert_eq!(response.headers()[name], wanted);
    }
    assert!(!response.headers().contains_key("strict-transport-security"));
    assert_eq!(value(response).await, json!({"name":"Galroon"}), "no version for strangers");
    let status = value(ask("GET", "/api/access/status").send(&app).await).await;
    assert_eq!(status, json!({"configured":true,"transport":"remote"}));
    // Every other address, whatever its method, asks to sign in first.
    let source = include_str!("lib.rs");
    for route in source.split(".route(").skip(1).filter_map(|r| r.split('"').nth(1)) {
        if matches!(route, "/api/health" | "/api/access/status") || route.contains("/access/login") {
            continue;
        }
        let path = route.replace("{id}", "x").replace("{action}", "x").replace("{work_id}", "x");
        for method in ["GET", "POST", "DELETE"] {
            let response = ask(method, &path).send(&app).await;
            let status = response.status().as_u16();
            let body = to_bytes(response.into_body(), 1 << 16).await.unwrap();
            assert!(
                status == 401 || (route.contains("/access/pair") && status == 403),
                "{method} {route}: {status} {}",
                String::from_utf8_lossy(&body)
            );
        }
    }
}
#[tokio::test]
async fn names_origins_and_plain_http_are_refused() {
    let (_t, app) = fixture();
    for host in ["localhost", "127.0.0.1:14840", "evil.example", "nas.local", "x.nas.example.ts.net"] {
        for path in ["/", "/api/health", "/api/works"] {
            assert_eq!(ask("GET", path).with("host", host).status(&app).await, 403, "{host} {path}");
        }
    }
    assert_eq!(ask("GET", "/api/health").without("host").status(&app).await, 403);
    // A proxy on its own port keeps it in both names.
    let port = format!("{HOST}:8443");
    let there = sign_in(PASSWORD, "").with("host", port.clone()).with("origin", format!("https://{port}"));
    assert_eq!(there.status(&app).await, 400);
    for origin in ["https://evil.example", "http://nas.example.ts.net", "null", "http://localhost:1420"] {
        assert_eq!(sign_in(PASSWORD, &code(&app)).with("origin", origin).status(&app).await, 403);
    }
    assert_eq!(sign_in(PASSWORD, &code(&app)).without("origin").status(&app).await, 403);
    let moved = ask("GET", "/index.html?x=1").with("x-forwarded-proto", "http").send(&app).await;
    assert_eq!(moved.status(), 308);
    assert_eq!(moved.headers()["location"], format!("https://{HOST}/index.html?x=1"));
    assert_eq!(sign_in(PASSWORD, "").with("x-forwarded-proto", "http").status(&app).await, 403);
}
#[tokio::test]
async fn no_bearer_credential_works_from_outside() {
    let (_t, app) = fixture();
    let desktop = "d".repeat(72);
    let hash = {
        use sha2::Digest;
        hex::encode(sha2::Sha256::digest(desktop.as_bytes()))
    };
    app.db
        .lock()
        .unwrap()
        .execute(
            "INSERT INTO sessions(token_hash,role,created,id,name) VALUES(?1,'desktop',0,'d','PC')",
            [hash],
        )
        .unwrap();
    for token in [&app.token, &desktop] {
        for scheme in ["Bearer", "bearer"] {
            let headers = format!("{scheme} {token}");
            for path in ["/", "/api/works", "/api/access/devices", "/api/access/status"] {
                assert_eq!(ask("GET", path).with("authorization", headers.clone()).status(&app).await, 403);
            }
        }
    }
    let at_home = ask("GET", "/api/works").at_home(Transport::Lan);
    assert_eq!(at_home.with("authorization", format!("Bearer {desktop}")).status(&app).await, 200);
}
#[tokio::test]
async fn signing_in_needs_both_the_password_and_an_unused_code() {
    let (_t, app) = fixture();
    let now = code(&app);
    let mut answers = std::collections::BTreeSet::new();
    for (password, code) in
        [("wrong password", now.as_str()), (PASSWORD, ""), (PASSWORD, "000000x"), ("", "")]
    {
        let response = sign_in(password, code).send(&app).await;
        if password.is_empty() {
            assert_ne!(response.status(), 200);
            continue;
        }
        assert_eq!(response.status(), 400);
        assert!(!response.headers().contains_key("set-cookie"));
        answers.insert(value(response).await.to_string());
    }
    assert_eq!(answers.len(), 1, "an answer must not tell which part was wrong: {answers:?}");
    let response = sign_in(PASSWORD, &now).send(&app).await;
    assert_eq!(response.status(), 200);
    let set = response.headers()["set-cookie"].to_str().unwrap().to_owned();
    assert!(set.contains("Path=/api; HttpOnly; SameSite=Strict; Max-Age=1209600; Secure"), "{set}");
    let body = value(response).await;
    assert_eq!(body["role"], "web_owner");
    assert!(body.get("token").is_none());
    assert_eq!(sign_in(PASSWORD, &now).status(&app).await, 400, "a code works once");
    // Pairing would get in without the phone.
    for path in ["/api/access/pair", "/api/access/pair-web"] {
        let response = ask("POST", path).json(json!({"code":"AAAA-AAAA-AAAA"})).send(&app).await;
        assert_eq!(response.status(), 403);
        assert_eq!(value(response).await["code"], "at_home_only");
    }
}
#[tokio::test]
async fn without_a_phone_nobody_signs_in() {
    let (_t, app) = fixture();
    app.db.lock().unwrap().execute("DELETE FROM settings WHERE key LIKE 'second_factor.%'", []).unwrap();
    let response = sign_in(PASSWORD, "123456").send(&app).await;
    assert_eq!(value(response).await["code"], "second_factor_needed");
}
#[tokio::test]
async fn sessions_do_not_move_between_home_and_outside() {
    let (_t, app) = fixture();
    let outside = signed_in(&app).await;
    let mut homes = Vec::new();
    for transport in [Transport::Loopback, Transport::Lan] {
        let response = sign_in(PASSWORD, "").at_home(transport).send(&app).await;
        assert_eq!(response.status(), 200, "home needs no code");
        homes.push(cookie(&response));
        let moved = ask("GET", "/api/works").at_home(transport).with("cookie", outside.clone());
        assert_eq!(moved.status(&app).await, 401);
    }
    for home in homes {
        assert_eq!(ask("GET", "/api/works").with("cookie", home).status(&app).await, 401);
    }
    assert_eq!(ask("GET", "/api/works").with("cookie", outside.clone()).status(&app).await, 200);
    // Changing the password signs out everyone, wherever they are.
    access::setup(&app.db, "Another password entirely", true).unwrap();
    assert_eq!(ask("GET", "/api/works").with("cookie", outside).status(&app).await, 401);
}
#[tokio::test]
async fn guessing_is_slowed_per_visitor_and_never_locks_the_home() {
    let (_t, app) = fixture();
    for _ in 0..10 {
        assert_eq!(sign_in("wrong password", "").status(&app).await, 400);
    }
    assert_eq!(sign_in(PASSWORD, &code(&app)).status(&app).await, 429);
    // What a visitor writes in front of the address the proxy saw changes nothing.
    let forged = sign_in(PASSWORD, "").with("x-forwarded-for", "198.51.100.1, 203.0.113.7");
    assert_eq!(forged.status(&app).await, 429);
    assert_eq!(sign_in("wrong password", "").with("x-forwarded-for", "203.0.113.8").status(&app).await, 400);
    // A hundred real tries can take longer than the minute they are counted in, so the count is set instead.
    let used_up = "UPDATE access_attempts SET count=100,started=?1 WHERE kind='remote:global'";
    assert_eq!(app.db.lock_or_recover().execute(used_up, [crate::db::now()]).unwrap(), 1);
    let anyone = sign_in(PASSWORD, "").with("x-forwarded-for", "192.0.2.1");
    assert_eq!(anyone.status(&app).await, 429, "all of the internet together has a limit too");
    for transport in [Transport::Loopback, Transport::Lan] {
        assert_eq!(sign_in(PASSWORD, "").at_home(transport).status(&app).await, 200, "{transport:?}");
    }
}
#[test]
fn the_visitor_is_whoever_the_program_in_front_saw() {
    let headers = |list: &[(&'static str, &'static str)]| {
        let mut out = HeaderMap::new();
        for (name, value) in list {
            out.append(*name, value.parse().unwrap());
        }
        out
    };
    let ip = |v: &str| v.parse::<IpAddr>().unwrap();
    let tailscale = Remote::for_test(HOST, Via::Tailscale);
    let cloudflare = Remote::for_test(HOST, Via::Cloudflare);
    let both = headers(&[("x-forwarded-for", "10.0.0.1, 203.0.113.9"), ("cf-connecting-ip", "2001:db8::1")]);
    assert_eq!(tailscale.source(&both), ip("203.0.113.9"));
    assert_eq!(cloudflare.source(&both), ip("2001:db8::1"));
    let twice = headers(&[("x-forwarded-for", "1.1.1.1"), ("x-forwarded-for", "203.0.113.4")]);
    assert_eq!(tailscale.source(&twice), ip("203.0.113.4"));
    // Never the computer itself, which has no shared limit.
    for bad in [
        &[][..],
        &[("x-forwarded-for", "127.0.0.1")],
        &[("x-forwarded-for", "::1")],
        &[("x-forwarded-for", "?")],
    ] {
        assert_eq!(tailscale.source(&headers(bad)), UNKNOWN);
    }
}
#[tokio::test]
async fn the_ordinary_loopback_address_refuses_a_tunnel() {
    let (_t, app) = fixture();
    let local = || ask("GET", "/api/access/status").at_home(Transport::Loopback);
    assert_eq!(local().status(&app).await, 200);
    for name in ["x-forwarded-for", "cf-connecting-ip", "x-real-ip", "forwarded", "x-forwarded-host"] {
        assert_eq!(local().with(name, "203.0.113.7").status(&app).await, 403, "{name}");
        let owner = local().with(name, "x").with("authorization", format!("Bearer {}", app.token));
        assert_eq!(owner.status(&app).await, 403, "{name}");
    }
}
/// Each route that changes something is on one of two lists, so whoever adds one has to choose.
#[test]
fn every_change_is_either_allowed_outside_or_kept_at_home() {
    const AT_HOME: &[&str] = &[
        "/api/access/assistants/pairing",
        "/api/access/assistants/{id}/permission",
        "/api/access/assistants/{id}/revoke",
        "/api/access/devices/{id}/permission",
        "/api/access/devices/{id}/revoke",
        "/api/access/login",
        "/api/access/network",
        "/api/access/pair",
        "/api/access/pair-web",
        "/api/access/pairing",
        "/api/access/pairing-codes/{id}/revoke",
        "/api/access/password",
        "/api/access/setup",
        "/api/acquire",
        "/api/artwork/cache",
        "/api/artwork/offline",
        "/api/backups",
        "/api/backups/inspect",
        "/api/backups/run",
        "/api/backups/schedule",
        "/api/backups/{id}",
        "/api/bangumi/connect",
        "/api/bangumi/disconnect",
        "/api/bangumi/favourites/settings",
        "/api/bangumi/settings",
        "/api/context/device",
        "/api/duplicates",
        "/api/files/missing/clear",
        "/api/filing",
        "/api/matching",
        "/api/metadata/defaults",
        "/api/metadata/defaults/preview",
        "/api/plans/organize",
        "/api/plans/{id}/approve",
        "/api/plans/{id}/execute",
        "/api/plans/{id}/tidy",
        "/api/plans/{id}/undo",
        "/api/quarantine",
        "/api/quarantine/{id}/restore",
        "/api/roots",
        "/api/roots/{id}/remap",
        "/api/roots/{id}/remap/preview",
        "/api/roots/{id}/remove",
        "/api/roots/{id}/remove/preview",
        "/api/roots/{id}/watch",
        "/api/setup/restore",
        "/api/setup/restore/inspect",
        "/api/translation/settings",
        "/api/translation/test",
        "/api/updates/apply",
        "/api/updates/check",
        "/api/updates/settings",
        "/api/vndb_sync/connect",
        "/api/vndb_sync/disconnect",
        "/api/vndb_sync/settings",
    ];
    let source = include_str!("lib.rs");
    let changes = crate::re!(r"\b(post|delete|put|patch)\s*\(");
    let mut routes = std::collections::BTreeSet::new();
    for registration in source.split(".route(").skip(1) {
        let handler = registration.split(".fallback_service").next().unwrap();
        if changes.is_match(handler) {
            routes.insert(registration.split('"').nth(1).unwrap());
        }
    }
    let listed: Vec<_> = CHANGES.iter().chain(AT_HOME).copied().collect();
    let unique: std::collections::BTreeSet<_> = listed.iter().copied().collect();
    assert_eq!(listed.len(), unique.len(), "a route is on both lists or twice on one");
    assert_eq!(unique, routes);
    for route in HIDDEN {
        assert!(source.contains(&format!("\"{route}\"")), "{route}");
        assert!(!allowed(&Method::GET, route) && !allowed(&Method::HEAD, route));
    }
    assert!(!allowed(&Method::POST, "/api/a/route/added/later"));
}
#[tokio::test]
async fn outside_edits_the_collection_but_never_files_or_core() {
    let (_t, app) = fixture();
    let cookie = signed_in(&app).await;
    let there = |method, path| ask(method, path).with("cookie", cookie.clone());
    let made = there("POST", "/api/works").json(json!({"title":"Added on the train"})).send(&app).await;
    assert_eq!(made.status(), StatusCode::OK);
    let context = value(there("GET", "/api/context").send(&app).await).await;
    assert_eq!(context["core"]["transport"], "remote");
    for (capability, wanted) in [
        ("edit_catalog", true),
        ("file_operations", false),
        ("acquire_on_core", false),
        ("manage_access", false),
    ] {
        assert_eq!(context["capabilities"][capability], wanted, "{capability}");
    }
    for (method, path) in [
        ("POST", "/api/roots"),
        ("POST", "/api/acquire"),
        ("POST", "/api/plans/organize"),
        ("POST", "/api/plans/p/execute"),
        ("POST", "/api/quarantine"),
        ("POST", "/api/backups"),
        ("GET", "/api/tree"),
        ("GET", "/api/tree/summary"),
        ("GET", "/api/backups"),
        ("DELETE", "/api/backups/b"),
        ("POST", "/api/updates/apply"),
        ("POST", "/api/translation/settings"),
        ("POST", "/api/vndb_sync/connect"),
        ("POST", "/api/access/password"),
        ("POST", "/api/access/network"),
        ("GET", "/api/setup/restore/candidates"),
        ("GET", "/api/access/assistants"),
        ("POST", "/api/access/assistants/pairing"),
        ("POST", "/api/access/assistants/a/permission"),
    ] {
        let response = there(method, path).send(&app).await;
        assert_eq!(response.status(), 403, "{method} {path}");
        assert_eq!(value(response).await["code"], "at_home_only", "{method} {path}");
    }
    for path in
        ["/api/access/devices", "/api/access/pairing-codes", "/api/access/network", "/api/diagnostics"]
    {
        assert_eq!(there("GET", path).status(&app).await, 403, "{path}");
    }
    // Another site cannot act through a signed-in browser.
    let foreign = there("POST", "/api/works").with("origin", "https://evil.example");
    assert_eq!(foreign.status(&app).await, 403);
    assert_eq!(there("GET", "/api/nothing/here").status(&app).await, 404);
}
#[tokio::test]
async fn a_lost_phone_is_signed_out_from_another_browser() {
    let (_t, app) = fixture();
    let lost = signed_in(&app).await;
    let home = cookie(&sign_in(PASSWORD, "").at_home(Transport::Lan).send(&app).await);
    app.db
        .lock()
        .unwrap()
        .execute(
            "INSERT INTO sessions(token_hash,role,created,id,name) VALUES('x','desktop',0,'pc','PC')",
            [],
        )
        .unwrap();
    let at_home = |method, path| ask(method, path).at_home(Transport::Lan).with("cookie", home.clone());
    let list = value(at_home("GET", "/api/access/browsers").send(&app).await).await;
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 2, "programs are not browsers");
    assert_eq!((&list[0]["current"], &list[0]["remote"]), (&json!(true), &json!(false)));
    assert_eq!((&list[1]["name"], &list[1]["remote"]), (&json!("Phone"), &json!(true)));
    for id in ["pc", list[1]["id"].as_str().unwrap()] {
        let path = format!("/api/access/browsers/{id}/revoke");
        let gone = ask("POST", &path).at_home(Transport::Lan).with("cookie", home.clone());
        assert_eq!(gone.status(&app).await, 200);
    }
    assert_eq!(ask("GET", "/api/works").with("cookie", lost).status(&app).await, 401);
    let kept: bool = app
        .db
        .lock()
        .unwrap()
        .query_row("SELECT revoked=0 FROM sessions WHERE id='pc'", [], |r| r.get(0))
        .unwrap();
    assert!(kept, "a browser cannot remove a paired program");
}
#[cfg(unix)]
#[tokio::test]
async fn the_owner_opens_and_closes_it_from_the_core_computer() {
    use crate::owner_cli::{execute, OwnerCommand};
    let t = tempfile::tempdir().unwrap();
    let app = crate::initialize(t.path().join("state")).unwrap();
    access::setup(&app.db, PASSWORD, false).unwrap();
    let open = || OwnerCommand::RemoteSet {
        hostname: HOST.into(),
        via: Via::Tailscale,
        port: 14840,
        enabled: Some(true),
    };
    assert_eq!(execute(&app, OwnerCommand::RemoteShow).await.unwrap()["state"], "closed");
    let refused = execute(&app, open()).await.unwrap_err();
    assert_eq!(refused, crate::say::SECOND_FACTOR_NEEDED.text);
    assert!(app.remote.settings().is_none());
    let started = execute(&app, OwnerCommand::SecondFactorStart).await.unwrap();
    assert!(started["address"].as_str().unwrap().contains(started["key"].as_str().unwrap()));
    second_factor::enable_for_test(&mut app.db.lock().unwrap());
    let state = execute(&app, open()).await.unwrap();
    assert_eq!(state["state"], "restart_needed");
    assert_eq!(state["forward_to"], "http://127.0.0.1:14840");
    assert_eq!(state["second_factor"], true);
    let cookie = signed_in(&app).await;
    assert_eq!(execute(&app, OwnerCommand::RemoteShow).await.unwrap()["signed_in"], 1);
    let closed = execute(&app, OwnerCommand::RemoteOff).await.unwrap();
    assert_eq!((&closed["state"], &closed["signed_in"]), (&json!("closed"), &json!(0)));
    assert_eq!(ask("GET", "/api/health").status(&app).await, 403, "closed at once, without a restart");
    execute(&app, open()).await.unwrap();
    assert_eq!(ask("GET", "/api/works").with("cookie", cookie).status(&app).await, 401);
    drop(app);
    let again = crate::initialize(t.path().join("state")).unwrap();
    assert!(again.remote.settings().unwrap().enabled());
}
