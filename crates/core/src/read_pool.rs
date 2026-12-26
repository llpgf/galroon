//! A few read-only WAL connections beside the single writer.
//!
//! Every write goes through the one writer connection, so a scan, an import or a backup used to make each
//! page of the interface wait its turn. WAL readers never wait for the writer and always see whatever was
//! committed before they began, so a request that follows a finished write observes that write.
use rusqlite::{Connection, OpenFlags};
use std::{
    ops::Deref,
    path::PathBuf,
    sync::{Condvar, Mutex, MutexGuard},
    time::Duration,
};

/// Enough for a page that starts several requests at once; each idle reader keeps at most a 2 MB page cache.
const READERS: usize = 6;
/// How many of them the heavier catalog queries may hold, so small polled reads always find one free.
pub(crate) const HEAVY_READERS: usize = 4;
/// Page queries are prepared once per reader and reused.
const CACHED_STATEMENTS: usize = 48;
/// How long a read queues before it opens a connection of its own. Reads are short, so this only happens
/// when something holds every reader (for example a read nested inside others), which must not deadlock.
const MAX_WAIT: Duration = Duration::from_secs(5);

#[derive(Default)]
struct Slots {
    idle: Vec<Connection>,
    /// Pooled connections that exist, idle or borrowed.
    open: usize,
}
pub(crate) struct ReadPool {
    /// None for databases without a file of their own, which only the writer connection can see.
    path: Option<PathBuf>,
    slots: Mutex<Slots>,
    returned: Condvar,
}
impl ReadPool {
    pub(crate) fn new(path: Option<PathBuf>) -> Self {
        Self { path, slots: Default::default(), returned: Condvar::new() }
    }
    /// Borrow a reader inside its own read transaction, or None when this database can only be read
    /// through the writer.
    pub(crate) fn get(&self) -> Option<PooledReader<'_>> {
        let path = self.path.as_ref()?;
        let (connection, pooled) = match self.claim() {
            Claim::Idle(connection) => (connection, true),
            Claim::Open { pooled } => match open_reader(path) {
                Ok(connection) => (connection, pooled),
                Err(error) => {
                    if pooled {
                        self.forget_one();
                    }
                    crate::diagnostics::record("error", "db.reader", &error.to_string(), None);
                    return None;
                }
            },
        };
        let reader = PooledReader { pool: self, connection: Some(connection), pooled };
        // One transaction per borrow: several statements of one response then describe one moment,
        // as they did while the shared connection was locked. Dropping the reader on failure discards it.
        reader.execute_batch("BEGIN").ok()?;
        Some(reader)
    }
    fn claim(&self) -> Claim {
        let mut slots = self.slots();
        loop {
            if let Some(connection) = slots.idle.pop() {
                return Claim::Idle(connection);
            }
            if slots.open < READERS {
                slots.open += 1;
                return Claim::Open { pooled: true };
            }
            let (next, wait) = self
                .returned
                .wait_timeout(slots, MAX_WAIT)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            slots = next;
            if wait.timed_out() && slots.idle.is_empty() {
                return Claim::Open { pooled: false };
            }
        }
    }
    fn slots(&self) -> MutexGuard<'_, Slots> {
        self.slots.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
    fn give_back(&self, connection: Connection) {
        self.slots().idle.push(connection);
        self.returned.notify_one();
    }
    fn forget_one(&self) {
        self.slots().open -= 1;
        self.returned.notify_one();
    }
    #[cfg(test)]
    pub(crate) fn open_readers(&self) -> usize {
        self.slots().open
    }
}
enum Claim {
    Idle(Connection),
    Open { pooled: bool },
}
fn open_reader(path: &std::path::Path) -> rusqlite::Result<Connection> {
    // Read-only also means a reader never creates the database file, so a missing catalog is an error.
    let connection = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.set_prepared_statement_cache_capacity(CACHED_STATEMENTS);
    Ok(connection)
}
/// A borrowed reader. It ends its transaction and returns to the pool when dropped.
pub(crate) struct PooledReader<'a> {
    pool: &'a ReadPool,
    connection: Option<Connection>,
    pooled: bool,
}
impl Deref for PooledReader<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        self.connection.as_ref().expect("the connection is only taken on drop")
    }
}
impl Drop for PooledReader<'_> {
    fn drop(&mut self) {
        let Some(connection) = self.connection.take() else { return };
        if !self.pooled {
            return;
        }
        if reset(&connection) {
            self.pool.give_back(connection);
        } else {
            drop(connection);
            self.pool.forget_one();
        }
    }
}
/// Leave nothing of the last request behind. False when the connection should not be reused.
fn reset(connection: &Connection) -> bool {
    !std::thread::panicking()
        && connection.progress_handler(0, None::<fn() -> bool>).is_ok()
        && (connection.is_autocommit() || connection.execute_batch("ROLLBACK").is_ok())
}

/// A connection for reading: normally a pooled reader, or the writer when the database has no file to share.
/// Take only one at a time per thread, and never while holding the writer: the fallback locks the writer.
pub struct Reader<'a>(Source<'a>);
enum Source<'a> {
    Pooled(PooledReader<'a>),
    Writer(MutexGuard<'a, Connection>),
}
impl Drop for Reader<'_> {
    fn drop(&mut self) {
        // A read may install a cancellation handler; it must never interrupt a later write.
        if let Source::Writer(writer) = &self.0 {
            let _ = writer.progress_handler(0, None::<fn() -> bool>);
        }
    }
}
impl<'a> Reader<'a> {
    pub(crate) fn new(pool: &'a ReadPool, writer: &'a Mutex<Connection>) -> Self {
        Self(match pool.get() {
            Some(reader) => Source::Pooled(reader),
            None => Source::Writer(writer.lock().unwrap_or_else(std::sync::PoisonError::into_inner)),
        })
    }
}
impl Deref for Reader<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        match &self.0 {
            Source::Pooled(reader) => reader,
            Source::Writer(writer) => writer,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use std::time::Instant;
    fn catalog() -> (tempfile::TempDir, Db) {
        let t = tempfile::tempdir().unwrap();
        let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
        (t, db)
    }
    fn add_work(c: &Connection, id: &str) {
        c.execute("INSERT INTO works(id,title,original_title) VALUES(?1,?1,'')", [id]).unwrap();
    }
    fn works(c: &Connection) -> i64 {
        c.query_row("SELECT count(*) FROM works", [], |r| r.get(0)).unwrap()
    }
    #[test]
    fn a_read_sees_every_write_that_returned_before_it() {
        let (_t, db) = catalog();
        for i in 0..50 {
            add_work(&db.lock().unwrap(), &format!("w{i}"));
            assert_eq!(works(&db.read()), i + 1);
        }
    }
    #[test]
    fn reads_proceed_while_the_writer_is_held_and_ignore_its_open_transaction() {
        let (_t, db) = catalog();
        let mut writer = db.lock().unwrap();
        add_work(&writer, "saved");
        let tx = writer.transaction().unwrap();
        add_work(&tx, "pending");
        let reader = db.clone();
        assert_eq!(std::thread::spawn(move || works(&reader.read())).join().unwrap(), 1);
        tx.commit().unwrap();
        assert_eq!(works(&db.read()), 2);
    }
    #[test]
    fn one_borrow_is_one_snapshot() {
        let (_t, db) = catalog();
        let reader = db.read();
        assert_eq!(works(&reader), 0);
        add_work(&db.lock().unwrap(), "later");
        assert_eq!(works(&reader), 0);
        drop(reader);
        assert_eq!(works(&db.read()), 1);
    }
    #[test]
    fn readers_cannot_write() {
        let (_t, db) = catalog();
        assert!(db.read().execute("DELETE FROM works", []).is_err());
        assert!(db.read().execute_batch("CREATE TABLE extra(id)").is_err());
        add_work(&db.lock().unwrap(), "w");
    }
    #[test]
    fn the_pool_stays_bounded_and_a_nested_read_does_not_deadlock() {
        let (_t, db) = catalog();
        let held = (0..READERS).map(|_| db.read()).collect::<Vec<_>>();
        assert_eq!(db.open_readers(), READERS);
        let started = Instant::now();
        assert_eq!(works(&db.read()), 0);
        assert!(started.elapsed() >= MAX_WAIT);
        assert_eq!(db.open_readers(), READERS);
        drop(held);
        let started = Instant::now();
        for _ in 0..READERS * 3 {
            assert_eq!(works(&db.read()), 0);
        }
        assert!(started.elapsed() < MAX_WAIT);
        assert_eq!(db.open_readers(), READERS);
    }
    #[test]
    fn a_waiting_read_gets_the_next_reader_that_is_returned() {
        let (_t, db) = catalog();
        let mut held = (0..READERS).map(|_| db.read()).collect::<Vec<_>>();
        std::thread::scope(|scope| {
            let started = Instant::now();
            let waiting = scope.spawn(|| works(&db.read()));
            std::thread::sleep(Duration::from_millis(50));
            held.pop();
            assert_eq!(waiting.join().unwrap(), 0);
            assert!(started.elapsed() < MAX_WAIT);
        });
    }
    #[test]
    fn cancelled_and_panicking_reads_leave_no_trace_for_the_next_one() {
        let (_t, db) = catalog();
        {
            let c = db.read();
            c.progress_handler(1, Some(|| true)).unwrap();
            assert!(c.query_row("SELECT count(*) FROM sqlite_schema", [], |r| r.get::<_, i64>(0)).is_err());
        }
        assert_eq!(works(&db.read()), 0);
        let panicking = db.clone();
        assert!(std::thread::spawn(move || {
            let _c = panicking.read();
            panic!("expected by this test");
        })
        .join()
        .is_err());
        assert_eq!(db.open_readers(), 0);
        assert_eq!(works(&db.read()), 0);
        add_work(&db.lock().unwrap(), "w");
        assert_eq!(works(&db.read()), 1);
    }
    #[test]
    fn dropping_the_catalog_closes_every_connection_and_removes_the_wal() {
        let (t, db) = catalog();
        add_work(&db.lock().unwrap(), "w");
        let held = [db.read(), db.read()].map(|c| works(&c));
        assert_eq!(held, [1, 1]);
        let (file, wal) = (t.path().join("library.sqlite"), t.path().join("library.sqlite-wal"));
        assert!(wal.exists());
        drop(db);
        // SQLite removes the WAL only when the last connection closes and is able to checkpoint, so this
        // also proves that the writer closed after the readers.
        assert!(!wal.exists());
        assert!(!t.path().join("library.sqlite-shm").exists());
        std::fs::rename(&file, t.path().join("moved.sqlite")).unwrap();
    }
    #[test]
    fn read_routes_answer_while_a_long_write_holds_the_writer() {
        use crate::web_projection::{
            tests::{fixture, request, url},
            WEB_ROUTES,
        };
        let (_t, a, desktop, _) = fixture();
        // Reading a result renews its lease, a real write.
        let writes = ["/api/smart-lists/{id}/results"];
        let runtime =
            tokio::runtime::Builder::new_multi_thread().worker_threads(128).enable_all().build().unwrap();
        let routes = WEB_ROUTES.iter().map(|(route, _)| *route).filter(|route| !writes.contains(route));
        let routes = routes.map(|route| (route, url(&a, route))).collect::<Vec<_>>();
        let writer = a.db.lock().unwrap();
        let mut waiting = Vec::new();
        for (route, url) in routes {
            let (app, desktop) = (a.clone(), desktop.clone());
            let answer = runtime.spawn(async move {
                request(&app, crate::Transport::Loopback, "desktop", &desktop, "GET", &url).await
            });
            // A route that needs the writer never answers here. The others may take a while: the picture cache lets
            // one write go at a time in the whole process, and other tests write to it too.
            let answered =
                runtime.block_on(async { tokio::time::timeout(Duration::from_secs(20), answer).await });
            if answered.is_err() {
                waiting.push(route);
            }
        }
        drop(writer);
        assert!(waiting.is_empty(), "these wait for the writer: {waiting:?}");
    }
    #[test]
    fn databases_without_a_file_are_read_through_the_writer() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE works(id TEXT,title TEXT,original_title TEXT)").unwrap();
        let db = Db::new(c, std::path::Path::new(":memory:"));
        add_work(&db.lock().unwrap(), "w");
        assert_eq!(works(&db.read()), 1);
        db.read().progress_handler(1, Some(|| true)).unwrap();
        add_work(&db.lock().unwrap(), "x");
        assert_eq!((works(&db.read()), db.open_readers()), (2, 0));
    }
}
