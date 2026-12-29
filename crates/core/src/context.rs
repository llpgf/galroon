//! Catalog identity survives backup; machine identity belongs to the local installation.
use crate::{db, ApiError, App, LockExt};
use axum::{extract::State, http::HeaderMap, Json};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};
type R<T> = Result<T, String>;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub platform: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Library {
    pub id: String,
    pub name: String,
    pub revision: i64,
}
pub fn migrate(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS library_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1),id TEXT NOT NULL UNIQUE,name TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1);")?;
    c.execute(
        "INSERT OR IGNORE INTO library_identity(singleton,id,name) VALUES(1,?1,'My collection')",
        [db::id()],
    )?;
    Ok(())
}
pub fn library(c: &Connection) -> rusqlite::Result<Library> {
    c.query_row("SELECT id,name,revision FROM library_identity WHERE singleton=1", [], |r| {
        Ok(Library { id: r.get(0)?, name: r.get(1)?, revision: r.get(2)? })
    })
}
fn valid_name(value: &str) -> R<String> {
    let s = value.trim();
    if s.is_empty() || s.chars().count() > 80 || s.chars().any(char::is_control) {
        return Err(crate::say::COLLECTION_NAME_LENGTH.into());
    }
    Ok(s.into())
}
pub fn rename(db: &db::Db, revision: i64, name: &str) -> R<Library> {
    let name = valid_name(name)?;
    let mut c = db.lock().map_err(|e| e.to_string())?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let old = library(&tx).map_err(|e| e.to_string())?;
    if revision != old.revision {
        return Err(crate::say::COLLECTION_NAME_CHANGED.into());
    }
    if name != old.name {
        tx.execute("UPDATE library_identity SET name=?1,revision=revision+1 WHERE singleton=1", [name])
            .map_err(|e| e.to_string())?;
    }
    let result = library(&tx).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(result)
}
/// Gives this computer another name. Its ID stays, so paired devices still know it.
pub fn rename_device(dir: &Path, name: &str) -> R<Device> {
    let name = valid_name(name).map_err(|_| crate::say::DEVICE_NAME_LENGTH.to_string())?;
    let _lock = lock_device(dir)?;
    let mut value = read_device(&dir.join("device.json"))?;
    if value.name != name {
        value.name = name;
        write_device(dir, &value)?;
    }
    Ok(value)
}
pub fn device(dir: &Path) -> R<Device> {
    let _lock = lock_device(dir)?;
    let path = dir.join("device.json");
    crate::plans::validate_chain(&path)?;
    if !path.exists() {
        let name = std::env::var("COMPUTERNAME")
            .ok()
            .and_then(|n| valid_name(&n).ok())
            .unwrap_or_else(|| "This computer".into());
        write_device(dir, &Device { id: db::id(), name, platform: std::env::consts::OS.into() })?;
    }
    read_device(&path)
}
fn lock_device(dir: &Path) -> R<fs::File> {
    crate::plans::validate_chain(dir)?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let lock_path = dir.join("device.lock");
    crate::plans::validate_chain(&lock_path)?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(&lock_path)
        .map_err(|e| e.to_string())?;
    fs2::FileExt::lock_exclusive(&lock).map_err(|e| e.to_string())?;
    Ok(lock)
}
fn write_device(dir: &Path, value: &Device) -> R<()> {
    let pending = dir.join(format!("device-{}.tmp", db::id()));
    let mut f =
        fs::OpenOptions::new().create_new(true).write(true).open(&pending).map_err(|e| e.to_string())?;
    f.write_all(&serde_json::to_vec(value).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    drop(f);
    fs::rename(&pending, dir.join("device.json")).map_err(|e| e.to_string())
}
fn read_device(path: &Path) -> R<Device> {
    crate::plans::validate_chain(path)?;
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(4097)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 4096 {
        return Err("Local device identity is too large".into());
    }
    let value: Device = serde_json::from_slice(&bytes).map_err(|_| {
        "Local device identity is damaged; restore device.json before reconnecting".to_string()
    })?;
    if uuid::Uuid::parse_str(&value.id).is_err()
        || valid_name(&value.name).is_err()
        || value.platform != std::env::consts::OS
    {
        return Err(crate::say::DEVICE_IDENTITY_INVALID.into());
    }
    Ok(value)
}
pub fn snapshot(a: &App, role: &str) -> R<Value> {
    let library = library(&a.db.read()).map_err(|e| e.to_string())?;
    // The name can change while Core runs; the identity it started with cannot.
    let name = read_device(&a.device_dir.join("device.json")).map_or(a.device.name.clone(), |d| d.name);
    let device = Device { name, ..a.device.clone() };
    Ok(
        json!({"trial":crate::trial::describe(&a.device_dir),"library":library,"core":{"device":device,"instance_id":a.instance_id,"version":env!("CARGO_PKG_VERSION"),"location":"local","transport":"loopback"},"api":{"min":1,"max":1},"capabilities":{"lan_access":true,"collection_paging":true,"tag_batches":true,"tag_match_all":true,"tag_pages":true,"search_files":true,"browse_by_files":true,"progress_batches":true,"remove_works":true,"term_names":true,"work_scoped_reads":true,"edition_membership_edit":true,"resource_grouping_scoped":true,"resource_members_paging":true,"resource_preview_paging":true,"resource_role_filter":true,"filing_layout":true,"file_tree":role!="web","read_catalog":true,"edit_catalog":role!="web","manage_access":role=="owner","file_operations":role!="web","acquire_on_core":role!="web","remote_acquisition":false,"job_lifetime":"core_process","source_availability":"per_source","provider_status":"per_request"}}),
    )
}
pub async fn get(
    State(a): State<App>,
    axum::Extension(transport): axum::Extension<crate::Transport>,
    h: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let who = crate::access::authenticate(&a, &h)?;
    let mut value = snapshot(&a, &who.role)?;
    value["core"]["transport"] = json!(match transport {
        crate::Transport::Loopback => "loopback",
        crate::Transport::Lan => "lan",
        crate::Transport::Remote => "remote",
    });
    // The owner is whoever sits at this computer; nobody else learns where its files are.
    if who.role == "owner" && !crate::trial::on() {
        value["core"]["data_folder"] = json!(a.device_dir);
    }
    if transport == crate::Transport::Remote {
        for capability in ["file_operations", "file_tree", "acquire_on_core"] {
            value["capabilities"][capability] = json!(false);
        }
    }
    Ok(Json(value))
}
#[derive(Deserialize)]
pub struct Rename {
    revision: i64,
    name: String,
}
pub async fn update(
    State(a): State<App>,
    h: HeaderMap,
    Json(v): Json<Rename>,
) -> Result<Json<Library>, ApiError> {
    let who = crate::access::authenticate(&a, &h)?;
    if who.role == "web" {
        return Err(ApiError(crate::say::OWNER_ONLY.into()));
    }
    Ok(Json(rename(&a.db, v.revision, &v.name)?))
}

#[derive(Deserialize)]
pub struct RenameDevice {
    name: String,
}
pub async fn update_device(
    State(a): State<App>,
    h: HeaderMap,
    Json(v): Json<RenameDevice>,
) -> Result<Json<Device>, ApiError> {
    crate::access::authenticate(&a, &h)?;
    crate::off_thread(move || {
        let device = rename_device(&a.device_dir, &v.name)?;
        // Other open windows show the name too.
        crate::catalog_changes::bump(&a.db.lock_or_recover())?;
        Ok(Json(device))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn library_identity_survives_reopen_rename_and_backup_but_device_is_not_copied() {
        let t = tempfile::tempdir().unwrap();
        let state = t.path().join("state");
        let app = crate::initialize(state.clone()).unwrap();
        let original = library(&app.db.lock().unwrap()).unwrap();
        let d = app.device.clone();
        let renamed = rename(&app.db, 1, "Fixture collection").unwrap();
        assert_eq!(renamed.id, original.id);
        assert_eq!(renamed.revision, 2);
        assert!(rename(&app.db, 1, "Stale").is_err());
        assert!(rename(&app.db, 2, "\n").is_err());
        assert_eq!(rename(&app.db, 2, "Fixture collection").unwrap().revision, 2);
        let backup = crate::backup::export(&app.db, t.path()).unwrap();
        assert!(!backup.join("device.json").exists());
        let raw = fs::read(backup.join("collection.sqlite")).unwrap();
        assert!(!raw.windows(d.id.len()).any(|w| w == d.id.as_bytes()));
        let restored = crate::backup::restore_new(&backup, &t.path().join("restored"), None).unwrap();
        let restored = crate::initialize(restored).unwrap();
        assert_eq!(library(&restored.db.lock().unwrap()).unwrap(), renamed);
        assert_ne!(restored.device.id, d.id);
        drop(app);
        let reopened = crate::initialize(state).unwrap();
        assert_eq!(reopened.device, d);
        assert_eq!(library(&reopened.db.lock().unwrap()).unwrap(), renamed);
    }
    #[test]
    fn same_names_have_distinct_ids_and_device_is_stable_across_catalogs() {
        let t = tempfile::tempdir().unwrap();
        let machine = t.path().join("machine");
        let a = crate::initialize_with_device(t.path().join("a"), &machine).unwrap();
        let b = crate::initialize_with_device(t.path().join("b"), &machine).unwrap();
        let aa = library(&a.db.lock().unwrap()).unwrap();
        let bb = library(&b.db.lock().unwrap()).unwrap();
        assert_eq!(aa.name, bb.name);
        assert_ne!(aa.id, bb.id);
        assert_eq!(a.device.id, b.device.id);
        assert_ne!(a.instance_id, b.instance_id);
        assert!(snapshot(&a, "web").unwrap()["capabilities"]["collection_paging"] == true);
        assert!(snapshot(&a, "web").unwrap()["capabilities"]["work_scoped_reads"] == true);
        assert!(snapshot(&a, "web").unwrap()["capabilities"]["file_operations"] == false);
        assert!(snapshot(&a, "owner").unwrap()["capabilities"]["manage_access"] == true);
        fs::write(machine.join("device.json"), b"broken").unwrap();
        assert!(device(&machine).is_err());
        assert_eq!(fs::read(machine.join("device.json")).unwrap(), b"broken");
    }
    #[test]
    fn a_renamed_computer_keeps_its_identity_and_shows_the_name_at_once() {
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("state")).unwrap();
        assert!(rename_device(&app.device_dir, " ").is_err());
        assert!(rename_device(&app.device_dir, &"x".repeat(81)).is_err());
        let renamed = rename_device(&app.device_dir, " Living room NAS ").unwrap();
        assert_eq!((renamed.id.as_str(), renamed.name.as_str()), (app.device.id.as_str(), "Living room NAS"));
        assert_eq!(snapshot(&app, "owner").unwrap()["core"]["device"]["name"], "Living room NAS");
        assert_eq!(device(&app.device_dir).unwrap(), renamed);
        assert!(fs::read_dir(&app.device_dir).unwrap().all(|e| !e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .ends_with(".tmp")));
    }
    #[test]
    fn schema_nine_migrates_without_changing_catalog_content() {
        let t = tempfile::tempdir().unwrap();
        let path = t.path().join("library.sqlite");
        let db = db::open(&path).unwrap();
        {
            let c = db.lock().unwrap();
            c.execute_batch("INSERT INTO works(id,title,original_title) VALUES('w','Existing','Existing'); DROP TABLE library_identity; PRAGMA user_version=9;").unwrap();
        }
        drop(db);
        let db = db::open(&path).unwrap();
        let c = db.lock().unwrap();
        assert!(uuid::Uuid::parse_str(&library(&c).unwrap().id).is_ok());
        assert_eq!(
            c.query_row("SELECT title FROM works WHERE id='w'", [], |r| r.get::<_, String>(0)).unwrap(),
            "Existing"
        );
    }
    #[tokio::test]
    async fn context_is_private_readable_and_cross_library_writes_are_rejected() {
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("state")).unwrap();
        let lib = library(&app.db.lock().unwrap()).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let a = app.clone();
        let server = tokio::spawn(async move { crate::serve_listener(a, listener).await.unwrap() });
        let client = reqwest::Client::new();
        assert_eq!(client.get(format!("{base}/api/context")).send().await.unwrap().status(), 401);
        let ctx = client.get(format!("{base}/api/context")).bearer_auth(&app.token).send().await.unwrap();
        assert_eq!(ctx.headers()["x-galroon-library"], lib.id);
        assert_eq!(ctx.headers()["x-galroon-device"], app.device.id);
        assert_eq!(ctx.json::<Value>().await.unwrap()["library"]["id"], lib.id);
        for (key, bad) in [("x-galroon-library", db::id()), ("x-galroon-device", db::id())] {
            let response = client
                .post(format!("{base}/api/works"))
                .bearer_auth(&app.token)
                .header(key, bad)
                .json(&json!({"title":"Wrong collection"}))
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), 409);
        }
        assert_eq!(
            app.db
                .lock()
                .unwrap()
                .query_row("SELECT count(*) FROM works", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        server.abort();
    }
}
