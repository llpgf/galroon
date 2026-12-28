//! A catalog made by a released Core opens in this one with nothing lost.
//!
//! `fixtures/make_catalog.py` builds each fixture with the released program itself: a text dump of the database
//! plus what that program answers on the main read routes. When a later release changes the schema, nothing here
//! needs to change except [`INTENDED`], which lists every edit a start is allowed to make to a stored row.
use crate::App;
use axum::{
    body::Body,
    http::{header, Request},
};
use rusqlite::{types::Value as Sql, Connection};
use serde_json::{json, Value};
use std::{
    cell::Cell,
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};
use tower::ServiceExt;

/// What opening a catalog changes on purpose, as the statements that would make the same change by hand.
/// A Core that stopped in the middle of its work marks that work so that a person can resume it.
const INTENDED: &str = "
    UPDATE jobs SET state='interrupted',message='Core restarted. Resume when ready.' WHERE id='job-cut-short';
    UPDATE frontier SET state='pending' WHERE job_id='job-cut-short' AND state='running';
    UPDATE plans SET state='partial' WHERE id='plan-cut-short';
";
/// Tables that only count changes, so that open windows know when to reload. They may go up, never down.
const COUNTERS: &[&str] = &["catalog_change_state", "smart_catalog_state", "member_catalog_state"];
/// Tables where a start may add rows: a reminder about the scan that was cut short, and progress markers.
const ADDITIONS: &[&str] = &["issues", "sqlite_sequence", "settings"];
/// Reminders are worked out again on every start from the rows above. What a person decided about one stays: see
/// [`put_off`].
const RECOMPUTED: &[(&str, &[&str])] =
    &[("issues", &["evidence_key", "kind", "reason", "revision", "state", "updated"])];
/// Settings that a start rewrites with its own progress.
const PROGRESS: &[&str] = &["schema_version", "issues.catalog_seq"];

const PASSWORD: &str = "fixture owner password";

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/catalog-0.6.0")
}
fn text(name: &str) -> String {
    std::fs::read_to_string(fixture().join(name)).unwrap()
}
fn answers() -> Value {
    serde_json::from_str(&text("answers.json")).unwrap()
}
fn library(state: &Path) -> PathBuf {
    state.join("library.sqlite")
}
/// Put the released catalog and its settings files in `state`, exactly as an old installation has them.
/// `folders` takes the place of the folder the fixture was made in; without one, the sources are offline.
fn install(state: &Path, folders: Option<&Path>) {
    let place = |s: String| moved(&s, folders);
    std::fs::create_dir_all(state).unwrap();
    for (dump, file) in [("catalog.sql", "library.sqlite"), ("artwork.sql", "artwork-library.sqlite")] {
        Connection::open(state.join(file)).unwrap().execute_batch(&place(text(dump))).unwrap();
    }
    for file in std::fs::read_dir(fixture().join("device")).unwrap() {
        let name = file.unwrap().file_name().into_string().unwrap();
        // The repository refuses files called device.json, which are private outside a fixture.
        let installed = name.replace("identity.json", "device.json");
        std::fs::write(state.join(installed), place(text(&format!("device/{name}")))).unwrap();
    }
}
fn moved(text: &str, folders: Option<&Path>) -> String {
    let home = answers()["home"].as_str().unwrap().to_owned();
    // A device identity belongs to one operating system, and Core refuses one from another.
    let here = format!("\"platform\":\"{}\"", std::env::consts::OS);
    text.replace(&home, folders.map_or("/absent-galroon-fixture", |f| f.to_str().unwrap()))
        .replace("\"platform\":\"linux\"", &here)
}
fn version(file: &Path) -> i64 {
    Connection::open(file).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap()
}
/// The oldest schema this fixture can stand for. While the release and this Core share a schema, the step before
/// it stands in, so that the backup and the migration steps run all the same.
fn as_older_schema(state: &Path) -> i64 {
    let file = library(state);
    let old = version(&file).min(crate::db::SCHEMA_VERSION - 1);
    let c = Connection::open(&file).unwrap();
    c.pragma_update(None, "user_version", old).unwrap();
    c.execute("UPDATE settings SET value=?1 WHERE key='schema_version'", [old.to_string()]).unwrap();
    old
}

#[derive(Clone, PartialEq)]
struct Row(BTreeMap<String, Sql>);
impl std::fmt::Debug for Row {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{:?}", self.0)
    }
}
/// Every row of every table by its rowid, which also fixes the order works were added in.
type Tables = BTreeMap<String, BTreeMap<i64, Row>>;
fn tables(c: &Connection) -> Tables {
    let names = c
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap();
    names
        .into_iter()
        .map(|name| {
            let mut s = c.prepare(&format!("SELECT rowid AS galroon_rowid,* FROM \"{name}\"")).unwrap();
            let columns = s.column_names().iter().map(|n| n.to_string()).collect::<Vec<_>>();
            let rows = s
                .query_map([], |r| {
                    let row = (1..columns.len())
                        .map(|i| Ok((columns[i].clone(), r.get(i)?)))
                        .collect::<rusqlite::Result<_>>()?;
                    Ok((r.get(0)?, Row(row)))
                })
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap();
            (name, rows)
        })
        .collect()
}
fn stored(state: &Path) -> Tables {
    tables(&Connection::open(library(state)).unwrap())
}
/// Every stored row is still there with the values it had. New columns and new tables are welcome.
fn assert_kept(before: &Tables, after: &Tables) {
    let mut lost = Vec::new();
    let recent = crate::db::now() - 300;
    for (table, rows) in before {
        let Some(now) = after.get(table) else {
            lost.push(format!("table {table} is gone"));
            continue;
        };
        for (id, row) in rows {
            let Some(found) = now.get(id) else {
                lost.push(format!("{table}: row {row:?} is gone"));
                continue;
            };
            let key = row.0.get("key").or(row.0.get("name"));
            let recomputed = RECOMPUTED.iter().find(|(t, _)| t == table).map_or(&[][..], |(_, c)| *c);
            for (column, value) in &row.0 {
                let same = match (value, found.0.get(column)) {
                    (_, Some(_)) if recomputed.contains(&column.as_str()) => true,
                    // Written by INTENDED on one side and by Core on the other, a moment apart.
                    (Sql::Integer(old), Some(Sql::Integer(new))) if *old >= recent && *new >= recent => true,
                    (Sql::Integer(old), Some(Sql::Integer(new))) if COUNTERS.contains(&table.as_str()) => {
                        new >= old
                    }
                    (_, Some(_)) if table == "sqlite_sequence" && column == "seq" => true,
                    (_, Some(_)) if table == "settings" => {
                        matches!(key, Some(Sql::Text(k)) if PROGRESS.contains(&k.as_str()))
                            || found.0.get(column) == Some(value)
                    }
                    (value, found) => found == Some(value),
                };
                if !same {
                    lost.push(format!("{table}.{column}: {value:?} became {:?}", found.0.get(column)));
                }
            }
        }
        if now.len() > rows.len() && !ADDITIONS.contains(&table.as_str()) {
            lost.push(format!("{table}: {} rows were added", now.len() - rows.len()));
        }
    }
    if before.contains_key("issues") {
        assert_eq!(put_off(before), put_off(after), "a reminder that was put off came back");
    }
    assert!(lost.is_empty(), "{} differences:\n{}", lost.len(), lost.join("\n"));
}
fn put_off(t: &Tables) -> Vec<i64> {
    let deferred = Some(&Sql::Text("deferred".into()));
    t["issues"].iter().filter(|(_, r)| r.0.get("state") == deferred).map(|(id, _)| *id).collect()
}
/// The released catalog with [`INTENDED`] applied by plain SQLite, without this Core.
fn expected() -> Tables {
    let t = tempfile::tempdir().unwrap();
    install(t.path(), None);
    let c = Connection::open(library(t.path())).unwrap();
    c.execute_batch(INTENDED).unwrap();
    tables(&c)
}
fn start(state: &Path) -> Result<App, String> {
    crate::initialize_with_device(state.to_path_buf(), state)
}
/// Tables, columns, indexes and triggers. Upgraded and new catalogs must agree, or a later release would meet two
/// kinds of catalog with the same version number.
fn shape(c: &Connection) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut s = c.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").unwrap();
    let mut rows = s.query([]).unwrap();
    while let Some(r) = rows.next().unwrap() {
        let (kind, name, sql): (String, String, String) =
            (r.get(0).unwrap(), r.get(1).unwrap(), r.get(2).unwrap());
        if kind != "table" {
            out.insert(format!("{kind} {name}: {}", sql.split_whitespace().collect::<Vec<_>>().join(" ")));
            continue;
        }
        let mut columns = c.prepare(&format!("PRAGMA table_xinfo(\"{name}\")")).unwrap();
        let found = columns
            .query_map([], |r| {
                Ok(format!(
                    "table {name}.{}: {} notnull={} default={:?} key={}",
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, i64>(5)?
                ))
            })
            .unwrap();
        out.extend(found.map(Result::unwrap));
    }
    out
}
fn assert_sound(c: &Connection) {
    assert_eq!(c.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0)).unwrap(), "ok");
    assert_eq!(
        c.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get::<_, i64>(0)).unwrap(),
        0
    );
}

#[test]
fn every_row_survives_the_upgrade_and_a_second_start_changes_nothing() {
    let expected = expected();
    let t = tempfile::tempdir().unwrap();
    install(t.path(), None);
    let released = version(&library(t.path()));
    let app = start(t.path()).unwrap();
    {
        let c = app.db.lock().unwrap();
        assert_sound(&c);
        assert_kept(&expected, &tables(&c));
        let fresh = tempfile::tempdir().unwrap();
        let new = crate::db::open(&library(fresh.path())).unwrap();
        assert_eq!(shape(&c), shape(&new.lock().unwrap()));
        // The scan that was cut short is announced, once.
        let reminders: i64 = c
            .query_row(
                "SELECT count(*) FROM issues WHERE kind='scan_interrupted' AND state='open'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(reminders, 1);
    }
    drop(app);
    assert_eq!(t.path().join("migration-backups").exists(), released < crate::db::SCHEMA_VERSION);
    let first = stored(t.path());
    for _ in 0..2 {
        drop(start(t.path()).unwrap());
        let again = stored(t.path());
        for (table, rows) in &first {
            assert_eq!(rows, &again[table], "{table} changed on a later start");
        }
    }
}

#[test]
fn an_upgrade_first_saves_a_copy_that_can_be_opened_on_its_own() {
    let t = tempfile::tempdir().unwrap();
    install(t.path(), None);
    let old = as_older_schema(t.path());
    let before = stored(t.path());
    let app = start(t.path()).unwrap();
    assert_kept(&expected(), &tables(&app.db.lock().unwrap()));
    drop(app);
    let copies = std::fs::read_dir(t.path().join("migration-backups"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect::<Vec<_>>();
    assert_eq!(copies.len(), 1, "{copies:?}");
    assert!(copies[0].to_str().unwrap().ends_with(".sqlite"));
    assert_eq!(version(&copies[0]), old);
    // The copy leaves out sign-ins, the settings that go with them and saved provider pages; all else is as it was.
    let without =
        ["sessions", "settings", "artwork_references", "sqlite_sequence"].map(str::to_owned).to_vec();
    let saved = tables(&Connection::open(&copies[0]).unwrap());
    for (table, rows) in before.iter().filter(|(t, _)| !without.contains(t)) {
        if COUNTERS.contains(&table.as_str()) {
            continue;
        }
        assert_eq!(rows, &saved[table], "{table} differs in the saved copy");
    }
    let restored = t.path().join("restored");
    std::fs::create_dir(&restored).unwrap();
    std::fs::copy(&copies[0], library(&restored)).unwrap();
    let app = start(&restored).unwrap();
    let c = app.db.lock().unwrap();
    assert_sound(&c);
    let kept = tables(&c);
    for name in ["works", "resource_bindings", "releases", "custom_tags", "custom_tag_works", "curated_lists"]
    {
        assert_eq!(before[name].len(), kept[name].len(), "{name}");
        for (id, row) in &before[name] {
            // Columns that came later are not in the copy.
            let stored = |(column, _): &(&String, &Sql)| row.0.contains_key(*column);
            assert!(row.0.iter().eq(kept[name][id].0.iter().filter(stored)), "{name}: {row:?}");
        }
    }
}

#[test]
fn a_copy_cut_short_by_a_crash_is_replaced_and_never_kept() {
    let t = tempfile::tempdir().unwrap();
    install(t.path(), None);
    as_older_schema(t.path());
    let folder = t.path().join("migration-backups");
    std::fs::create_dir(&folder).unwrap();
    std::fs::write(folder.join("incomplete.partial"), b"half a database").unwrap();
    drop(start(t.path()).unwrap());
    let left = std::fs::read_dir(&folder).unwrap().map(|e| e.unwrap().path()).collect::<Vec<_>>();
    assert_eq!(left.len(), 1, "{left:?}");
    assert_sound(&Connection::open(&left[0]).unwrap());
}

thread_local! {
    static STOP: Cell<Option<Stop>> = const { Cell::new(None) };
    static STEPS: std::cell::RefCell<Arc<AtomicU64>> = Default::default();
}
/// Where to break an upgrade, counted in SQLite's own steps so that it works for migrations not written yet.
#[derive(Clone, Copy)]
struct Stop {
    after: u64,
    /// End the whole process, as a power cut would, instead of failing the statement.
    die: bool,
}
const STEP: i32 = 100;
/// Called by `db::open` on the connection that is about to be upgraded.
pub(crate) fn arm(c: &Connection) {
    let Some(stop) = STOP.get() else { return };
    let steps = Arc::new(AtomicU64::new(0));
    STEPS.set(steps.clone());
    c.progress_handler(
        STEP,
        Some(move || {
            let broken = steps.fetch_add(1, Ordering::Relaxed) >= stop.after;
            if broken && stop.die {
                std::process::abort();
            }
            broken
        }),
    )
    .unwrap();
}
fn open_with(state: &Path, stop: Stop) -> Result<u64, String> {
    STOP.set(Some(stop));
    let opened = crate::db::open(&library(state)).map(|_| ()).map_err(|e| e.to_string());
    STOP.set(None);
    opened.map(|_| STEPS.with_borrow(|s| s.load(Ordering::Relaxed)))
}
/// How many steps the whole upgrade takes.
fn length_of_upgrade() -> u64 {
    let t = tempfile::tempdir().unwrap();
    install(t.path(), None);
    as_older_schema(t.path());
    open_with(t.path(), Stop { after: u64::MAX, die: false }).unwrap()
}
/// Before the final commit the old catalog must be untouched; after it, the new one must be complete.
/// Returns whether the upgrade had been committed.
fn assert_old_or_new(state: &Path, old: i64, before: &Tables, expected: &Tables, at: u64) -> bool {
    let committed = version(&library(state)) != old;
    let now = stored(state);
    if committed {
        assert_eq!(version(&library(state)), crate::db::SCHEMA_VERSION);
    } else {
        for (table, rows) in before {
            assert_eq!(rows, &now[table], "{table} changed although the upgrade stopped after {at} steps");
        }
        assert_eq!(before.len(), now.len());
    }
    let app = start(state).unwrap();
    let c = app.db.lock().unwrap();
    assert_sound(&c);
    assert_kept(expected, &tables(&c));
    committed
}

#[test]
fn a_failed_upgrade_leaves_the_catalog_as_it_was() {
    let expected = expected();
    let steps = length_of_upgrade();
    assert!(steps > 100, "the upgrade is expected to do some work, but took {steps} steps");
    for part in [0, 10, 25, 50, 75, 90, 97] {
        let t = tempfile::tempdir().unwrap();
        install(t.path(), None);
        let old = as_older_schema(t.path());
        let before = stored(t.path());
        let after = steps * part / 100;
        let error = open_with(t.path(), Stop { after, die: false }).unwrap_err();
        assert!(error.contains("interrupt"), "{error}");
        let committed = assert_old_or_new(t.path(), old, &before, &expected, after);
        assert!(!committed || part > 75, "committed after {part}% of the steps");
    }
}

const CRASH_CHILD: &str = "GALROON_UPGRADE_CRASH_CHILD";
#[test]
fn crash_child() {
    let Ok(raw) = std::env::var(CRASH_CHILD) else { return };
    let (after, state) = raw.split_once('|').unwrap();
    let _ = open_with(Path::new(state), Stop { after: after.parse().unwrap(), die: true });
    panic!("the upgrade ended before the crash");
}
#[test]
fn a_crash_during_the_upgrade_leaves_the_catalog_as_it_was() {
    let expected = expected();
    let steps = length_of_upgrade();
    for part in [5, 40, 70, 98] {
        let t = tempfile::tempdir().unwrap();
        install(t.path(), None);
        let old = as_older_schema(t.path());
        let before = stored(t.path());
        let after = steps * part / 100;
        let output = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "upgrade_tests::crash_child", "--nocapture"])
            .env(CRASH_CHILD, format!("{after}|{}", t.path().display()))
            .output()
            .unwrap();
        assert!(!output.status.success());
        let said = String::from_utf8_lossy(&output.stdout) + String::from_utf8_lossy(&output.stderr);
        assert!(!said.contains("ended before the crash"), "{said}");
        let committed = assert_old_or_new(t.path(), old, &before, &expected, after);
        assert!(!committed || part > 70, "committed after {part}% of the steps");
    }
}

async fn ask_as(app: &App, token: &str, method: &str, path: &str, body: Value) -> (u16, Value) {
    let library = crate::context::library(&app.db.read()).unwrap().id;
    let request = Request::builder()
        .method(method)
        .uri(format!("/api{path}"))
        .header(header::HOST, "localhost")
        .header(header::ORIGIN, "http://tauri.localhost")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header("X-Galroon-Library", library)
        .header("X-Galroon-Device", &app.device.id)
        .extension(axum::extract::ConnectInfo(crate::lan_tls::PeerAddr("127.0.0.1:40000".parse().unwrap())))
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = crate::router(app.clone()).oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    let bytes = axum::body::to_bytes(response.into_body(), 64 * 1024 * 1024).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}
/// The same request the fixture script made, with every page of a collection query.
async fn ask(app: &App, name: &str, path: &str) -> Value {
    let mut pages = Vec::new();
    let mut at = Some(path.to_owned());
    while let Some(route) = at.take() {
        let (status, mut page) = ask_as(app, &app.token, "GET", &route, Value::Null).await;
        if status != 200 {
            // What it says, not the number: a later release may put the same refusal in a better status class.
            page = json!({"refused":page["error"]});
        } else if path.starts_with("/collection") {
            if let Some(cursor) = page["next"].as_str() {
                let cursor = cursor.bytes().map(|b| format!("%{b:02X}")).collect::<String>();
                at = Some(format!("{path}&before={cursor}"));
            }
            page["next"] = json!(page["next"].is_string());
            if name != "collection sorted by added" {
                page["items"] = page["items"].as_array().unwrap().iter().map(|w| w["id"].clone()).collect();
            }
        }
        pages.push(page);
    }
    json!(pages)
}
/// Values that say when or where an answer was made, not what the collection holds.
/// Each is a route (or the start of its name) and a field.
const MOMENTARY: &[(&str, &str)] = &[
    // The release number itself.
    ("context[0].core", "version"),
    ("context", "instance_id"),
    ("devices", "last_used"),
    ("backup schedule", "next_run"),
    ("backup schedule", "available_bytes"),
    // The mark left by this very start on the scan that was cut short.
    ("timeline[0].items[0]", "created"),
    // Counters and names for one view of the catalog, not the view itself.
    ("collection", "view_token"),
    ("collection", "revision"),
    ("dashboard", "revision"),
    ("work", "revision"),
    ("resources page[0]", "revision"),
    // The release's background worker had just worked these results out once more, with the same members.
    ("smart results", "snapshot"),
    ("smart results", "created"),
    ("smart results", "update_pending"),
];
fn momentary(at: &str, key: &str) -> bool {
    // Below the top of an answer, `revision` belongs to a work or a resource and must match.
    let nested = key == "revision" && at.contains("].");
    !nested && MOMENTARY.iter().any(|(route, field)| at.starts_with(route) && key == *field)
}
/// Everything in `old` is in `new` with the same value. Answers may gain fields.
fn missing(old: &Value, new: &Value, at: String, out: &mut Vec<String>) {
    match (old, new) {
        (Value::Object(a), Value::Object(b)) => {
            for (key, value) in a.iter().filter(|(k, _)| !momentary(&at, k)) {
                match b.get(key) {
                    Some(found) => missing(value, found, format!("{at}.{key}"), out),
                    None => out.push(format!("{at}.{key} is gone (was {value})")),
                }
            }
        }
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => {
            for (i, (x, y)) in a.iter().zip(b).enumerate() {
                missing(x, y, format!("{at}[{i}]"), out);
            }
        }
        (Value::String(a), Value::String(b))
            if cfg!(windows) && a.replace('\\', "/") == b.replace('\\', "/") => {}
        _ if old == new => {}
        _ => out.push(format!("{at}: {old} became {new}")),
    }
}
async fn compare_answers(mode: &str, folders: Option<&Path>) {
    let recorded = answers();
    let t = tempfile::tempdir().unwrap();
    let state = t.path().join("state");
    install(&state, folders);
    {
        let c = Connection::open(library(&state)).unwrap();
        for statement in recorded["quiet"].as_array().unwrap() {
            c.execute(statement.as_str().unwrap(), []).unwrap();
        }
    }
    let app = start(&state).unwrap();
    let mut differences = Vec::new();
    for (name, offline) in recorded["offline"].as_object().unwrap() {
        let old = recorded[mode].get(name).unwrap_or(offline);
        let old: Value = serde_json::from_str(&moved(&old.to_string(), folders)).unwrap();
        let new = ask(&app, name, old["path"].as_str().unwrap()).await;
        missing(&old["pages"], &new, name.clone(), &mut differences);
    }
    assert!(
        differences.is_empty(),
        "{} answers changed since the release:\n{}",
        differences.len(),
        differences.join("\n")
    );
}
#[tokio::test]
async fn every_screen_answers_what_the_release_answered() {
    compare_answers("offline", None).await;
}
/// The files the catalog knows, with their sizes, in a folder of the test's own.
#[cfg(unix)]
fn bring_files_back(state: &Path, folders: &Path) {
    let c = Connection::open(library(state)).unwrap();
    let mut roots = c.prepare("SELECT path FROM roots").unwrap();
    for root in roots.query_map([], |r| r.get::<_, String>(0)).unwrap() {
        std::fs::create_dir_all(root.unwrap()).unwrap();
    }
    let mut s = c.prepare("SELECT path,size,mtime FROM files WHERE availability<>'missing'").unwrap();
    let mut rows = s.query([]).unwrap();
    while let Some(r) = rows.next().unwrap() {
        let path = PathBuf::from(r.get::<_, String>(0).unwrap());
        assert!(path.starts_with(folders));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let file = std::fs::File::create(&path).unwrap();
        file.set_len(r.get::<_, i64>(1).unwrap() as u64).unwrap();
        let nanos: u64 = r.get::<_, String>(2).unwrap().parse().unwrap();
        file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_nanos(nanos)).unwrap();
    }
}
/// What a person entered or decided. Background work may refresh what it read from disk or from a provider, but
/// none of this.
#[cfg(unix)]
const PERSONAL: &[&str] = &[
    "works",
    "releases",
    "work_releases",
    "work_preferences",
    "resource_bindings",
    "resource_history",
    "custom_tags",
    "custom_tag_works",
    "custom_tag_entities",
    "curated_lists",
    "list_entries",
    "smart_lists",
    "list_folders",
    "list_details",
    "entity_overrides",
    "entity_favourites",
    "relation_overrides",
    "relation_corrections",
    "match_suggestions",
    "plans",
    "operations",
    "plan_origins",
    "plan_reversals",
    "quarantine",
    "membership_history",
    "grouping_history",
    "root_history",
    "translations",
    "bangumi_links",
    "bangumi_entity_links",
    "vndb_sync_links",
    "sessions",
];
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn background_work_after_the_upgrade_leaves_personal_data_alone() {
    let t = tempfile::tempdir().unwrap();
    let folders = std::fs::canonicalize(t.path()).unwrap().join("moved");
    let state = t.path().join("state");
    install(&state, Some(&folders));
    bring_files_back(&state, &folders);
    {
        // Matching and artwork downloads would ask the internet; the source watchers stay on.
        let c = Connection::open(library(&state)).unwrap();
        for statement in &answers()["quiet"].as_array().unwrap()[..2] {
            c.execute(statement.as_str().unwrap(), []).unwrap();
        }
    }
    let before = {
        let c = Connection::open(library(&state)).unwrap();
        c.execute_batch(INTENDED).unwrap();
        tables(&c)
    };
    let app = start(&state).unwrap();
    let services = crate::Services::start(app.clone()).unwrap();
    let scans = "SELECT count(*) FROM jobs WHERE kind='scan' AND state='completed'";
    let count = |app: &App, sql: &str| app.db.read().query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
    let released = count(&app, scans);
    for _ in 0..200 {
        let busy = count(&app, "SELECT count(*) FROM jobs WHERE state IN ('queued','running')");
        if busy == 0 && count(&app, scans) > released {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    assert!(count(&app, scans) > released, "the watcher never looked at the folder");
    services.request_stop();
    drop(services);
    let after = tables(&app.db.lock().unwrap());
    let only =
        |t: &Tables| PERSONAL.iter().filter_map(|n| Some((n.to_string(), t.get(*n)?.clone()))).collect();
    let (before, after): (Tables, Tables) = (only(&before), only(&after));
    assert_kept(&before, &after);
    let gone = count(&app, "SELECT count(*) FROM files WHERE availability='missing'");
    assert_eq!(gone, 1, "files that are on disk were marked missing");
}
#[cfg(unix)]
#[tokio::test]
async fn screens_answer_the_same_with_the_source_folders_online() {
    let t = tempfile::tempdir().unwrap();
    let folders = std::fs::canonicalize(t.path()).unwrap().join("moved");
    let state = t.path().join("files-only");
    install(&state, Some(&folders));
    bring_files_back(&state, &folders);
    compare_answers("online", Some(&folders)).await;
}

#[tokio::test]
async fn paired_devices_and_the_owner_can_still_sign_in() {
    let t = tempfile::tempdir().unwrap();
    install(t.path(), None);
    let app = start(t.path()).unwrap();
    let token = |name: &str| format!("{name:-<72}");
    for (name, status) in [("fixture-desktop-token", 200), ("fixture-revoked-token", 401)] {
        assert_eq!(ask_as(&app, &token(name), "GET", "/works", Value::Null).await.0, status, "{name}");
    }
    let signed_in = ask_as(&app, "", "POST", "/access/login", json!({"password":PASSWORD,"role":"owner"}));
    assert_eq!(signed_in.await.0, 200);
    let wrong =
        ask_as(&app, "", "POST", "/access/login", json!({"password":"not the password","role":"owner"}));
    assert_ne!(wrong.await.0, 200);
}
#[tokio::test]
async fn a_cover_chosen_from_disk_still_opens() {
    let t = tempfile::tempdir().unwrap();
    install(t.path(), None);
    let app = start(t.path()).unwrap();
    let cover: String = app
        .db
        .read()
        .query_row("SELECT cover FROM works WHERE cover LIKE 'local://%'", [], |r| r.get(0))
        .unwrap();
    let image = crate::artwork_library::image(t.path(), &cover).unwrap().unwrap();
    assert_eq!(image.mime, "image/png");
}
