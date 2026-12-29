//! Native notifications are hints. Only successful directory enumeration proves absence.
use crate::{
    db::{now, Db},
    plans, roots, scan, App,
};
use notify::{EventKind, RecursiveMode, Watcher};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread,
    time::{Duration, Instant, SystemTime},
};
type R<T> = Result<T, String>;
fn sql<T>(r: rusqlite::Result<T>) -> R<T> {
    r.map_err(|e| e.to_string())
}
const QUIET_SECONDS: i64 = 3;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct Change {
    scope: String,
    recursive: bool,
}
#[derive(Clone)]
struct Config {
    id: String,
    path: String,
    enabled: bool,
    exclude: Vec<String>,
    revision: i64,
    /// Galroon files into it and writes files of its own there.
    library: bool,
}
pub fn migrate(c: &Connection) -> R<()> {
    sql(c.execute_batch("CREATE TABLE IF NOT EXISTS source_watch(root_id TEXT PRIMARY KEY REFERENCES roots(id),path TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,exclude TEXT NOT NULL DEFAULT '[]',revision INTEGER NOT NULL DEFAULT 1,status TEXT NOT NULL DEFAULT 'starting',message TEXT NOT NULL DEFAULT '',needs_scan INTEGER NOT NULL DEFAULT 1,gap_after INTEGER NOT NULL DEFAULT 0,pending TEXT NOT NULL DEFAULT '[]',last_event INTEGER NOT NULL DEFAULT 0,job_id TEXT);"))
}
pub(crate) fn ensure(c: &Connection) -> R<()> {
    sql(c.execute("INSERT OR IGNORE INTO source_watch(root_id,path) SELECT id,path FROM roots", []))?;
    Ok(())
}
/// A source at a new location starts over: nothing scanned before counts for it. Whoever moves a source calls this in
/// the same step, so a scan asked for right after the move is not taken for an earlier one.
pub(crate) fn follow_moves(c: &Connection) -> R<()> {
    sql(c.execute("UPDATE source_watch SET path=(SELECT path FROM roots WHERE id=root_id),pending='[]',job_id=NULL,revision=revision+1,needs_scan=1,gap_after=(SELECT coalesce(max(rowid),0) FROM jobs),status='starting' WHERE path!=(SELECT path FROM roots WHERE id=root_id)",[]))?;
    Ok(())
}
pub fn status(c: &Connection, rid: &str) -> R<Value> {
    let mut status = sql(c.query_row("SELECT enabled,exclude,revision,status,message,needs_scan,pending,job_id,(SELECT state FROM jobs WHERE id=job_id) FROM source_watch WHERE root_id=?1",[rid],|r|Ok(json!({"enabled":r.get::<_,bool>(0)?,"exclude":serde_json::from_str::<Value>(&r.get::<_,String>(1)?).unwrap_or(json!([])),"revision":r.get::<_,i64>(2)?,"status":r.get::<_,String>(3)?,"message":r.get::<_,String>(4)?,"needs_scan":r.get::<_,bool>(5)?,"pending":serde_json::from_str::<Vec<Value>>(&r.get::<_,String>(6)?).unwrap_or_default().len(),"job_id":r.get::<_,Option<String>>(7)?,"job_state":r.get::<_,Option<String>>(8)?}))))?;
    crate::say::label(&mut status, "message");
    Ok(status)
}
#[derive(Deserialize)]
pub struct Edit {
    pub revision: i64,
    pub enabled: bool,
    pub exclude: Vec<String>,
}
fn valid_scope(s: &str) -> bool {
    !Path::new(s).is_absolute()
        && !s.contains(':')
        && !s.chars().any(|c| c.is_control())
        && !Path::new(s)
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::Prefix(_) | Component::RootDir))
}
pub fn configure(db: &Db, rid: &str, input: Edit) -> R<Value> {
    if input.exclude.len() > 100
        || input.exclude.iter().any(|s| s.is_empty() || s.len() > 1024 || !valid_scope(s))
    {
        return Err("Watch exclusions must be relative folders inside the source".into());
    }
    let c = db.lock().map_err(|e| e.to_string())?;
    ensure(&c)?;
    let n=sql(c.execute("UPDATE source_watch SET enabled=?2,exclude=?3,revision=revision+1,needs_scan=CASE WHEN ?2=0 AND exclude=?3 AND pending='[]' THEN needs_scan ELSE 1 END,gap_after=(SELECT coalesce(max(rowid),0) FROM jobs),pending='[]',job_id=CASE WHEN (SELECT state FROM jobs WHERE id=job_id) IN ('cancelled','failed','completed','superseded') THEN NULL ELSE job_id END,status='starting',message='' WHERE root_id=?1 AND revision=?4",params![rid,input.enabled,json!(input.exclude).to_string(),input.revision]))?;
    if n != 1 {
        return Err(crate::say::WATCH_CHANGED.into());
    }
    status(&c, rid)
}
fn gap(c: &Connection, rid: &str, message: &str) -> R<()> {
    sql(c.execute("UPDATE source_watch SET needs_scan=1,gap_after=(SELECT coalesce(max(rowid),0) FROM jobs),message=?2 WHERE root_id=?1",params![rid,message]))?;
    Ok(())
}
fn exclusions(app: &App, cfg: &Config) -> Vec<String> {
    let mut excluded = cfg.exclude.clone();
    if let Ok(rel) = app.state_dir.strip_prefix(&cfg.path) {
        if !rel.as_os_str().is_empty() {
            excluded.push(rel.to_string_lossy().into());
        }
    }
    excluded
}
fn inside(p: &Path, base: &Path) -> bool {
    #[cfg(windows)]
    {
        Path::new(&p.to_string_lossy().to_lowercase()).starts_with(base.to_string_lossy().to_lowercase())
    }
    #[cfg(not(windows))]
    {
        p.starts_with(base)
    }
}
fn merge(changes: &mut Vec<Change>, new: Change) {
    if changes.iter().any(|c| {
        c.scope == new.scope && (c.recursive || !new.recursive)
            || c.recursive && inside(Path::new(&new.scope), Path::new(&c.scope))
    }) {
        return;
    }
    changes.retain(|c| {
        !(c.scope == new.scope || new.recursive && inside(Path::new(&c.scope), Path::new(&new.scope)))
    });
    changes.push(new);
    changes.sort_by(|a, b| a.scope.cmp(&b.scope));
}
fn ignored(rel: &Path, exclude: &[String]) -> bool {
    crate::backup::protected_path(rel)
        || rel.components().any(|c| crate::scan::system_entry(&c.as_os_str().to_string_lossy()))
        || exclude.iter().any(|ex| inside(rel, Path::new(ex)))
}
fn hints(root: &Path, paths: &[PathBuf], cfg: &Config, state_dir: &Path) -> Vec<Change> {
    let mut changes = Vec::new();
    for path in paths {
        if inside(path, state_dir) {
            continue;
        }
        let Ok(rel) = path.strip_prefix(root) else {
            continue;
        };
        if !valid_scope(&rel.to_string_lossy()) || ignored(rel, &cfg.exclude) {
            continue;
        }
        if cfg.library && crate::info::own_path(rel) {
            continue;
        }
        // Root events never recursively walk the entire source. A new/moved-in directory
        // gets its own recursive scan; its parent is enumerated without visiting siblings.
        if !rel.as_os_str().is_empty() && path.is_dir() {
            merge(&mut changes, Change { scope: rel.to_string_lossy().into(), recursive: true });
        }
        let mut parent = path.parent().unwrap_or(root);
        while inside(parent, root) && !parent.is_dir() {
            parent = parent.parent().unwrap_or(root);
        }
        if let Ok(scope) = parent.strip_prefix(root) {
            merge(&mut changes, Change { scope: scope.to_string_lossy().into(), recursive: false });
        }
        if rel.as_os_str().is_empty() {
            merge(&mut changes, Change { scope: String::new(), recursive: false });
        }
    }
    changes
}
fn save_hints(c: &Connection, cfg: &Config, changes: Vec<Change>) -> R<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let current = sql(c
        .query_row(
            "SELECT pending FROM source_watch WHERE root_id=?1 AND revision=?2 AND enabled=1",
            params![cfg.id, cfg.revision],
            |r| r.get::<_, String>(0),
        )
        .optional())?;
    let Some(current) = current else {
        return Ok(());
    };
    let mut pending: Vec<Change> = serde_json::from_str(&current).map_err(|e| e.to_string())?;
    for change in changes {
        merge(&mut pending, change);
    }
    if pending.len() > 128 {
        gap(c, &cfg.id, "Too many changed folders. Run a manual scan to reconcile this source.")?;
        pending.clear();
    }
    sql(c.execute(
        "UPDATE source_watch SET pending=?2,last_event=?3 WHERE root_id=?1",
        params![cfg.id, json!(pending).to_string(), now()],
    ))?;
    Ok(())
}
fn enqueue(app: &App, cfg: &Config, stop: &AtomicBool, full: bool, reconcile: bool) -> R<Option<String>> {
    let _gate = app.mutation_lock.lock().map_err(|e| e.to_string())?;
    if stop.load(Ordering::SeqCst) {
        return Ok(None);
    }
    let mut c = app.db.lock().map_err(|e| e.to_string())?;
    let tx = sql(c.transaction())?;
    if roots::require_idle(&tx).is_err() {
        return Ok(None);
    }
    let saved:Option<(String,i64,Option<String>)>=sql(tx.query_row("SELECT pending,last_event,job_id FROM source_watch WHERE root_id=?1 AND revision=?2 AND enabled=1 AND status IN ('watching','polling')",params![cfg.id,cfg.revision],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional())?;
    let Some((saved, event, job)) = saved else {
        return Ok(None);
    };
    if let Some(j) = job {
        let state = sql(tx
            .query_row("SELECT state FROM jobs WHERE id=?1", [&j], |r| r.get::<_, String>(0))
            .optional())?;
        match state.as_deref() {
            Some("failed") if full => {
                sql(tx.execute("UPDATE source_watch SET job_id=NULL WHERE root_id=?1", [&cfg.id]))?;
            }
            Some("completed") | Some("superseded") | None => {
                sql(tx.execute("UPDATE source_watch SET job_id=NULL WHERE root_id=?1", [&cfg.id]))?;
            }
            Some("cancelled") => {
                sql(tx.execute("UPDATE source_watch SET enabled=0,revision=revision+1,status='disabled',needs_scan=1,message='Automatic updates stopped after cancellation. Enable watching to continue.' WHERE root_id=?1",[&cfg.id]))?;
                sql(tx.commit())?;
                return Ok(None);
            }
            _ => return Ok(None),
        }
    }
    if full&&sql(tx.query_row("SELECT EXISTS(SELECT 1 FROM jobs WHERE kind='scan' AND json_extract(spec,'$.root_id')=?1 AND state IN ('paused','interrupted'))",[&cfg.id],|r|r.get::<_,bool>(0)))?{return Ok(None);}
    if !full && now() - event < QUIET_SECONDS {
        sql(tx.commit())?;
        return Ok(None);
    }
    let mut pending: Vec<Change> = serde_json::from_str(&saved).map_err(|e| e.to_string())?;
    // First attachment, reconnects and notification gaps reconcile automatically.
    // Native reconciliation leaves failed/partial baselines for review; polling retries at its interval.
    let reconcile=reconcile&&sql(tx.query_row("SELECT needs_scan=1 AND NOT EXISTS(SELECT 1 FROM jobs j WHERE j.rowid>source_watch.gap_after AND j.kind='scan' AND json_extract(j.spec,'$.root_id')=source_watch.root_id AND json_extract(j.spec,'$.scope')='' AND (j.state IN ('failed','paused','interrupted') OR (j.state='completed' AND j.errors>0))) FROM source_watch WHERE root_id=?1",[&cfg.id],|r|r.get::<_,bool>(0)))?;
    if full || reconcile {
        pending.clear();
        pending.push(Change { scope: String::new(), recursive: true });
    }
    if pending.is_empty() {
        sql(tx.commit())?;
        return Ok(None);
    }
    let mut change = pending.remove(0);
    // If a queued directory disappeared, enumerate its nearest surviving parent.
    while !Path::new(&cfg.path).join(&change.scope).is_dir() {
        if change.scope.is_empty() {
            return Ok(None);
        }
        change.scope = Path::new(&change.scope).parent().unwrap_or(Path::new("")).to_string_lossy().into();
        change.recursive = false;
    }
    let j = scan::enqueue(
        &tx,
        scan::ScanSpec { root_id: cfg.id.clone(), scope: change.scope, exclude: exclusions(app, cfg) },
        change.recursive,
        true,
    )?;
    sql(tx.execute(
        "UPDATE source_watch SET pending=?2,job_id=?3 WHERE root_id=?1",
        params![cfg.id, json!(pending).to_string(), j],
    ))?;
    sql(tx.commit())?;
    Ok(Some(j))
}
type TopSnapshot = BTreeMap<String, (bool, Option<SystemTime>)>;
fn top_level_snapshot(root: &Path) -> Option<TopSnapshot> {
    let entries = std::fs::read_dir(root).ok()?;
    let mut map = BTreeMap::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Ok(meta) = entry.metadata() {
            map.insert(name, (meta.is_dir(), meta.modified().ok()));
        }
    }
    Some(map)
}
fn top_level_diff(root: &Path, previous: &TopSnapshot, current: &TopSnapshot) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for (name, info) in current {
        if previous.get(name) != Some(info) {
            paths.push(root.join(name));
        }
    }
    for name in previous.keys() {
        if !current.contains_key(name) {
            paths.push(root.join(name));
        }
    }
    paths
}
struct Attached<W: Watcher> {
    _watcher: W,
    rx: mpsc::Receiver<notify::Result<notify::Event>>,
    overflow: Arc<AtomicBool>,
    revision: i64,
    path: String,
    top_snapshot: TopSnapshot,
    next_top_check: Instant,
    failure: Option<String>,
}
struct Polling {
    revision: i64,
    next: Instant,
}
struct Runtime<W: Watcher> {
    attached: BTreeMap<String, Attached<W>>,
    retries: BTreeMap<String, (i64, Instant)>,
    polling: BTreeMap<String, Polling>,
}
impl<W: Watcher> Runtime<W> {
    fn new() -> Self {
        Self { attached: BTreeMap::new(), retries: BTreeMap::new(), polling: BTreeMap::new() }
    }
}
struct Options {
    /// Scan a source again after a gap in its notifications, such as the time Core was off.
    reconcile: bool,
    force_polling: bool,
    poll_interval: Duration,
    retry_interval: Duration,
    top_check_interval: Duration,
}
impl Options {
    fn from_values(force: Option<&str>, seconds: Option<&str>) -> Self {
        let interval =
            Duration::from_secs(seconds.and_then(|s| s.parse::<u64>().ok()).unwrap_or(900).max(60));
        Self {
            reconcile: true,
            force_polling: force == Some("1"),
            poll_interval: if Instant::now().checked_add(interval).is_some() {
                interval
            } else {
                Duration::from_secs(900)
            },
            retry_interval: Duration::from_secs(30),
            top_check_interval: Duration::from_secs(60),
        }
    }
    fn environment() -> Self {
        // For filesystems without inotify, and for N1 NAS fallback verification without
        // lowering the shared host's watch quota. No native watcher is created in this mode.
        Self::from_values(
            std::env::var("GALROON_WATCH_FORCE_POLLING").ok().as_deref(),
            std::env::var("GALROON_WATCH_POLL_SECONDS").ok().as_deref(),
        )
    }
}
fn attach<W: Watcher>(cfg: &Config) -> notify::Result<Attached<W>> {
    let (tx, rx) = mpsc::sync_channel(256);
    let overflow = Arc::new(AtomicBool::new(false));
    let full = overflow.clone();
    let mut watcher = W::new(
        move |event: notify::Result<notify::Event>| {
            if matches!(&event,Ok(e)if matches!(e.kind,EventKind::Access(_))) {
                return;
            }
            if tx.try_send(event).is_err() {
                full.store(true, Ordering::SeqCst);
            }
        },
        notify::Config::default(),
    )?;
    let root = Path::new(&cfg.path);
    watcher.watch(root, RecursiveMode::Recursive)?;
    let top_snapshot = top_level_snapshot(root).unwrap_or_default();
    Ok(Attached {
        _watcher: watcher,
        rx,
        overflow,
        revision: cfg.revision,
        path: cfg.path.clone(),
        top_snapshot,
        next_top_check: Instant::now() + Duration::from_secs(60),
        failure: None,
    })
}
/// Moves queued notifications into the saved hints. A backend error is kept for the loop to switch to polling.
fn drain_events<W: Watcher>(app: &App, cfg: &Config, a: &mut Attached<W>) -> R<()> {
    let root = Path::new(&cfg.path);
    let mut changed = Vec::new();
    let mut missed = a.overflow.swap(false, Ordering::SeqCst);
    for result in a.rx.try_iter().take(256) {
        match result {
            Ok(e) => {
                if e.need_rescan() || e.paths.is_empty() {
                    missed = true;
                }
                for hint in hints(root, &e.paths, cfg, &app.state_dir) {
                    merge(&mut changed, hint);
                }
            }
            Err(e) => {
                missed = true;
                a.failure.get_or_insert(e.to_string());
            }
        }
    }
    let c = app.db.lock().map_err(|e| e.to_string())?;
    if missed {
        gap(&c, &cfg.id, "Some file notifications were missed. Run a manual scan.")?;
    }
    save_hints(&c, cfg, changed)
}
/// Waits for an automatic scan while still draining every attached watcher, so a long scan (a large NAS source)
/// does not overflow the bounded notification channels and force another full rescan.
fn wait_draining<W: Watcher>(
    app: &App,
    configs: &[Config],
    runtime: &mut Runtime<W>,
    worker: thread::JoinHandle<()>,
) {
    while !worker.is_finished() {
        for (id, a) in runtime.attached.iter_mut() {
            if let Some(cfg) =
                configs.iter().find(|c| &c.id == id && c.revision == a.revision && c.path == a.path)
            {
                if let Err(error) = drain_events(app, cfg, a) {
                    eprintln!("Source watcher: {error}");
                }
            }
        }
        thread::sleep(Duration::from_millis(100));
    }
    let _ = worker.join();
}
fn polling<W: Watcher>(
    app: &App,
    cfg: &Config,
    runtime: &mut Runtime<W>,
    options: &Options,
    reason: &str,
) -> R<()> {
    let seconds = options.poll_interval.as_secs();
    let interval = if seconds > 0 && seconds.is_multiple_of(60) {
        format!("{} minutes", seconds / 60)
    } else {
        format!("{seconds} seconds")
    };
    let message = format!("File watching is unavailable ({reason}); scanning every {interval} instead.");
    let c = app.db.lock().map_err(|e| e.to_string())?;
    if !runtime.polling.get(&cfg.id).is_some_and(|p| p.revision == cfg.revision) {
        gap(&c, &cfg.id, &message)?;
        runtime.polling.insert(cfg.id.clone(), Polling { revision: cfg.revision, next: Instant::now() });
        crate::diagnostics::record("warn", "watch.polling", &message, None);
    }
    sql(c.execute(
        "UPDATE source_watch SET status='polling',message=?2 WHERE root_id=?1 AND revision=?3",
        params![cfg.id, message, cfg.revision],
    ))?;
    Ok(())
}
pub struct Service {
    stop: Arc<AtomicBool>,
    join: Option<thread::JoinHandle<()>>,
}
impl Service {
    pub fn request_stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        self.request_stop();
        if let Some(j) = self.join.take() {
            let _ = j.join();
        }
    }
}
pub fn start(app: App) -> R<Service> {
    {
        let c = app.db.lock().map_err(|e| e.to_string())?;
        ensure(&c)?;
        sql(c.execute("UPDATE source_watch SET status='starting',needs_scan=1,gap_after=(SELECT coalesce(max(rowid),0) FROM jobs),message='Core restarted. Scan to cover changes while it was offline.' WHERE enabled=1",[]))?;
    }
    let options = Options::environment();
    let stop = Arc::new(AtomicBool::new(false));
    let worker_stop = stop.clone();
    let join = thread::Builder::new()
        .name("galroon-source-watch".into())
        .spawn(move || {
            let mut runtime = Runtime::new();
            while !worker_stop.load(Ordering::SeqCst) {
                if let Err(error) = tick(
                    &app,
                    &worker_stop,
                    &mut runtime,
                    &options,
                    &mut attach::<notify::RecommendedWatcher>,
                ) {
                    eprintln!("Source watcher: {error}");
                }
                thread::sleep(Duration::from_millis(500));
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(Service { stop, join: Some(join) })
}
/// Only a later successful full scan with the same exclusions closes a notification gap.
fn close_gap(app: &App, cfg: &Config) -> R<()> {
    let c = app.db.lock().map_err(|e| e.to_string())?;
    let baseline:Option<String>=sql(c.query_row("SELECT j.spec FROM jobs j JOIN source_watch w ON w.root_id=?1 WHERE j.rowid>w.gap_after AND j.kind='scan' AND j.state='completed' AND j.errors=0 AND json_extract(j.spec,'$.root_id')=?1 AND json_extract(j.spec,'$.scope')='' AND coalesce(json_extract(j.spec,'$.recursive'),1)=1 ORDER BY j.rowid DESC LIMIT 1",[&cfg.id],|r|r.get(0)).optional())?;
    if let Some(s) = baseline {
        let spec: scan::ScanSpec = serde_json::from_str(&s).map_err(|e| e.to_string())?;
        if spec.exclude == cfg.exclude || spec.exclude == exclusions(app, cfg) {
            sql(c.execute("UPDATE source_watch SET needs_scan=0,message=CASE WHEN status IN ('polling','disabled') THEN message ELSE '' END WHERE root_id=?1",[&cfg.id]))?;
        }
    }
    Ok(())
}
fn tick<W: Watcher>(
    app: &App,
    stop: &AtomicBool,
    runtime: &mut Runtime<W>,
    options: &Options,
    create: &mut impl FnMut(&Config) -> notify::Result<Attached<W>>,
) -> R<()> {
    let configs = {
        let c = app.db.lock().map_err(|e| e.to_string())?;
        ensure(&c)?;
        follow_moves(&c)?;
        let mut s = sql(c.prepare(
            "SELECT root_id,path,enabled,exclude,revision,EXISTS(SELECT 1 FROM roots WHERE id=root_id AND role='managed') AND EXISTS(SELECT 1 FROM settings WHERE key='organization.layout') FROM source_watch ORDER BY last_event,root_id",
        ))?;
        let rows = sql(sql(s.query_map([], |r| {
            Ok(Config {
                id: r.get(0)?,
                path: r.get(1)?,
                enabled: r.get(2)?,
                exclude: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
                revision: r.get(4)?,
                library: r.get(5)?,
            })
        }))?
        .collect::<rusqlite::Result<Vec<_>>>())?;
        rows
    };
    let all = configs.clone();
    runtime.attached.retain(|id, _| configs.iter().any(|c| &c.id == id));
    runtime.retries.retain(|id, _| configs.iter().any(|c| &c.id == id));
    runtime.polling.retain(|id, _| configs.iter().any(|c| &c.id == id));
    for cfg in configs {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        if !cfg.enabled {
            runtime.attached.remove(&cfg.id);
            runtime.retries.remove(&cfg.id);
            runtime.polling.remove(&cfg.id);
            {
                let c = app.db.lock().map_err(|e| e.to_string())?;
                sql(c.execute("UPDATE source_watch SET status='disabled' WHERE root_id=?1", [&cfg.id]))?;
            }
            // Someone who scans by hand has done what the gap asked for.
            close_gap(app, &cfg)?;
            continue;
        }
        let root = Path::new(&cfg.path);
        if !root.is_dir() || plans::validate_chain(root).is_err() {
            let was = runtime.attached.remove(&cfg.id).is_some();
            runtime.polling.remove(&cfg.id);
            let c = app.db.lock().map_err(|e| e.to_string())?;
            if was {
                gap(&c, &cfg.id, "Source went offline. Reconnect it and scan to reconcile missed changes.")?;
            }
            sql(c.execute(
                "UPDATE source_watch SET status='offline',needs_scan=1 WHERE root_id=?1",
                [&cfg.id],
            ))?;
            continue;
        }
        if runtime.attached.get(&cfg.id).is_some_and(|a| a.path != cfg.path || a.revision != cfg.revision) {
            runtime.attached.remove(&cfg.id);
        }
        if options.force_polling {
            runtime.attached.remove(&cfg.id);
            polling(app, &cfg, runtime, options, "GALROON_WATCH_FORCE_POLLING=1")?;
        } else if !runtime.attached.contains_key(&cfg.id)
            && !runtime
                .retries
                .get(&cfg.id)
                .is_some_and(|(rev, until)| *rev == cfg.revision && Instant::now() < *until)
        {
            match create(&cfg) {
                Ok(watcher) => {
                    runtime.retries.remove(&cfg.id);
                    runtime.polling.remove(&cfg.id);
                    runtime.attached.insert(cfg.id.clone(), watcher);
                    let c = app.db.lock().map_err(|e| e.to_string())?;
                    gap(&c, &cfg.id, crate::say::WATCH_FIRST_SCAN.text)?;
                    sql(c.execute(
                        "UPDATE source_watch SET status='watching' WHERE root_id=?1 AND revision=?2",
                        params![cfg.id, cfg.revision],
                    ))?;
                }
                Err(e) => {
                    runtime
                        .retries
                        .insert(cfg.id.clone(), (cfg.revision, Instant::now() + options.retry_interval));
                    polling(app, &cfg, runtime, options, &e.to_string())?;
                }
            }
        }
        if let Some(a) = runtime.attached.get_mut(&cfg.id) {
            drain_events(app, &cfg, a)?;
            let backend_failed = a.failure.take();
            let mut changed = Vec::new();
            // Lightweight top-level sweep catches moves/downloads if native inotify misses an event (e.g. NAS/Btrfs).
            if Instant::now() >= a.next_top_check {
                a.next_top_check = Instant::now() + options.top_check_interval;
                if let Some(current) = top_level_snapshot(root) {
                    let diff = top_level_diff(root, &a.top_snapshot, &current);
                    a.top_snapshot = current;
                    for hint in hints(root, &diff, &cfg, &app.state_dir) {
                        merge(&mut changed, hint);
                    }
                }
            }
            {
                let c = app.db.lock().map_err(|e| e.to_string())?;
                save_hints(&c, &cfg, changed)?;
            }
            if let Some(reason) = backend_failed {
                runtime.attached.remove(&cfg.id);
                runtime
                    .retries
                    .insert(cfg.id.clone(), (cfg.revision, Instant::now() + options.retry_interval));
                polling(app, &cfg, runtime, options, &reason)?;
            }
        }
        close_gap(app, &cfg)?;
        let full = runtime.polling.get(&cfg.id).is_some_and(|p| Instant::now() >= p.next);
        // Share admission with manual scans, transfer/file plans and Core shutdown.
        if (full || runtime.attached.contains_key(&cfg.id)) && !stop.load(Ordering::SeqCst) {
            if let Some(job) = enqueue(app, &cfg, stop, full, options.reconcile)? {
                let db = app.db.clone();
                let worker = thread::Builder::new()
                    .name("galroon-watch-scan".into())
                    .spawn(move || scan::run(db, job))
                    .map_err(|e| e.to_string())?;
                wait_draining(app, &all, runtime, worker);
                // A busy admission leaves the deadline due. Retrying native watching never resets it.
                if let Some(p) = runtime.polling.get_mut(&cfg.id) {
                    p.next = Instant::now() + options.poll_interval;
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn short_options(force: bool) -> Options {
        Options {
            reconcile: false,
            force_polling: force,
            poll_interval: Duration::from_millis(10),
            retry_interval: Duration::from_secs(30),
            top_check_interval: Duration::from_millis(10),
        }
    }
    fn scans(app: &App) -> i64 {
        app.db
            .lock()
            .unwrap()
            .query_row("SELECT count(*) FROM jobs WHERE kind='scan'", [], |r| r.get(0))
            .unwrap()
    }
    #[test]
    fn polling_environment_defaults_and_minimum() {
        let default = Options::from_values(None, None);
        assert!(!default.force_polling);
        assert_eq!(default.poll_interval, Duration::from_secs(900));
        assert_eq!(Options::from_values(Some("1"), Some("2")).poll_interval, Duration::from_secs(60));
        assert!(Options::from_values(Some("1"), None).force_polling);
        assert!(!Options::from_values(Some("true"), None).force_polling);
        assert_eq!(Options::from_values(None, Some("1800")).poll_interval, Duration::from_secs(1800));
        assert_eq!(Options::from_values(None, Some("invalid")).poll_interval, default.poll_interval);
    }
    #[test]
    fn forced_polling_never_attaches_and_next_scan_finds_new_folder() {
        let (_t, app, cfg) = fixture();
        let mut runtime = Runtime::<notify::NullWatcher>::new();
        let options = short_options(true);
        let stop = AtomicBool::new(false);
        let mut never = |_: &Config| -> notify::Result<Attached<notify::NullWatcher>> {
            panic!("Forced polling must not create a watcher")
        };
        tick(&app, &stop, &mut runtime, &options, &mut never).unwrap();
        let count = scans(&app);
        {
            let c = app.db.lock().unwrap();
            let s = status(&c, &cfg.id).unwrap();
            assert_eq!(s["status"], "polling");
            assert!(s["message"].as_str().unwrap().contains("GALROON_WATCH_FORCE_POLLING=1"));
        }
        let folder = Path::new(&cfg.path).join("New Game");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("game.bin"), b"new").unwrap();
        // Keep the first check independent of machine speed, then exercise the real timer.
        runtime.polling.get_mut(&cfg.id).unwrap().next = Instant::now() + Duration::from_secs(60);
        tick(&app, &stop, &mut runtime, &options, &mut never).unwrap();
        assert_eq!(scans(&app), count);
        runtime.polling.get_mut(&cfg.id).unwrap().next = Instant::now() + options.poll_interval;
        thread::sleep(Duration::from_millis(20));
        tick(&app, &stop, &mut runtime, &options, &mut never).unwrap();
        assert_eq!(scans(&app), count + 1);
        let c = app.db.lock().unwrap();
        assert_eq!(
            c.query_row(
                "SELECT count(*) FROM files WHERE relative_path=?1",
                [Path::new("New Game").join("game.bin").to_str().unwrap()],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
        assert_eq!(
            c.query_row("SELECT count(*) FROM resources WHERE relative_path='New Game'", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        let spec: String =
            c.query_row("SELECT spec FROM jobs ORDER BY rowid DESC LIMIT 1", [], |r| r.get(0)).unwrap();
        let spec: Value = serde_json::from_str(&spec).unwrap();
        assert_eq!(spec["scope"], "");
        assert_eq!(spec["recursive"], true);
        assert_eq!(spec["automatic"], true);
        assert_eq!(status(&c, &cfg.id).unwrap()["status"], "polling");
        assert!(status(&c, &cfg.id).unwrap()["message"]
            .as_str()
            .unwrap()
            .contains("GALROON_WATCH_FORCE_POLLING=1"));
    }
    #[test]
    fn attachment_quota_failure_polls_without_resetting_deadline_and_recovers() {
        let (_t, app, cfg) = fixture();
        let mut runtime = Runtime::<notify::NullWatcher>::new();
        let options = short_options(false);
        let stop = AtomicBool::new(false);
        let mut attempts = 0;
        let mut create = |cfg: &Config| {
            attempts += 1;
            if attempts < 3 {
                Err(notify::Error::new(notify::ErrorKind::MaxFilesWatch))
            } else {
                attach::<notify::NullWatcher>(cfg)
            }
        };
        tick(&app, &stop, &mut runtime, &options, &mut create).unwrap();
        let deadline = runtime.polling[&cfg.id].next;
        {
            let c = app.db.lock().unwrap();
            let s = status(&c, &cfg.id).unwrap();
            assert_eq!(s["status"], "polling");
            assert!(s["message"]
                .as_str()
                .unwrap()
                .contains(&notify::Error::new(notify::ErrorKind::MaxFilesWatch).to_string()));
        }
        runtime.retries.clear();
        runtime.polling.get_mut(&cfg.id).unwrap().next = Instant::now() + Duration::from_secs(300);
        let future = runtime.polling[&cfg.id].next;
        tick(&app, &stop, &mut runtime, &options, &mut create).unwrap();
        assert_eq!(runtime.polling[&cfg.id].next, future);
        assert!(future > deadline);
        runtime.retries.clear();
        tick(&app, &stop, &mut runtime, &options, &mut create).unwrap();
        assert!(runtime.polling.is_empty());
        assert_eq!(attempts, 3);
        assert_eq!(status(&app.db.lock().unwrap(), &cfg.id).unwrap()["status"], "watching");
    }
    #[test]
    fn notifications_are_drained_while_an_automatic_scan_runs() {
        let (_t, app, cfg) = fixture();
        let mut runtime = Runtime::<notify::NullWatcher>::new();
        let mut a = attach::<notify::NullWatcher>(&cfg).unwrap();
        let (tx, rx) = mpsc::sync_channel(4);
        a.rx = rx;
        runtime.attached.insert(cfg.id.clone(), a);
        app.db.lock().unwrap().execute("UPDATE source_watch SET status='watching',message=''", []).unwrap();
        // Stands in for a long scan: it sends far more events than the channel holds, which only completes if the loop drains.
        let root = PathBuf::from(&cfg.path);
        let worker = thread::spawn(move || {
            for _ in 0..50 {
                tx.send(Ok(notify::Event::new(EventKind::Any).add_path(root.join("A/a.bin")))).unwrap();
            }
        });
        let (done_tx, done_rx) = mpsc::channel();
        let configs = vec![cfg.clone()];
        thread::scope(|scope| {
            scope.spawn(|| {
                wait_draining(&app, &configs, &mut runtime, worker);
                done_tx.send(()).unwrap();
            });
            done_rx
                .recv_timeout(Duration::from_secs(10))
                .expect("Notifications must be drained during the scan");
        });
        let c = app.db.lock().unwrap();
        let s = status(&c, &cfg.id).unwrap();
        assert_eq!(s["pending"], 1);
        assert_eq!(s["message"], "");
    }
    #[test]
    fn backend_failure_enters_polling_with_reason() {
        let (_t, app, cfg) = fixture();
        let mut runtime = Runtime::<notify::NullWatcher>::new();
        let options = short_options(false);
        let stop = AtomicBool::new(false);
        let mut create = |cfg: &Config| {
            let mut a = attach::<notify::NullWatcher>(cfg)?;
            let (tx, rx) = mpsc::channel();
            tx.send(Err(notify::Error::generic("backend disconnected"))).unwrap();
            a.rx = rx;
            Ok(a)
        };
        tick(&app, &stop, &mut runtime, &options, &mut create).unwrap();
        assert!(runtime.attached.is_empty());
        assert_eq!(scans(&app), 2);
        let c = app.db.lock().unwrap();
        let s = status(&c, &cfg.id).unwrap();
        assert_eq!(s["status"], "polling");
        assert!(s["message"].as_str().unwrap().contains("backend disconnected"));
    }
    #[test]
    fn polling_shares_manual_plan_and_shutdown_admission() {
        let (_t, app, cfg) = fixture();
        let mut runtime = Runtime::<notify::NullWatcher>::new();
        let options = short_options(true);
        let stop = AtomicBool::new(false);
        let manual = scan::create(
            &app.db,
            scan::ScanSpec { root_id: cfg.id.clone(), scope: String::new(), exclude: vec![] },
        )
        .unwrap();
        let count = scans(&app);
        tick(&app, &stop, &mut runtime, &options, &mut attach::<notify::NullWatcher>).unwrap();
        assert_eq!(scans(&app), count);
        assert!(enqueue(&app, &cfg, &stop, true, false).unwrap().is_none());
        app.db.lock().unwrap().execute("UPDATE jobs SET state='paused' WHERE id=?1", [&manual]).unwrap();
        assert!(enqueue(&app, &cfg, &stop, true, false).unwrap().is_none());
        app.db.lock().unwrap().execute("UPDATE jobs SET state='queued' WHERE id=?1", [&manual]).unwrap();
        scan::run(app.db.clone(), manual);
        let auto = enqueue(&app, &cfg, &stop, true, false).unwrap().unwrap();
        assert!(enqueue(&app, &cfg, &stop, true, false).unwrap().is_none());
        assert!(scan::create(
            &app.db,
            scan::ScanSpec { root_id: cfg.id.clone(), scope: String::new(), exclude: vec![] }
        )
        .is_err());
        scan::run(app.db.clone(), auto);
        assert!(enqueue(&app, &cfg, &AtomicBool::new(true), true, false).unwrap().is_none());
        app.db.lock().unwrap().execute("INSERT INTO plans(id,kind,state,items,digest,created) VALUES('busy','organize','executing','[]','test',1)",[]).unwrap();
        assert!(enqueue(&app, &cfg, &stop, true, false).unwrap().is_none());
    }
    #[test]
    fn enabled_intake_reconciles_initial_and_missed_changes_without_manual_scan() {
        let (_t, app, cfg) = fixture();
        {
            let c = app.db.lock().unwrap();
            gap(&c, &cfg.id, "Test gap").unwrap();
            c.execute("UPDATE source_watch SET status='watching'", []).unwrap();
        }
        let job = enqueue(&app, &cfg, &AtomicBool::new(false), false, true).unwrap().unwrap();
        scan::run(app.db.clone(), job.clone());
        let c = app.db.lock().unwrap();
        let spec: String = c.query_row("SELECT spec FROM jobs WHERE id=?1", [&job], |r| r.get(0)).unwrap();
        let value: Value = serde_json::from_str(&spec).unwrap();
        assert_eq!(value["scope"], "");
        assert_eq!(value["automatic"], true);
        assert_eq!(value["recursive"], true);
        // The same resources are not announced again by reconciliation scans.
        let notices: i64 = c
            .query_row("SELECT count(*) FROM events WHERE code='resource.discovered'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(notices, 2);
        c.execute("UPDATE jobs SET errors=1 WHERE id=?1", [&job]).unwrap();
        drop(c);
        assert!(enqueue(&app, &cfg, &AtomicBool::new(false), false, true).unwrap().is_none());
    }
    fn fixture() -> (tempfile::TempDir, App, Config) {
        let t = tempfile::tempdir().unwrap();
        let source = t.path().join("source");
        std::fs::create_dir_all(source.join("A/nested")).unwrap();
        std::fs::create_dir_all(source.join("B")).unwrap();
        for p in ["A/a.bin", "A/nested/b.bin", "B/outside.bin"] {
            std::fs::write(source.join(p), p.as_bytes()).unwrap();
        }
        let app = crate::initialize(t.path().join("state")).unwrap();
        app.db
            .lock()
            .unwrap()
            .execute("INSERT INTO settings(key,value) VALUES('auto_match_enabled','0')", [])
            .unwrap();
        let source = source.canonicalize().unwrap();
        {
            let c = app.db.lock().unwrap();
            c.execute(
                "INSERT INTO roots(id,path,label) VALUES('r',?1,'Watch fixture')",
                [source.to_str().unwrap()],
            )
            .unwrap();
            ensure(&c).unwrap();
        }
        let cfg = Config {
            id: "r".into(),
            path: source.to_string_lossy().into(),
            enabled: true,
            exclude: vec![],
            revision: 1,
            library: false,
        };
        let j =
            scan::create(&app.db, scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] })
                .unwrap();
        scan::run(app.db.clone(), j);
        (t, app, cfg)
    }
    fn pending(app: &App, cfg: &Config, changes: Vec<Change>) {
        let c = app.db.lock().unwrap();
        save_hints(&c, cfg, changes).unwrap();
        c.execute("UPDATE source_watch SET last_event=0,status='watching'", []).unwrap();
    }
    #[test]
    fn notifications_are_scoped_coalesced_and_exclude_internal_paths() {
        let (_t, app, mut cfg) = fixture();
        let root = Path::new(&cfg.path);
        cfg.exclude = vec!["B".into()];
        let paths = vec![
            root.join("A/nested/new.bin"),
            root.join("A/nested"),
            root.join("B/outside.bin"),
            root.join(".galroon-copy/files/a.bin"),
        ];
        let changes = hints(root, &paths, &cfg, &app.state_dir);
        assert!(changes.contains(&Change { scope: "A".into(), recursive: false }));
        assert!(changes.iter().any(|c| Path::new(&c.scope) == Path::new("A/nested") && c.recursive));
        assert_eq!(changes.len(), 2);
        // What Galroon writes about a work in the library is no news; anywhere else such a name is a file like others.
        let own = vec![root.join("index.html"), root.join("Studio/[2020-01-01] W/galroon.json")];
        assert_eq!(hints(root, &own, &cfg, &app.state_dir).len(), 1);
        cfg.library = true;
        assert!(hints(root, &own, &cfg, &app.state_dir).is_empty());
        let mut combined = changes;
        merge(&mut combined, Change { scope: "A".into(), recursive: true });
        assert_eq!(combined, vec![Change { scope: "A".into(), recursive: true }]);
        assert!(!valid_scope("../escape"));
        assert!(!valid_scope("C:\\escape"));
    }
    #[test]
    fn incremental_scan_does_not_visit_siblings_and_deletion_is_proven_by_parent() {
        let (_t, app, cfg) = fixture();
        let root = Path::new(&cfg.path);
        std::fs::remove_file(root.join("A/nested/b.bin")).unwrap();
        std::fs::remove_dir(root.join("A/nested")).unwrap();
        std::fs::write(root.join("A/new.bin"), b"new").unwrap();
        pending(&app, &cfg, vec![Change { scope: "A".into(), recursive: false }]);
        let j = enqueue(&app, &cfg, &AtomicBool::new(false), false, false).unwrap().unwrap();
        scan::run(app.db.clone(), j.clone());
        let c = app.db.lock().unwrap();
        let n: i64 =
            c.query_row("SELECT count(*) FROM observations WHERE job_id=?1", [&j], |r| r.get(0)).unwrap();
        assert_eq!(n, 2);
        let missing: String = c
            .query_row("SELECT availability FROM files WHERE relative_path LIKE '%b.bin'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(missing, "missing");
        let outside: String = c
            .query_row("SELECT availability FROM files WHERE relative_path LIKE '%outside.bin'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(outside, "present");
        assert_eq!(std::fs::read(root.join("B/outside.bin")).unwrap(), b"B/outside.bin");
    }
    #[test]
    fn queue_survives_reopen_and_respects_pause_cancel_and_shutdown() {
        let (t, app, cfg) = fixture();
        pending(&app, &cfg, vec![Change { scope: "A".into(), recursive: true }]);
        assert!(enqueue(&app, &cfg, &AtomicBool::new(true), false, false).unwrap().is_none());
        drop(app);
        let app = crate::initialize(t.path().join("state")).unwrap();
        let j = enqueue(&app, &cfg, &AtomicBool::new(false), false, false).unwrap().unwrap();
        app.db.lock().unwrap().execute("UPDATE jobs SET state='paused' WHERE id=?1", [&j]).unwrap();
        pending(&app, &cfg, vec![Change { scope: "B".into(), recursive: false }]);
        assert!(enqueue(&app, &cfg, &AtomicBool::new(false), false, false).unwrap().is_none());
        app.db.lock().unwrap().execute("UPDATE jobs SET state='cancelled' WHERE id=?1", [&j]).unwrap();
        assert!(enqueue(&app, &cfg, &AtomicBool::new(false), false, false).unwrap().is_none());
        let s = status(&app.db.lock().unwrap(), "r").unwrap();
        assert_eq!(s["enabled"], false);
        let enabled = configure(
            &app.db,
            "r",
            Edit { revision: s["revision"].as_i64().unwrap(), enabled: true, exclude: vec![] },
        )
        .unwrap();
        assert_eq!(enabled["job_id"], Value::Null);
    }
    #[test]
    fn overflow_requires_manual_scan_and_stale_settings_are_rejected() {
        let (_t, app, cfg) = fixture();
        let c = app.db.lock().unwrap();
        save_hints(
            &c,
            &cfg,
            (0..129).map(|i| Change { scope: format!("folder-{i}"), recursive: false }).collect(),
        )
        .unwrap();
        let s = status(&c, "r").unwrap();
        assert_eq!(s["pending"], 0);
        assert_eq!(s["needs_scan"], true);
        drop(c);
        configure(&app.db, "r", Edit { revision: 1, enabled: false, exclude: vec![] }).unwrap();
        assert!(configure(&app.db, "r", Edit { revision: 1, enabled: true, exclude: vec![] }).is_err());
        assert!(configure(
            &app.db,
            "r",
            Edit { revision: 2, enabled: true, exclude: vec!["../escape".into()] }
        )
        .is_err());
    }
    #[test]
    fn a_manual_scan_settles_a_source_that_is_not_watched() {
        let (_t, app, cfg) = fixture();
        let mut runtime = Runtime::<notify::NullWatcher>::new();
        let (options, stop) = (short_options(false), AtomicBool::new(false));
        let mut needs_scan = || {
            tick(&app, &stop, &mut runtime, &options, &mut attach::<notify::NullWatcher>).unwrap();
            status(&app.db.lock().unwrap(), "r").unwrap()["needs_scan"].clone()
        };
        let scan_all = |exclude: Vec<String>| {
            let job =
                scan::create(&app.db, scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude })
                    .unwrap();
            scan::run(app.db.clone(), job);
        };
        configure(&app.db, "r", Edit { revision: 1, enabled: false, exclude: vec!["Skip".into()] }).unwrap();
        assert_eq!(needs_scan(), true);
        // A scan with other exclusions looked at something else.
        scan_all(vec![]);
        assert_eq!(needs_scan(), true);
        scan_all(vec!["Skip".into()]);
        assert_eq!(needs_scan(), false);
        // Leaving everything as it is misses nothing; watching again starts with a fresh look.
        configure(&app.db, "r", Edit { revision: 2, enabled: false, exclude: vec!["Skip".into()] }).unwrap();
        assert_eq!(needs_scan(), false);
        // At a new location the earlier scan proves nothing.
        let moved = Path::new(&cfg.path).with_file_name("moved");
        std::fs::create_dir(&moved).unwrap();
        app.db
            .lock()
            .unwrap()
            .execute("UPDATE roots SET path=?1 WHERE id='r'", [moved.to_string_lossy()])
            .unwrap();
        assert_eq!(needs_scan(), true);
    }
    #[test]
    fn a_scan_right_after_a_move_settles_the_source() {
        let (_t, app, cfg) = fixture();
        let mut runtime = Runtime::<notify::NullWatcher>::new();
        let (options, stop) = (short_options(false), AtomicBool::new(false));
        configure(&app.db, "r", Edit { revision: 1, enabled: false, exclude: vec![] }).unwrap();
        let moved = Path::new(&cfg.path).with_file_name("moved");
        std::fs::rename(&cfg.path, &moved).unwrap();
        let preview = crate::roots::preview(&app.db, "r", &moved).unwrap();
        crate::roots::remap(&app.db, "r", &moved, &preview.digest).unwrap();
        // Quicker than the watcher, which looks twice a second.
        let spec = scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] };
        let job = scan::create(&app.db, spec).unwrap();
        scan::run(app.db.clone(), job);
        tick(&app, &stop, &mut runtime, &options, &mut attach::<notify::NullWatcher>).unwrap();
        assert_eq!(status(&app.db.lock().unwrap(), "r").unwrap()["needs_scan"], false);
    }
    #[test]
    fn top_level_safety_sweep_discovers_new_folder_even_without_native_events() {
        let (_t, app, cfg) = fixture();
        let mut runtime = Runtime::<notify::NullWatcher>::new();
        let options = short_options(false);
        let stop = AtomicBool::new(false);
        tick(&app, &stop, &mut runtime, &options, &mut attach::<notify::NullWatcher>).unwrap();
        let folder = Path::new(&cfg.path).join("Dropped Game");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("game.rar"), b"rar").unwrap();
        runtime.attached.get_mut(&cfg.id).unwrap().next_top_check = Instant::now() - Duration::from_secs(1);
        tick(&app, &stop, &mut runtime, &options, &mut attach::<notify::NullWatcher>).unwrap();
        // The sweep found the folder. Hold the next sweep off so a late timestamp update
        // (NTFS refreshes a parent's copy of a child's times lazily) cannot restart the quiet window.
        runtime.attached.get_mut(&cfg.id).unwrap().next_top_check =
            Instant::now() + Duration::from_secs(3600);
        // Quiet window elapses -> drain both parent check and scoped recursive folder scan.
        app.db
            .lock()
            .unwrap()
            .execute("UPDATE source_watch SET last_event=0 WHERE root_id=?1", [&cfg.id])
            .unwrap();
        tick(&app, &stop, &mut runtime, &options, &mut attach::<notify::NullWatcher>).unwrap();
        tick(&app, &stop, &mut runtime, &options, &mut attach::<notify::NullWatcher>).unwrap();
        let c = app.db.lock().unwrap();
        assert_eq!(
            c.query_row("SELECT count(*) FROM resources WHERE relative_path='Dropped Game'", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
}
