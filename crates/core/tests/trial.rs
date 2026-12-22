//! What a test build may and may not change, with a real folder next to its sample collection. This is a process of
//! its own because behaving as a test build cannot be undone.
use galroon_core::{acquire, backup, db::Db, plans, scan, trial, App};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};
use tower::ServiceExt;

/// Every path under a folder with its size and time, to notice any change.
fn picture(dir: &Path) -> BTreeMap<PathBuf, (bool, u64, SystemTime)> {
    let mut all = BTreeMap::new();
    let mut folders = vec![dir.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(folder).unwrap() {
            let (path, meta) = entry.map(|e| (e.path(), e.metadata().unwrap())).unwrap();
            if meta.is_dir() {
                folders.push(path.clone());
            }
            all.insert(path, (meta.is_dir(), meta.len(), meta.modified().unwrap()));
        }
    }
    all
}
/// A source with two copies of one file.
fn collection(db: &Db, id: &str, folder: &Path) {
    fs::create_dir_all(folder.join("Game")).unwrap();
    fs::write(folder.join("Game/data.zip"), b"game").unwrap();
    fs::write(folder.join("Game/copy.zip"), b"game").unwrap();
    db.lock()
        .unwrap()
        .execute("INSERT INTO roots(id,path,label) VALUES(?1,?2,?1)", [id, folder.to_str().unwrap()])
        .unwrap();
    let job =
        scan::create(db, scan::ScanSpec { root_id: id.into(), scope: "".into(), exclude: vec![] }).unwrap();
    scan::run(db.clone(), job);
}
fn one(db: &Db, sql: &str, value: &str) -> String {
    db.lock().unwrap().query_row(sql, [value], |r| r.get(0)).unwrap()
}
/// Set one of two copies aside: the simplest file operation that needs no work.
fn set_aside(db: &Db, root: &str, into: &Path) -> Result<Value, String> {
    let file =
        |name: &str| one(db, &format!("SELECT id FROM files WHERE root_id=?1 AND path LIKE '%{name}'"), root);
    fs::create_dir_all(into).unwrap();
    let plan = plans::isolate(db, &file("copy.zip"), &file("data.zip"), into.to_str().unwrap())?;
    let id = plan["id"].as_str().unwrap();
    plans::approve(db, id, plan["digest"].as_str().unwrap())?;
    plans::execute(db, id)
}
async fn ask(app: &App, method: &str, path: &str, body: Value) -> (u16, Value) {
    let context = galroon_core::context::library(&app.db.lock().unwrap()).unwrap();
    let request = axum::http::Request::builder()
        .method(method)
        .uri(format!("/api{path}"))
        .header("host", "127.0.0.1:14800")
        .header("authorization", format!("Bearer {}", app.token))
        .header("x-galroon-library", context.id)
        .header("x-galroon-device", app.device.id.clone())
        .header("content-type", "application/json")
        .body(axum::body::Body::from(body.to_string()))
        .unwrap();
    let response = galroon_core::router(app.clone()).oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn a_test_build_changes_its_sample_and_nothing_else() {
    trial::enter();
    let t = tempfile::tempdir().unwrap();
    let home = t.path().canonicalize().unwrap();
    let data = home.join("app.galroon.desktop.test/data");
    fs::create_dir_all(&data).unwrap();
    // LAN settings left in the folder are ignored: a second Core must not appear on the network.
    fs::write(data.join("network.json"), "not even valid").unwrap();
    let app = galroon_core::initialize(data.clone()).unwrap();
    let db = app.db.clone();
    let sample = trial::sample_dir(&data);
    assert_eq!(sample, home.join("app.galroon.desktop.test/sample"));

    let nas = home.join("NAS");
    collection(&db, "nas", &nas);
    collection(&db, "sample", &sample.join("library"));
    let backups = home.join("Backups");
    fs::create_dir_all(&backups).unwrap();
    let kept = backup::export(&db, &backups).unwrap();
    let before = (picture(&nas), picture(&backups));

    // The person's own files stay as they are, whichever way a change is asked for.
    let refused = "The test version only changes files in its sample collection. Nothing was changed.";
    let aside = home.join("aside");
    assert_eq!(set_aside(&db, "nas", &aside).unwrap_err(), refused);
    let state: String = one(&db, "SELECT state FROM plans WHERE kind=?1", "quarantine");
    assert_eq!(state, "approved", "A refused plan has not started");
    let resource = one(&db, "SELECT id FROM resources WHERE root_id=?1", "nas");
    assert_eq!(
        plans::no_replace_move(&nas.join("Game/data.zip"), &sample.join("library/taken.zip")).unwrap_err(),
        refused
    );
    let id = one(&db, "SELECT id FROM backup_history WHERE path=?1", kept.to_str().unwrap());
    let (status, answer) = ask(&app, "DELETE", &format!("/backups/{id}"), json!({})).await;
    assert_eq!((status, &answer["code"]), (403, &json!("trial_files")));
    for path in ["/backups/run", "/backups/schedule"] {
        let settings = json!({"enabled":true,"mode":"portable","frequency":"daily","hour":3,"weekday":0,"keep":1,"artwork":false,"destination":backups});
        let (status, _) = ask(&app, "POST", path, settings).await;
        assert!(status >= 400, "{path} answered {status}");
    }
    assert_eq!((picture(&nas), picture(&backups)), before);
    assert_eq!(fs::read_dir(&aside).unwrap().count(), 0);

    // Copying only adds files where the person asks for them.
    let job = acquire::create(&db, &resource, aside.to_str().unwrap(), false).unwrap();
    acquire::run(db.clone(), job.clone(), None);
    assert_eq!(one(&db, "SELECT state FROM jobs WHERE id=?1", &job), "completed");
    assert_eq!(
        fs::read_dir(&aside)
            .unwrap()
            .filter(|e| !e.as_ref().unwrap().file_name().to_string_lossy().starts_with('.'))
            .count(),
        1
    );
    assert_eq!((picture(&nas), picture(&backups)), before);

    // The sample is there to be changed.
    set_aside(&db, "sample", &sample.join("aside")).unwrap();
    assert!(!sample.join("library/Game/copy.zip").exists());
    assert_eq!((picture(&nas), picture(&backups)), before);

    let (_, context) = ask(&app, "GET", "/context", json!({})).await;
    assert_eq!(context["trial"]["sample"], json!(sample.canonicalize().unwrap()));
    assert!(trial::account().is_err());
    assert_eq!(trial::name("Galroon.VNDB"), "Galroon.VNDB.Test");
}
