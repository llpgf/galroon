use crate::{
    collection_catalog::SharedIndex,
    read_pool::{ReadPool, Reader},
    LockExt,
};
use rusqlite::{params, Connection};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};
/// The catalog: one writer connection behind a mutex plus a pool of read-only connections.
/// It dereferences to the writer, so `lock()` and `lock_or_recover()` are the way to write, and to read
/// inside a transaction that also writes. Use [`Db::read`] for everything that only reads.
#[derive(Clone)]
pub struct Db {
    // Declared before the writer so readers close first: SQLite then checkpoints and removes the WAL when
    // the writer, as the last connection, closes, and a restore can replace the files on Windows.
    readers: Arc<ReadPool>,
    writer: Arc<Mutex<Connection>>,
    collection: Arc<SharedIndex>,
}
impl Db {
    pub(crate) fn new(writer: Connection, path: &Path) -> Self {
        // SQLite reports no path for in-memory and temporary databases; other connections cannot see those.
        let shared = writer.path().is_some_and(|p| !p.is_empty());
        Self {
            readers: Arc::new(ReadPool::new(shared.then(|| path.to_path_buf()))),
            writer: Arc::new(Mutex::new(writer)),
            collection: Default::default(),
        }
    }
    /// The in-memory index behind collection queries. It learns of changes from the writer connection.
    pub(crate) fn collection(&self) -> &SharedIndex {
        &self.collection
    }
    /// A read-only view of everything committed so far, without waiting for the writer.
    /// Do not call this while holding `lock()` or another reader on the same thread.
    pub fn read(&self) -> Reader<'_> {
        Reader::new(&self.readers, &self.writer)
    }
    #[cfg(test)]
    pub(crate) fn open_readers(&self) -> usize {
        self.readers.open_readers()
    }
}
impl std::ops::Deref for Db {
    type Target = Mutex<Connection>;
    fn deref(&self) -> &Self::Target {
        &self.writer
    }
}
pub const SCHEMA_VERSION: i64 = 63;
pub fn open(path: &Path) -> anyhow_result::Result<Db> {
    if path.parent().is_some_and(|p| p.join("restore-incomplete").exists()) {
        return Err("This restore is incomplete. Restore the backup again to a new collection.".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut c = Connection::open(path)?;
    #[cfg(test)]
    crate::upgrade_tests::arm(&c);
    let version: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version > SCHEMA_VERSION {
        return Err(
            "This collection was created by a newer Galroon. Update the app before opening it.".into()
        );
    }
    let tables: i64 = c.query_row(
        "SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'",
        [],
        |r| r.get(0),
    )?;
    if version == 0 && tables > 0 {
        return Err("Unversioned database cannot be upgraded automatically".into());
    }
    if version > 0 && version < SCHEMA_VERSION {
        // Online backup includes committed WAL pages; it must succeed before any schema writes.
        let folder = path.parent().ok_or("Database has no parent")?.join("migration-backups");
        crate::plans::validate_chain(&folder)?;
        std::fs::create_dir_all(&folder)?;
        let snapshot = folder.join(format!("schema-{version}-{}-{}.sqlite", now(), id()));
        // It gets its name once it is complete, so a copy cut short by a crash or a full disk never passes for one.
        let partial = folder.join(PARTIAL_BACKUP);
        remove_partial_backup(&partial)?;
        c.backup(rusqlite::MAIN_DB, &partial, None)?;
        let saved = Connection::open(&partial)?;
        crate::backup::clean_credentials(&saved)?;
        saved.close().map_err(|(_, e)| e)?;
        std::fs::rename(&partial, &snapshot)?;
        prune_migration_backups(&folder, KEEP_MIGRATION_BACKUPS);
    }
    c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=OFF; PRAGMA busy_timeout=5000;")?;
    let tx = c.transaction()?;
    tx.execute_batch("
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS roots(id TEXT PRIMARY KEY,path TEXT NOT NULL UNIQUE,label TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'source');
    CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,state TEXT NOT NULL,spec TEXT NOT NULL,processed INTEGER NOT NULL DEFAULT 0,discovered INTEGER NOT NULL DEFAULT 0,bytes INTEGER NOT NULL DEFAULT 0,errors INTEGER NOT NULL DEFAULT 0,current_path TEXT NOT NULL DEFAULT '',message TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS jobs_created ON jobs(created);
    CREATE TABLE IF NOT EXISTS frontier(job_id TEXT NOT NULL REFERENCES jobs(id),path TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',PRIMARY KEY(job_id,path));
    CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,root_id TEXT NOT NULL REFERENCES roots(id),path TEXT NOT NULL,relative_path TEXT NOT NULL,size INTEGER NOT NULL,mtime TEXT NOT NULL,ext TEXT NOT NULL,seen_job TEXT NOT NULL,availability TEXT NOT NULL DEFAULT 'present',hash TEXT,UNIQUE(root_id,path));
    CREATE TABLE IF NOT EXISTS observations(job_id TEXT NOT NULL,file_id TEXT NOT NULL,PRIMARY KEY(job_id,file_id));
    CREATE TABLE IF NOT EXISTS resources(id TEXT PRIMARY KEY,root_id TEXT NOT NULL REFERENCES roots(id),relative_path TEXT NOT NULL,title TEXT NOT NULL,kind TEXT NOT NULL,work_id TEXT,release_label TEXT NOT NULL DEFAULT 'Unclassified edition',UNIQUE(root_id,relative_path));
    CREATE TABLE IF NOT EXISTS resource_files(resource_id TEXT NOT NULL REFERENCES resources(id),file_id TEXT NOT NULL REFERENCES files(id),PRIMARY KEY(resource_id,file_id));
    CREATE TABLE IF NOT EXISTS works(id TEXT PRIMARY KEY,title TEXT NOT NULL,original_title TEXT NOT NULL,vndb_id TEXT,description TEXT NOT NULL DEFAULT '',cover TEXT NOT NULL DEFAULT '',developer TEXT NOT NULL DEFAULT '',released TEXT NOT NULL DEFAULT '',tags TEXT NOT NULL DEFAULT '[]',status TEXT NOT NULL DEFAULT 'none',favorite INTEGER NOT NULL DEFAULT 0,notes TEXT NOT NULL DEFAULT '',source_json TEXT NOT NULL DEFAULT '{}',overrides TEXT NOT NULL DEFAULT '{}',revision INTEGER NOT NULL DEFAULT 1);
    CREATE INDEX IF NOT EXISTS files_root ON files(root_id);
    CREATE INDEX IF NOT EXISTS files_size ON files(size);
    CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY,kind TEXT NOT NULL,state TEXT NOT NULL,items TEXT NOT NULL,digest TEXT NOT NULL,created INTEGER NOT NULL,approved INTEGER);
    CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY,plan_id TEXT NOT NULL REFERENCES plans(id),source TEXT NOT NULL,target TEXT NOT NULL,state TEXT NOT NULL,fingerprint TEXT NOT NULL,error TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS plan_locations(plan_id TEXT PRIMARY KEY REFERENCES plans(id),resource_id TEXT NOT NULL REFERENCES resources(id),root_path TEXT NOT NULL,relative_path TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS quarantine(id TEXT PRIMARY KEY,plan_id TEXT NOT NULL,original TEXT NOT NULL,current TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'isolated');
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,job_id TEXT NOT NULL,code TEXT NOT NULL,payload TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,role TEXT NOT NULL,created INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
    ")?;
    // "Which resource has this file?" is asked for every file of a scan. An index changes no stored row and older
    // releases keep it up to date, so it needs no schema version, which would lock them out of the catalog.
    tx.execute_batch(
        "CREATE INDEX IF NOT EXISTS resource_files_file ON resource_files(file_id,resource_id);",
    )?;
    let has_aliases: bool = tx
        .prepare("PRAGMA table_info(works)")?
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?
        .iter()
        .any(|n| n == "aliases");
    if !has_aliases {
        tx.execute("ALTER TABLE works ADD COLUMN aliases TEXT NOT NULL DEFAULT '[]'", [])?;
    }
    let has_merge: bool = tx
        .prepare("PRAGMA table_info(works)")?
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?
        .iter()
        .any(|n| n == "merged_into");
    if !has_merge {
        tx.execute("ALTER TABLE works ADD COLUMN merged_into TEXT REFERENCES works(id)", [])?;
    }
    // Schema 44: a remake that VNDB files as a release of the original work gets its own card,
    // identified by the VNDB work plus that release. One card per (vndb_id, vndb_release).
    let has_release: bool = tx
        .prepare("PRAGMA table_info(works)")?
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?
        .iter()
        .any(|n| n == "vndb_release");
    if !has_release {
        tx.execute("ALTER TABLE works ADD COLUMN vndb_release TEXT", [])?;
    }
    // Schema 54: when a work first got a play status (unix seconds). Works that already had one keep NULL.
    let has_status_since: bool = tx
        .prepare("PRAGMA table_info(works)")?
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?
        .iter()
        .any(|n| n == "status_since");
    if !has_status_since {
        tx.execute("ALTER TABLE works ADD COLUMN status_since INTEGER", [])?;
    }
    // Every writer (edits, Bangumi/VNDB pulls, imports) goes through these, so none can forget the date.
    // Only the step from no status to a status counts: later changes, or clearing and re-setting, keep the first date.
    tx.execute_batch("CREATE TRIGGER IF NOT EXISTS work_status_since_update AFTER UPDATE OF status ON works WHEN OLD.status='none' AND NEW.status<>'none' AND NEW.status_since IS NULL BEGIN UPDATE works SET status_since=CAST(strftime('%s','now') AS INTEGER) WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS work_status_since_insert AFTER INSERT ON works WHEN NEW.status<>'none' AND NEW.status_since IS NULL BEGIN UPDATE works SET status_since=CAST(strftime('%s','now') AS INTEGER) WHERE id=NEW.id; END;")?;
    tx.execute_batch("DROP INDEX IF EXISTS work_vndb; CREATE UNIQUE INDEX IF NOT EXISTS work_vndb_release ON works(vndb_id,coalesce(vndb_release,'')) WHERE vndb_id IS NOT NULL AND vndb_id != '';")?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS grouping_history(id TEXT PRIMARY KEY,kind TEXT NOT NULL,source TEXT NOT NULL,target TEXT NOT NULL,resources TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS root_history(id TEXT PRIMARY KEY,root_id TEXT NOT NULL,old_path TEXT NOT NULL,new_path TEXT NOT NULL,created INTEGER NOT NULL);")?;
    crate::editions::migrate(&tx, version)?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS hash_entries(job_id TEXT NOT NULL REFERENCES jobs(id),file_id TEXT NOT NULL REFERENCES files(id),path TEXT NOT NULL,size INTEGER NOT NULL,mtime TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',sha256 TEXT,error TEXT NOT NULL DEFAULT '',attempts INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(job_id,file_id)); CREATE INDEX IF NOT EXISTS hash_job_state ON hash_entries(job_id,state);")?;
    crate::library_care::migrate(&tx)?;
    crate::access::migrate(&tx, version)?;
    crate::watching::migrate(&tx)?;
    crate::undo::migrate(&tx)?;
    crate::membership::migrate(&tx)?;
    crate::context::migrate(&tx)?;
    crate::automatch::migrate(&tx)?;
    crate::custom_tags::migrate(&tx)?;
    crate::tag_batches::migrate(&tx)?;
    crate::lists::migrate(&tx)?;
    crate::resource_page::migrate(&tx)?;
    crate::smart_lists::migrate(&tx)?;
    crate::list_shelf::migrate(&tx)?;
    crate::smart_snapshots::migrate(&tx)?;
    crate::entity_tags::migrate(&tx)?;
    crate::relation_overrides::migrate(&tx)?;
    crate::relation_correction_store::migrate(&tx)?;
    crate::relation_correction_index::migrate(&tx, version < 37)?;
    crate::entity_overrides::migrate(&tx)?;
    crate::artwork_references::migrate(&tx, version < 35)?;
    crate::entity_favourites::migrate(&tx)?;
    crate::smart_updates::migrate(&tx)?;
    crate::resource_members_page::migrate(&tx)?;
    if version < 40 {
        tx.execute("UPDATE smart_catalog_state SET revision=revision+1 WHERE singleton=1", [])?;
    }
    if version < 19 {
        crate::custom_tags::migrate_names(&tx)?;
    }
    let violations: i64 = tx.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
    if violations != 0 {
        return Err("Catalog foreign-key validation failed during migration".into());
    }
    crate::job_summary::migrate(&tx)?;
    crate::backup::migrate(&tx)?;
    crate::issues::migrate(&tx)?;
    crate::file_audit::migrate(&tx, version)?;
    crate::suggestions::migrate(&tx)?;
    crate::bangumi::migrate(&tx)?;
    crate::vndb_sync::migrate(&tx)?;
    migrate_added(&tx)?;
    crate::removed_works::migrate(&tx)?;
    crate::translation::migrate(&tx)?;
    crate::translation::terms::migrate(&tx)?;
    crate::catalog_changes::migrate(&tx)?;
    crate::collection_download::migrate(&tx, version < 48)?;
    if version > 0 && version < 53 {
        tx.execute("UPDATE works SET status='none',revision=revision+1,overrides=json_remove(overrides,'$.status') WHERE status='backlog' AND NOT EXISTS(SELECT 1 FROM bangumi_links b WHERE b.work_id=works.id AND b.base_status=1) AND NOT EXISTS(SELECT 1 FROM vndb_sync_links v WHERE v.work_id=works.id AND v.base_status=5)",[])?;
        // SQLite's DEFAULT-only schema edit: https://www.sqlite.org/lang_altertable.html
        let schema: i64 = tx.query_row("PRAGMA schema_version", [], |r| r.get(0))?;
        tx.pragma_update(None, "writable_schema", true)?;
        tx.execute(
            "UPDATE sqlite_schema SET sql=replace(sql,?1,?2) WHERE type='table' AND name='works'",
            params!["status TEXT NOT NULL DEFAULT 'backlog'", "status TEXT NOT NULL DEFAULT 'none'"],
        )?;
        tx.pragma_update(None, "schema_version", schema + 1)?;
        tx.pragma_update(None, "writable_schema", false)?;
        let integrity: String = tx.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        if integrity != "ok" {
            return Err(format!("Catalog integrity validation failed during migration: {integrity}").into());
        }
    }
    // Schema 56: a resource can also be a soundtrack, a drama or voice bonus, or save data.
    // Widening a CHECK keeps every stored row valid, so the table definition is edited in place.
    let bindings_sql: String = tx.query_row(
        "SELECT sql FROM sqlite_schema WHERE type='table' AND name='resource_bindings'",
        [],
        |r| r.get(0),
    )?;
    if bindings_sql.contains(crate::resource_kinds::OLD_ROLE_CHECK) {
        let schema: i64 = tx.query_row("PRAGMA schema_version", [], |r| r.get(0))?;
        tx.pragma_update(None, "writable_schema", true)?;
        tx.execute(
            "UPDATE sqlite_schema SET sql=replace(sql,?1,?2) WHERE type='table' AND name='resource_bindings'",
            params![crate::resource_kinds::OLD_ROLE_CHECK, crate::resource_kinds::ROLE_CHECK],
        )?;
        tx.pragma_update(None, "schema_version", schema + 1)?;
        tx.pragma_update(None, "writable_schema", false)?;
        let integrity: String = tx.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        if integrity != "ok" {
            return Err(format!("Catalog integrity validation failed during migration: {integrity}").into());
        }
    }
    // Later migrations also move data, so references are checked again once every step has run.
    let violations: i64 = tx.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
    if violations != 0 {
        return Err("Catalog foreign-key validation failed after migration".into());
    }
    tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    tx.execute("INSERT INTO settings(key,value) VALUES('schema_version',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[SCHEMA_VERSION.to_string()])?;
    tx.commit()?;
    c.pragma_update(None, "foreign_keys", true)?;
    // The default page cache of 2 MB holds a fraction of a large catalog, and a scan or match reads all of it again
    // and again. Preparing a statement on a table with triggers costs more than running it, so many are kept.
    c.pragma_update(None, "cache_size", -16 * 1024)?;
    c.set_prepared_statement_cache_capacity(128);
    crate::artwork_offline::settle(&c, None)?;
    c.execute("UPDATE jobs SET state='interrupted',message='Core restarted. Resume when ready.' WHERE state IN ('queued','running','pausing','cancelling')", [])?;
    c.execute("UPDATE frontier SET state='pending' WHERE state='running'", [])?;
    let db = Db::new(c, path);
    db.collection.watch(&db.lock_or_recover())?;
    Ok(db)
}
/// Schema 61: when a work joined the collection (unix seconds). For works from before, the history of their files
/// tells: a work was there at the latest when it was first given one, and also before every work with a higher row
/// number. Nothing is known about a collection without such a history, and it stays that way.
fn migrate_added(c: &Connection) -> rusqlite::Result<()> {
    let known: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('works') WHERE name='added_at')",
        [],
        |r| r.get(0),
    )?;
    if !known {
        // `catalog_changes` makes its trigger again with the new column.
        c.execute_batch(
            "DROP TRIGGER IF EXISTS catalog_changed_works_UPDATE; ALTER TABLE works ADD COLUMN added_at INTEGER",
        )?;
        let mut works = c
            .prepare("WITH first_file(work_id,created) AS MATERIALIZED (SELECT json_extract(b.value,'$.work_id'),min(h.created) FROM resource_history h JOIN json_each(CASE WHEN json_valid(h.after_json) THEN h.after_json ELSE '{}' END,'$.bindings') b GROUP BY 1) SELECT w.id,f.created FROM works w LEFT JOIN first_file f ON f.work_id=w.id ORDER BY w.rowid")?
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut later = None;
        for (_, at) in works.iter_mut().rev() {
            *at = match (*at, later) {
                (Some(at), Some(later)) => Some(std::cmp::min(at, later)),
                (at, later) => at.or(later),
            };
            later = *at;
        }
        // The newest have no file yet; they came after the last one that has.
        let mut earlier = None;
        let mut update = c.prepare("UPDATE works SET added_at=?2 WHERE id=?1")?;
        for (id, at) in &works {
            earlier = at.or(earlier);
            if let Some(at) = earlier {
                update.execute(params![id, at])?;
            }
        }
    }
    c.execute_batch("CREATE TRIGGER IF NOT EXISTS work_added_at AFTER INSERT ON works WHEN NEW.added_at IS NULL BEGIN UPDATE works SET added_at=CAST(strftime('%s','now') AS INTEGER) WHERE id=NEW.id; END;")
}
const PARTIAL_BACKUP: &str = "incomplete.partial";
fn remove_partial_backup(path: &Path) -> std::io::Result<()> {
    for suffix in ["", "-journal", "-wal", "-shm"] {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        match std::fs::remove_file(name) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}
/// Pre-migration snapshots kept per collection. Each upgrade adds one full copy of the catalog.
const KEEP_MIGRATION_BACKUPS: usize = 5;
/// Best effort: removes the oldest snapshots this module named schema-<version>-<time>-<id>.sqlite, nothing else.
fn prune_migration_backups(folder: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    let mut snapshots: Vec<(i64, std::path::PathBuf)> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_str()?.to_owned();
            let rest = name.strip_prefix("schema-")?.strip_suffix(".sqlite")?;
            let mut parts = rest.splitn(3, '-');
            parts.next()?.parse::<i64>().ok()?;
            let created = parts.next()?.parse::<i64>().ok()?;
            uuid::Uuid::parse_str(parts.next()?).ok()?;
            e.file_type().ok()?.is_file().then(|| (created, e.path()))
        })
        .collect();
    snapshots.sort();
    let excess = snapshots.len().saturating_sub(keep);
    for (_, path) in snapshots.into_iter().take(excess) {
        let _ = std::fs::remove_file(path);
    }
}
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs() as i64
}
pub fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub fn event(c: &Connection, job: &str, code: &str, payload: &serde_json::Value) -> rusqlite::Result<()> {
    c.prepare_cached("INSERT INTO events(job_id,code,payload,created) VALUES(?1,?2,?3,?4)")?
        .execute(params![job, code, payload.to_string(), now()])?;
    Ok(())
}
pub mod anyhow_result {
    pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migration_snapshots_keep_only_the_newest_few() {
        let t = tempfile::tempdir().unwrap();
        let folder = t.path();
        for created in 1..=7 {
            std::fs::write(folder.join(format!("schema-50-{created}-{}.sqlite", id())), b"x").unwrap();
        }
        for other in ["notes.txt", "schema-50-0-not-a-uuid.sqlite"] {
            std::fs::write(folder.join(other), b"keep").unwrap();
        }
        prune_migration_backups(folder, 5);
        let mut names: Vec<String> = std::fs::read_dir(folder)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(names.len(), 7);
        for created in [1, 2] {
            assert!(!names.iter().any(|n| n.starts_with(&format!("schema-50-{created}-"))));
        }
        assert!(names.contains(&"notes.txt".to_owned()));
    }
    #[test]
    fn migrations_snapshot_before_changes_and_reject_newer_databases() {
        let t = tempfile::tempdir().unwrap();
        let path = t.path().join("state/library.sqlite");
        let db = open(&path).unwrap();
        {
            let c = db.lock().unwrap();
            c.execute_batch("INSERT INTO works(id,title,original_title) VALUES('w','Saved work','Saved work'); INSERT INTO sessions(token_hash,role,created) VALUES('never-back-up-this-token','owner',1); DROP TABLE root_history; PRAGMA user_version=1;").unwrap();
        }
        drop(db);
        let db = open(&path).unwrap();
        let snapshots = std::fs::read_dir(path.parent().unwrap().join("migration-backups"))
            .unwrap()
            .collect::<std::io::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(snapshots.len(), 1);
        let saved = Connection::open(snapshots[0].path()).unwrap();
        assert_eq!(saved.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        assert_eq!(
            saved.query_row("SELECT title FROM works WHERE id='w'", [], |r| r.get::<_, String>(0)).unwrap(),
            "Saved work"
        );
        assert_eq!(saved.query_row("SELECT count(*) FROM sessions", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        db.lock().unwrap().pragma_update(None, "user_version", SCHEMA_VERSION + 1).unwrap();
        drop(db);
        assert!(open(&path).is_err());
        let future = Connection::open(&path).unwrap();
        assert_eq!(
            future.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(),
            SCHEMA_VERSION + 1
        );
    }
    #[test]
    fn incomplete_restore_is_never_opened() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("restore-incomplete"), b"").unwrap();
        assert!(open(&t.path().join("library.sqlite")).is_err());
        assert!(!t.path().join("library.sqlite").exists());
    }
}

#[cfg(test)]
mod pairing_migration_tests {
    use super::*;
    #[test]
    fn schema_44_pairing_codes_become_desktop_with_public_ids() {
        let t = tempfile::tempdir().unwrap();
        let path = t.path().join("collection.sqlite");
        let db = open(&path).unwrap();
        {
            let c = db.lock().unwrap();
            c.execute_batch("DROP TABLE pairing_codes; CREATE TABLE pairing_codes(hash TEXT PRIMARY KEY,name TEXT NOT NULL,expires INTEGER NOT NULL); INSERT INTO pairing_codes VALUES('first-secret-hash','Old desktop',9999999999),('second-secret-hash','Other desktop',9999999999); PRAGMA user_version=44; UPDATE settings SET value='44' WHERE key='schema_version';").unwrap();
        }
        drop(db);
        let db = open(&path).unwrap();
        let ids = {
            let c = db.lock().unwrap();
            assert_eq!(SCHEMA_VERSION, 63);
            assert_eq!(
                c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(),
                SCHEMA_VERSION
            );
            assert_eq!(
                c.query_row("SELECT value FROM settings WHERE key='schema_version'", [], |r| r
                    .get::<_, String>(0))
                    .unwrap(),
                SCHEMA_VERSION.to_string()
            );
            let mut s = c.prepare("SELECT id,role,hash FROM pairing_codes ORDER BY name").unwrap();
            let rows = s
                .query_map([], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
                })
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap();
            assert_eq!(rows.len(), 2);
            for (id, role, hash) in &rows {
                assert!(!id.is_empty());
                assert_ne!(id, hash);
                assert_eq!(role, "desktop");
            }
            assert_ne!(rows[0].0, rows[1].0);
            rows
        };
        drop(db);
        let db = open(&path).unwrap();
        assert_eq!(
            db.lock()
                .unwrap()
                .query_row("SELECT id FROM pairing_codes WHERE name='Old desktop'", [], |r| r
                    .get::<_, String>(0))
                .unwrap(),
            ids[0].0
        );
        let snapshots = std::fs::read_dir(t.path().join("migration-backups"))
            .unwrap()
            .collect::<std::io::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(snapshots.len(), 1);
        let saved = Connection::open(snapshots[0].path()).unwrap();
        assert_eq!(saved.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), 44);
        assert_eq!(
            saved.query_row("SELECT count(*) FROM pairing_codes", [], |r| r.get::<_, i64>(0)).unwrap(),
            0
        );
    }
}

#[cfg(test)]
mod play_status_migration_tests {
    use super::*;
    fn revisions(c: &Connection) -> (i64, i64, i64) {
        (
            crate::catalog_changes::seq(c).unwrap(),
            c.query_row("SELECT revision FROM smart_catalog_state", [], |r| r.get(0)).unwrap(),
            c.query_row("SELECT collection_revision FROM smart_catalog_state", [], |r| r.get(0)).unwrap(),
        )
    }
    #[test]
    fn works_from_before_schema_61_get_the_day_their_files_tell() {
        let t = tempfile::tempdir().unwrap();
        let path = t.path().join("library.sqlite");
        let db = open(&path).unwrap();
        db.lock().unwrap().execute_batch("DROP TRIGGER work_added_at; DROP TRIGGER catalog_changed_works_UPDATE; ALTER TABLE works DROP COLUMN added_at;
            INSERT INTO works(id,title,original_title) VALUES('early','A','A'),('wished','B','B'),('matched','C','C'),('late','D','D');
            INSERT INTO resource_history(id,resource_id,before_json,after_json,created) VALUES
                ('1','r','{}','{\"primary_work_id\":\"matched\",\"bindings\":[{\"work_id\":\"matched\"}]}',500),
                ('2','r','{}','{\"bindings\":[{\"work_id\":\"matched\"},{\"work_id\":\"early\"}]}',900),('3','r','{}','broken',1);
            PRAGMA user_version=60; UPDATE settings SET value='60' WHERE key='schema_version';").unwrap();
        drop(db);
        let db = open(&path).unwrap();
        let c = db.lock().unwrap();
        let added = |id: &str| {
            c.query_row("SELECT added_at FROM works WHERE id=?1", [id], |r| r.get::<_, Option<i64>>(0))
                .unwrap()
        };
        // Its first file came late, but it was there before the next one.
        assert_eq!(added("early"), Some(500));
        assert_eq!((added("wished"), added("matched"), added("late")), (Some(500), Some(500), Some(500)));
        c.execute_batch("INSERT INTO works(id,title,original_title) VALUES('new','E','E')").unwrap();
        assert!(added("new").unwrap() >= now() - 5);
    }
    #[test]
    fn schema_53_works_keep_no_first_status_date_until_they_get_one() {
        let t = tempfile::tempdir().unwrap();
        let path = t.path().join("library.sqlite");
        let db = open(&path).unwrap();
        db.lock().unwrap().execute_batch("DROP TRIGGER work_status_since_update; DROP TRIGGER work_status_since_insert; DROP TRIGGER catalog_changed_works_UPDATE; INSERT INTO works(id,title,original_title,status) VALUES('old','Old','Old','playing'),('fresh','Fresh','Fresh','none'); ALTER TABLE works DROP COLUMN status_since; PRAGMA user_version=53;").unwrap();
        drop(db);
        let db = open(&path).unwrap();
        let c = db.lock().unwrap();
        let since = |id: &str| {
            c.query_row("SELECT status_since FROM works WHERE id=?1", [id], |r| r.get::<_, Option<i64>>(0))
                .unwrap()
        };
        assert_eq!((since("old"), since("fresh")), (None, None));
        c.execute_batch("UPDATE works SET status='completed' WHERE id='old'; UPDATE works SET status='backlog' WHERE id='fresh';").unwrap();
        assert_eq!(since("old"), None);
        assert!(since("fresh").is_some());
    }
    #[test]
    fn schema_52_migrates_only_unsynced_backlog_and_changes_the_default() {
        let t = tempfile::tempdir().unwrap();
        let path = t.path().join("library.sqlite");
        let db = open(&path).unwrap();
        let before = {
            let c = db.lock().unwrap();
            c.execute_batch("INSERT INTO works(id,title,original_title,status,overrides) VALUES('plain','Plain','Plain','backlog','{\"status\":\"backlog\",\"notes\":\"keep\"}'),('bgm','Bangumi','Bangumi','backlog','{\"status\":\"backlog\"}'),('vn','VNDB','VNDB','backlog','{}'),('unbased','Unbased','Unbased','backlog','{}'),('playing','Playing','Playing','playing','{}'),('merged','Merged','Merged','backlog','{}'); UPDATE works SET merged_into='playing' WHERE id='merged'; INSERT INTO bangumi_links(work_id,subject_id,base_status) VALUES('bgm',1,1),('unbased',2,NULL); INSERT INTO vndb_sync_links(work_id,subject_id,base_status) VALUES('vn',1,5); INSERT INTO bangumi_remote VALUES(2,1,'{}');").unwrap();
            let schema: i64 = c.query_row("PRAGMA schema_version", [], |r| r.get(0)).unwrap();
            c.pragma_update(None, "writable_schema", true).unwrap();
            c.execute(
                "UPDATE sqlite_schema SET sql=replace(sql,?1,?2) WHERE type='table' AND name='works'",
                params!["status TEXT NOT NULL DEFAULT 'none'", "status TEXT NOT NULL DEFAULT 'backlog'"],
            )
            .unwrap();
            c.pragma_update(None, "schema_version", schema + 1).unwrap();
            c.pragma_update(None, "writable_schema", false).unwrap();
            c.pragma_update(None, "user_version", 52).unwrap();
            c.execute("UPDATE settings SET value='52' WHERE key='schema_version'", []).unwrap();
            revisions(&c)
        };
        drop(db);
        let db = open(&path).unwrap();
        let after = {
            let c = db.lock().unwrap();
            for (id, status, revision) in [
                ("plain", "none", 2),
                ("bgm", "backlog", 1),
                ("vn", "backlog", 1),
                ("unbased", "none", 2),
                ("playing", "playing", 1),
                ("merged", "none", 2),
            ] {
                assert_eq!(
                    c.query_row("SELECT status,revision FROM works WHERE id=?1", [id], |r| Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?
                    )))
                    .unwrap(),
                    (status.into(), revision)
                );
            }
            assert_eq!(
                c.query_row("SELECT overrides FROM works WHERE id='plain'", [], |r| r.get::<_, String>(0))
                    .unwrap(),
                "{\"notes\":\"keep\"}"
            );
            assert_eq!(
                c.query_row("SELECT json_extract(overrides,'$.status') FROM works WHERE id='bgm'", [], |r| r
                    .get::<_, String>(0))
                    .unwrap(),
                "backlog"
            );
            let after = revisions(&c);
            assert!(after.0 > before.0 && after.1 > before.1 && after.2 > before.2);
            c.execute("INSERT INTO works(id,title,original_title) VALUES('new','New','New')", []).unwrap();
            assert_eq!(
                c.query_row("SELECT status FROM works WHERE id='new'", [], |r| r.get::<_, String>(0))
                    .unwrap(),
                "none"
            );
            assert_eq!(c.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0)).unwrap(), "ok");
            assert_eq!(c.query_row("PRAGMA writable_schema", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
            c.execute("INSERT INTO works(id,title,original_title,status) VALUES('wanted','Wanted','Wanted','backlog')",[]).unwrap();
            revisions(&c)
        };
        drop(db);
        let db = open(&path).unwrap();
        let c = db.lock().unwrap();
        assert_eq!(revisions(&c), after);
        assert_eq!(
            c.query_row("SELECT status FROM works WHERE id='wanted'", [], |r| r.get::<_, String>(0)).unwrap(),
            "backlog"
        );
        assert_eq!(std::fs::read_dir(t.path().join("migration-backups")).unwrap().count(), 1);
    }
}
