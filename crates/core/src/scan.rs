use crate::db::{event, id, now, Db};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize, Deserialize)]
pub struct ScanSpec {
    pub root_id: String,
    #[serde(default)]
    pub scope: String,
    #[serde(default)]
    pub exclude: Vec<String>,
}
/// NAS, OS and Galroon housekeeping entries: never part of a game resource.
/// `._*` covers macOS AppleDouble files and the `._DAV` WebDAV cache some NAS servers create.
pub fn system_entry(name: &str) -> bool {
    name.starts_with("._")
        || name.starts_with(".galroon-")
        || [
            "@eaDir",
            "#recycle",
            "#snapshot",
            ".snapshot",
            ".galroon",
            "@Recycle",
            ".@__thumb",
            ".DS_Store",
            ".AppleDouble",
            ".Spotlight-V100",
            ".Trashes",
            ".fseventsd",
            ".TemporaryItems",
            ".AppleDB",
            ".AppleDesktop",
            "Network Trash Folder",
            "Temporary Items",
            "$RECYCLE.BIN",
            "System Volume Information",
        ]
        .contains(&name)
        || ["thumbs.db", "desktop.ini"].contains(&name.to_ascii_lowercase().as_str())
}
/// Detaches housekeeping files catalogued before they were skipped (e.g. a NAS `._DAV` cache).
/// A resource left without files drops out of the collection; files, works and bindings are kept.
fn release_system_files(db: &Db, root_id: &str) -> Result<(), String> {
    let mut c = db.lock().map_err(|e| e.to_string())?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let rows: Vec<(String, String, String)> = {
        let mut s=tx.prepare("SELECT rf.resource_id,rf.file_id,f.relative_path FROM resource_files rf JOIN files f ON f.id=rf.file_id WHERE f.root_id=?1").map_err(|e|e.to_string())?;
        let r = s
            .query_map([root_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        r
    };
    let mut touched = std::collections::BTreeSet::new();
    for (rid, fid, _) in rows.into_iter().filter(|(_, _, rel)| {
        Path::new(rel).components().any(|p| system_entry(&p.as_os_str().to_string_lossy()))
    }) {
        tx.execute("DELETE FROM resource_files WHERE resource_id=?1 AND file_id=?2", params![rid, fid])
            .map_err(|e| e.to_string())?;
        touched.insert(rid);
    }
    for rid in touched {
        tx.execute("UPDATE resources SET revision=revision+1 WHERE id=?1", [rid])
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}
pub fn canonical(path: &Path) -> Result<PathBuf, String> {
    path.canonicalize().map_err(|e| e.to_string())
}
pub fn link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}
pub fn in_scope(root: &Path, scope: &str) -> Result<PathBuf, String> {
    let rel = Path::new(scope);
    if rel.is_absolute()
        || rel.components().any(|c| {
            matches!(
                c,
                std::path::Component::ParentDir
                    | std::path::Component::Prefix(_)
                    | std::path::Component::RootDir
            )
        })
    {
        return Err(crate::say::SCAN_SCOPE_RELATIVE.into());
    }
    let p = canonical(&root.join(rel))?;
    if !p.starts_with(root) || !p.is_dir() {
        return Err(crate::say::SCAN_SCOPE_NOT_FOLDER.into());
    }
    Ok(p)
}
pub fn create(db: &Db, spec: ScanSpec) -> Result<String, String> {
    let mut c = db.lock().map_err(|e| e.to_string())?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let jid = enqueue(&tx, spec, true, false)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(jid)
}
pub(crate) fn enqueue(
    c: &rusqlite::Connection,
    spec: ScanSpec,
    recursive: bool,
    automatic: bool,
) -> Result<String, String> {
    let root: String = c
        .query_row("SELECT path FROM roots WHERE id=?1", [&spec.root_id], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    crate::plans::validate_chain(Path::new(&root))?;
    let root = canonical(Path::new(&root))?;
    let start = in_scope(&root, &spec.scope)?;
    if crate::backup::protected_path(&start) {
        return Err(crate::say::SCAN_BACKUP_FOLDER.into());
    }
    crate::plans::validate_chain(&root.join(&spec.scope))?;
    crate::roots::require_files_idle(c)?;
    crate::automatch::step_aside(c)?;
    let start = utf8_path(&start)?;
    let jid = id();
    let mut payload = json!(spec);
    payload["recursive"] = json!(recursive);
    payload["automatic"] = json!(automatic);
    c.execute(
        "INSERT INTO jobs(id,kind,state,spec,created,updated) VALUES(?1,'scan','queued',?2,?3,?3)",
        params![jid, payload.to_string(), now()],
    )
    .map_err(|e| e.to_string())?;
    c.execute("INSERT INTO frontier(job_id,path) VALUES(?1,?2)", params![jid, start])
        .map_err(|e| e.to_string())?;
    Ok(jid)
}
fn state(db: &Db, jid: &str) -> String {
    db.lock()
        .ok()
        .and_then(|c| c.query_row("SELECT state FROM jobs WHERE id=?1", [jid], |r| r.get(0)).ok())
        .unwrap_or_else(|| "failed".into())
}
fn stop(db: &Db, jid: &str) -> bool {
    let s = state(db, jid);
    if s == "running" {
        return false;
    }
    if let Ok(c) = db.lock() {
        let target = if s == "pausing" {
            "paused"
        } else if s == "cancelling" {
            "cancelled"
        } else {
            &s
        };
        let _ = c.execute("UPDATE jobs SET state=?2,updated=?3 WHERE id=?1", params![jid, target, now()]);
    }
    true
}
fn utf8_path(path: &Path) -> Result<&str, String> {
    path.to_str().ok_or_else(|| crate::say::SCAN_NAME_SKIPPED.with(&[("name", &path.display())]))
}
fn error(db: &Db, jid: &str, path: &str, message: &str) {
    crate::diagnostics::record("error", "scan.error", message, Some(jid));
    if let Ok(mut c) = db.lock() {
        if let Ok(tx) = c.transaction() {
            let saved = (|| -> rusqlite::Result<()> {
                tx.execute(
                    "UPDATE jobs SET errors=errors+1,message=?2,updated=?3 WHERE id=?1",
                    params![jid, message, now()],
                )?;
                event(&tx, jid, "scan.error", &json!({"message":message}))?;
                crate::job_summary::record(&tx, jid, "failed", path, "yes")
            })();
            if saved.is_ok() {
                let _ = tx.commit();
            }
        }
    }
}
pub fn run(db: Db, jid: String) {
    crate::core_host::guard_job(&db.clone(), &jid.clone(), move || run_unguarded(db, jid))
}
fn run_unguarded(db: Db, jid: String) {
    if let Err(e) = run_inner(&db, &jid) {
        crate::diagnostics::record("error", "scan.failed", &e, Some(&jid));
        if let Ok(c) = db.lock() {
            let _ = c.execute(
                "UPDATE jobs SET state='failed',message=?2,updated=?3 WHERE id=?1",
                params![jid, e, now()],
            );
        }
    }
}
/// The walk alternates between looking and writing. Looking at the disk needs no lock and may be slow on a NAS;
/// what was found is then written in one transaction, so a scan costs a few commits a second instead of several per
/// file, and other writers get their turn in between. Either limit ends a batch: the first keeps the write short,
/// the second keeps progress visible and pausing quick on a slow disk.
const BATCH_ENTRIES: usize = 512;
/// Tests say what one batch holds, which must not depend on how fast the computer is.
const BATCH_TIME: std::time::Duration =
    std::time::Duration::from_millis(if cfg!(test) { 600_000 } else { 200 });
/// Folders taken from the queue at a time.
const BATCH_FOLDERS: usize = 128;

struct Seen {
    full: String,
    relative: String,
    size: i64,
    mtime: String,
    ext: String,
    /// The top folder is a bundle, see [`bundle`].
    split: bool,
    /// Folders at the start of `relative` that Galroon made; what follows is grouped as if it were at the top.
    own: usize,
}
struct Listed {
    dir: String,
    complete: bool,
    /// The names in it, or None for a folder that is deliberately not looked into.
    present: Option<Names>,
}
type Names = std::collections::HashSet<std::ffi::OsString>;
/// What the walk found since the last write.
struct Batch {
    files: Vec<Seen>,
    folders: Vec<String>,
    /// What was left out, and why.
    skipped: Vec<(String, &'static str)>,
    listed: Vec<Listed>,
    entries: usize,
    since: std::time::Instant,
}
impl Batch {
    fn new() -> Self {
        Self {
            files: vec![],
            folders: vec![],
            skipped: vec![],
            listed: vec![],
            entries: 0,
            since: std::time::Instant::now(),
        }
    }
    fn full(&self) -> bool {
        self.entries >= BATCH_ENTRIES || self.since.elapsed() >= BATCH_TIME
    }
}
struct Walk<'a> {
    db: &'a Db,
    jid: &'a str,
    spec: ScanSpec,
    root: PathBuf,
    recursive: bool,
    bundles: std::collections::HashMap<String, bool>,
    /// In a library that Galroon files into: which top folders are studios. None for a source.
    studios: Option<std::collections::HashMap<String, bool>>,
    batch: Batch,
}
fn run_inner(db: &Db, jid: &str) -> Result<(), String> {
    let (spec, root, recursive, library) = {
        let c = db.lock().map_err(|e| e.to_string())?;
        let (s, st): (String, String) = c
            .query_row("SELECT spec,state FROM jobs WHERE id=?1", [jid], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| e.to_string())?;
        if st != "queued" {
            return Ok(());
        }
        let recursive = serde_json::from_str::<serde_json::Value>(&s).map_err(|e| e.to_string())?
            ["recursive"]
            .as_bool()
            .unwrap_or(true);
        let spec: ScanSpec = serde_json::from_str(&s).map_err(|e| e.to_string())?;
        let root: String = c
            .query_row("SELECT path FROM roots WHERE id=?1", [&spec.root_id], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        c.execute(
            "UPDATE jobs SET state='running',updated=?2 WHERE id=?1 AND state='queued'",
            params![jid, now()],
        )
        .map_err(|e| e.to_string())?;
        let library = crate::filing::applies(&c, &spec.root_id)?;
        (spec, canonical(Path::new(&root))?, recursive, library)
    };
    let mut walk = Walk {
        db,
        jid,
        spec,
        root,
        recursive,
        bundles: Default::default(),
        studios: library.then(Default::default),
        batch: Batch::new(),
    };
    let walked = walk.run();
    // What was seen before a failure is kept, as it would be for a folder that was finished.
    let written = walk.write();
    if !walked? {
        return written;
    }
    written?;
    release_system_files(db, &walk.spec.root_id)?;
    let c = db.lock().map_err(|e| e.to_string())?;
    c.execute("UPDATE jobs SET state='completed',current_path='',message=CASE WHEN errors>0 THEN 'Scan completed with errors. Some folders could not be read.' ELSE 'Scan complete' END,updated=?2 WHERE id=?1",params![jid,now()]).map_err(|e|e.to_string())?;
    event(&c, jid, "scan.completed", &json!({})).map_err(|e| e.to_string())?;
    Ok(())
}
impl Walk<'_> {
    /// Visits every queued folder. False when the job was paused or cancelled.
    fn run(&mut self) -> Result<bool, String> {
        // Folders are taken in order and only their own subfolders are added, so nothing is left before the first one
        // of the last round. Starting there spares skipping over all finished folders again.
        let mut from = String::new();
        loop {
            if stop(self.db, self.jid) {
                return Ok(false);
            }
            let next: Vec<String> = {
                let c = self.db.lock().map_err(|e| e.to_string())?;
                let mut s = c.prepare_cached("SELECT path FROM frontier WHERE job_id=?1 AND path>=?2 AND state IN ('pending','running') ORDER BY path LIMIT ?3").map_err(|e| e.to_string())?;
                let rows = s
                    .query_map(params![self.jid, from, BATCH_FOLDERS as i64], |r| r.get(0))
                    .map_err(|e| e.to_string())?
                    .collect::<rusqlite::Result<_>>()
                    .map_err(|e| e.to_string())?;
                rows
            };
            let Some(first) = next.first() else { return Ok(true) };
            from = first.clone();
            for dir in next {
                if !self.visit(dir)? {
                    return Ok(false);
                }
            }
            self.write()?;
        }
    }
    /// Counts one more entry; a full batch is written. False when the job was paused or cancelled.
    fn step(&mut self) -> Result<bool, String> {
        self.batch.entries += 1;
        if !self.batch.full() {
            return Ok(true);
        }
        self.write()?;
        Ok(!stop(self.db, self.jid))
    }
    fn visit(&mut self, dir: String) -> Result<bool, String> {
        let dp = PathBuf::from(&dir);
        if crate::backup::protected_path(&dp) {
            self.batch.skipped.push((dir.clone(), "backup"));
            self.batch.listed.push(Listed { dir, complete: true, present: None });
            return self.step();
        }
        if !canonical(&dp)?.starts_with(&self.root)
            || link(&fs::symlink_metadata(&dp).map_err(|e| e.to_string())?)
        {
            return Err("Source directory changed or became a link".into());
        }
        let entries = match fs::read_dir(&dp) {
            Ok(e) => e,
            Err(e) => {
                error(self.db, self.jid, &dir, &format!("{dir}: {e}"));
                self.batch.listed.push(Listed { dir, complete: false, present: None });
                return self.step();
            }
        };
        let (mut complete, mut present) = (true, Names::new());
        for result in entries {
            match result {
                // Even unreadable or excluded children were seen. Never infer their absence.
                Ok(entry) => {
                    present.insert(entry.file_name());
                    complete &= self.look(&dir, &entry)?;
                }
                Err(e) => {
                    complete = false;
                    error(self.db, self.jid, &dir, &format!("{dir}: {e}"));
                }
            }
            if !self.step()? {
                return Ok(false);
            }
        }
        self.batch.listed.push(Listed { dir, complete, present: Some(present) });
        self.step()
    }
    /// False when the entry could not be read.
    fn look(&mut self, dir: &str, entry: &fs::DirEntry) -> Result<bool, String> {
        let path = entry.path();
        let filename = entry.file_name();
        let full = match utf8_path(&path) {
            Ok(p) => p,
            Err(message) => {
                error(self.db, self.jid, dir, &message);
                return Ok(false);
            }
        };
        let name = filename.to_str().ok_or("Invalid UTF-8 file name")?;
        let relative = utf8_path(path.strip_prefix(&self.root).map_err(|e| e.to_string())?)?.to_string();
        // What Galroon wrote about a work is not a part of it.
        if self.studios.is_some() && crate::info::own_path(Path::new(&relative)) {
            return Ok(true);
        }
        let left_out = if crate::backup::protected_path(&path) {
            Some("backup")
        } else if system_entry(name) {
            Some("system")
        } else if self.spec.exclude.iter().any(|ex| Path::new(&relative).starts_with(Path::new(ex))) {
            Some("excluded")
        } else {
            None
        };
        if let Some(reason) = left_out {
            self.batch.skipped.push((full.to_owned(), reason));
            return Ok(true);
        }
        let meta = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(e) => {
                error(self.db, self.jid, full, &format!("{}: {e}", path.display()));
                return Ok(false);
            }
        };
        if !link(&meta) && meta.is_dir() {
            if self.recursive {
                self.batch.folders.push(full.to_owned());
            }
            return Ok(true);
        }
        if link(&meta) || !meta.is_file() {
            self.batch.skipped.push((full.to_owned(), if link(&meta) { "link" } else { "special" }));
            return Ok(true);
        }
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|t| t.as_nanos().to_string())
            .unwrap_or_default();
        let ext = path.extension().and_then(|s| s.to_str()).map(str::to_lowercase).unwrap_or_default();
        let (own, split) = match self.studios {
            Some(_) => (self.own_folders(&relative), false),
            None => (0, self.in_bundle(&relative)?),
        };
        let size = meta.len() as i64;
        self.batch.files.push(Seen { full: full.to_owned(), relative, size, mtime, ext, split, own });
        Ok(true)
    }
    /// How many folders at the start of the path are those Galroon files into.
    fn own_folders(&mut self, relative: &str) -> usize {
        let (root, Some(studios)) = (&self.root, &mut self.studios) else { return 0 };
        let parts: Vec<&str> =
            Path::new(relative).components().filter_map(|p| p.as_os_str().to_str()).collect();
        crate::filing::own_depth(&parts, |top| {
            *studios.entry(top.to_owned()).or_insert_with(|| crate::filing::is_studio(&root.join(top)))
        })
    }
    fn in_bundle(&mut self, relative: &str) -> Result<bool, String> {
        let mut parts = Path::new(relative).components();
        let top = parts.next().ok_or("Invalid UTF-8 resource path")?.as_os_str();
        if parts.next().is_none() {
            return Ok(false);
        }
        let top = top.to_str().ok_or("Invalid UTF-8 resource path")?;
        if let Some(known) = self.bundles.get(top) {
            return Ok(*known);
        }
        let found = fs::read_dir(self.root.join(top)).is_ok_and(|entries| {
            let names = entries.filter_map(|e| e.ok()?.file_name().into_string().ok()).collect::<Vec<_>>();
            bundle(top, &names)
        });
        self.bundles.insert(top.to_owned(), found);
        Ok(found)
    }
    /// Writes the batch in one transaction. A crash before it ends leaves its folders queued, to be read again.
    fn write(&mut self) -> Result<(), String> {
        let batch = std::mem::replace(&mut self.batch, Batch::new());
        if batch.entries == 0 {
            return Ok(());
        }
        let mut c = self.db.lock().map_err(|e| e.to_string())?;
        let tx = c.transaction().map_err(|e| e.to_string())?;
        self.store(&tx, &batch).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }
    fn store(&self, c: &rusqlite::Connection, batch: &Batch) -> rusqlite::Result<()> {
        let mut progress = Progress::default();
        for (path, reason) in &batch.skipped {
            crate::job_summary::record(c, self.jid, "skipped", path, "yes")?;
            crate::job_summary::record(c, self.jid, crate::library_care::SKIP_REASON, path, reason)?;
        }
        for folder in &batch.folders {
            c.prepare_cached("INSERT OR IGNORE INTO frontier(job_id,path) VALUES(?1,?2)")?
                .execute(params![self.jid, folder])?;
        }
        for file in &batch.files {
            self.store_file(c, file, &mut progress)?;
        }
        for (rid, multipart) in &progress.grown {
            c.prepare_cached("UPDATE resources SET revision=revision+1,kind=CASE WHEN ?2 THEN 'multipart' ELSE kind END WHERE id=?1")?.execute(params![rid, multipart])?;
            c.prepare_cached("UPDATE works SET revision=revision+1 WHERE id IN (SELECT work_id FROM resource_bindings WHERE resource_id=?1)")?.execute([rid])?;
        }
        for rid in &progress.resources {
            crate::job_summary::resource(c, self.jid, rid)?;
        }
        for listed in &batch.listed {
            if let Some(present) = listed.present.as_ref().filter(|_| listed.complete) {
                self.mark_missing(c, &listed.dir, present)?;
            }
            c.prepare_cached("UPDATE frontier SET state=?3 WHERE job_id=?1 AND path=?2")?
                .execute(params![self.jid, listed.dir, if listed.complete { "done" } else { "error" }])?;
        }
        let current = batch.listed.last().map(|l| l.dir.as_str());
        c.prepare_cached("UPDATE jobs SET processed=processed+?2,discovered=discovered+?2,bytes=bytes+?3,current_path=coalesce(?4,current_path),updated=?5 WHERE id=?1")?.execute(params![self.jid, progress.files, progress.bytes, current, now()])?;
        Ok(())
    }
    fn store_file(
        &self,
        c: &rusqlite::Connection,
        file: &Seen,
        progress: &mut Progress,
    ) -> rusqlite::Result<()> {
        let prior: Option<(String, i64, String, String)> = c
            .prepare_cached("SELECT id,size,mtime,availability FROM files WHERE root_id=?1 AND path=?2")?
            .query_row(params![self.spec.root_id, file.full], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .optional()?;
        let changed =
            prior.as_ref().is_some_and(|(_, size, mtime, _)| *size != file.size || *mtime != file.mtime);
        let known = prior.as_ref().is_some_and(|(.., availability)| !changed && availability == "present");
        // A file that is as the catalog has it is not written again: every write to `files` tells smart lists and
        // open windows that something changed.
        let fid = match prior {
            Some((fid, ..)) if known => fid,
            Some((fid, ..)) => {
                c.prepare_cached("UPDATE files SET hash=CASE WHEN ?5 THEN NULL ELSE hash END,size=?2,mtime=?3,seen_job=?4,availability='present' WHERE id=?1")?.execute(params![fid, file.size, file.mtime, self.jid, changed])?;
                fid
            }
            None => {
                let fid = id();
                c.prepare_cached("INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)")?.execute(params![fid, self.spec.root_id, file.full, file.relative, file.size, file.mtime, file.ext, self.jid])?;
                crate::job_summary::record(c, self.jid, "new_files", &fid, "yes")?;
                fid
            }
        };
        if changed {
            // A changed observation invalidates revision-pinned reviews; identical rescans keep them.
            c.prepare_cached("UPDATE resources SET revision=revision+1 WHERE id IN (SELECT resource_id FROM resource_files WHERE file_id=?1)")?.execute([&fid])?;
            let new_here = c.prepare_cached("SELECT EXISTS(SELECT 1 FROM job_summary_entries WHERE job_id=?1 AND dimension='new_files' AND subject=?2)")?.query_row(params![self.jid, fid], |r| r.get::<_, bool>(0))?;
            if !new_here {
                crate::job_summary::record(c, self.jid, "updated_files", &fid, "yes")?;
            }
        }
        // Counted once a job, also when a resumed scan reads a folder again.
        let counted = c
            .prepare_cached("INSERT OR IGNORE INTO observations(job_id,file_id) VALUES(?1,?2)")?
            .execute(params![self.jid, fid])?;
        if counted > 0 {
            progress.files += 1;
            progress.bytes += file.size;
        }
        self.store_membership(c, file, &fid, progress)?;
        let mut memberships = c.prepare_cached("SELECT resource_id FROM resource_files WHERE file_id=?1")?;
        for rid in memberships.query_map([&fid], |r| r.get::<_, String>(0))? {
            progress.resources.insert(rid?);
        }
        Ok(())
    }
    /// Puts a file that belongs to no resource into the one its place in the source stands for.
    fn store_membership(
        &self,
        c: &rusqlite::Connection,
        file: &Seen,
        fid: &str,
        progress: &mut Progress,
    ) -> rusqlite::Result<()> {
        let (relative, split) = (file.relative.as_str(), file.split);
        let parts: Vec<&str> =
            Path::new(relative).components().filter_map(|p| p.as_os_str().to_str()).collect();
        let (above, parts) = parts.split_at(file.own);
        let top = parts[0];
        // Keep previously confirmed resource membership when scanning an organized tree.
        let existing: Option<String> = c
            .prepare_cached(
                "SELECT resource_id FROM resource_files WHERE file_id=?1 ORDER BY resource_id LIMIT 1",
            )?
            .query_row([fid], |r| r.get(0))
            .optional()?;
        if let Some(old) = existing {
            if !split {
                return Ok(());
            }
            // An earlier scan grouped a bundle folder as one resource. Release its files while nobody has bound or regrouped it.
            let unclaimed: bool = c.prepare_cached("SELECT relative_path=?2 AND manual_group=0 AND work_id IS NULL AND NOT EXISTS(SELECT 1 FROM resource_bindings b WHERE b.resource_id=r.id) FROM resources r WHERE id=?1")?.query_row(params![old, top], |r| r.get(0))?;
            if !unclaimed {
                return Ok(());
            }
            c.prepare_cached("DELETE FROM resource_files WHERE resource_id=?1 AND file_id=?2")?
                .execute(params![old, fid])?;
            c.prepare_cached("UPDATE resources SET revision=revision+1 WHERE id=?1")?.execute([&old])?;
        }
        let own_name = parts.len() == 1 || (split && parts.len() == 2);
        let volume = if own_name { crate::multipart::part(relative) } else { None };
        let resource_path = if let Some(p) = &volume {
            p.entry.clone()
        } else if split {
            // Joined the way the platform does, as stored paths are.
            Path::new(top).join(parts[1]).to_string_lossy().into_owned()
        } else if parts.len() > 1 {
            above.iter().chain([&top]).collect::<PathBuf>().to_string_lossy().into_owned()
        } else {
            relative.to_owned()
        };
        let kind = if parts.len() > 2 || (parts.len() > 1 && !split) {
            "directory"
        } else if volume.as_ref().is_some_and(|p| p.numbered) {
            "multipart"
        } else if ["rar", "zip", "7z", "001"].contains(&file.ext.as_str()) {
            "archive"
        } else if ["iso", "mds", "mdf", "cue", "bin"].contains(&file.ext.as_str()) {
            "disc"
        } else {
            "file"
        };
        let mut find = c.prepare_cached(
            "SELECT id FROM resources WHERE root_id=?1 AND relative_path=?2 AND manual_group=0",
        )?;
        let known: Option<String> =
            find.query_row(params![self.spec.root_id, resource_path], |r| r.get(0)).optional()?;
        let rid = match known {
            Some(rid) => rid,
            None => {
                let rid = id();
                let name = Path::new(&resource_path).file_name().and_then(|n| n.to_str());
                let title = clean_title(name.unwrap_or(&resource_path));
                c.prepare_cached(
                    "INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES(?1,?2,?3,?4,?5)",
                )?
                .execute(params![rid, self.spec.root_id, resource_path, title, kind])?;
                crate::job_summary::record(c, self.jid, "new_resources", &rid, "yes")?;
                let details = json!({"resource_id":rid,"root_id":self.spec.root_id});
                event(c, self.jid, "resource.discovered", &details)?;
                rid
            }
        };
        c.prepare_cached("INSERT OR IGNORE INTO resource_files(resource_id,file_id) VALUES(?1,?2)")?
            .execute(params![rid, fid])?;
        *progress.grown.entry(rid).or_default() |= kind == "multipart";
        Ok(())
    }
    /// A successfully enumerated parent proves an absent child or subtree is missing.
    /// Entries we skipped or could not read remain unknown, never deleted from the catalog.
    fn mark_missing(&self, c: &rusqlite::Connection, dir: &str, present: &Names) -> rusqlite::Result<()> {
        let (from, to) = below(dir);
        let mut missing: Vec<String> = Vec::new();
        {
            let mut s = c.prepare_cached("SELECT id,path FROM files WHERE root_id=?1 AND path>=?3 AND path<?4 AND seen_job!=?2 AND availability IN ('present','unverified')")?;
            let mut rows = s.query(params![self.spec.root_id, self.jid, from, to])?;
            while let Some(row) = rows.next()? {
                let path = Path::new(row.get_ref(1)?.as_str()?);
                let child = path.strip_prefix(dir).ok().and_then(|p| p.components().next());
                if child.is_none_or(|child| present.contains(child.as_os_str())) {
                    continue;
                }
                let Ok(relative) = path.strip_prefix(&self.root) else { continue };
                let excluded = crate::backup::protected_path(path)
                    || self.spec.exclude.iter().any(|ex| relative.starts_with(Path::new(ex)))
                    || relative.components().any(|part| system_entry(&part.as_os_str().to_string_lossy()));
                if !excluded {
                    missing.push(row.get(0)?);
                }
            }
        }
        for fid in missing {
            c.prepare_cached("UPDATE resources SET revision=revision+1 WHERE id IN (SELECT resource_id FROM resource_files WHERE file_id=?1)")?.execute([&fid])?;
            c.prepare_cached("UPDATE files SET availability='missing' WHERE id=?1")?.execute([fid])?;
        }
        Ok(())
    }
}
#[derive(Default)]
struct Progress {
    files: i64,
    bytes: i64,
    /// Resources that gained files, and whether one of them is a numbered volume.
    grown: std::collections::BTreeMap<String, bool>,
    /// Every resource with a file in this batch.
    resources: std::collections::BTreeSet<String>,
}
/// The range of stored paths inside a folder, for the index on (root_id,path).
pub(crate) fn below(dir: &str) -> (String, String) {
    let separator = std::path::MAIN_SEPARATOR;
    let inside = dir.strip_suffix(separator).unwrap_or(dir);
    let after = char::from(separator as u8 + 1);
    (format!("{inside}{separator}"), format!("{inside}{after}"))
}
/// A folder that collects several works' own releases — children such as
/// `[240830][1297042][WAFFLE] 善悪 …特典.rar` and `[241025][1297034][WAFFLE] 恋愛弱者な… .rar` — is a bundle:
/// each direct child becomes its own resource so each can be matched to its own work.
/// A folder named as a release itself, or whose labelled children are all one work, is never a bundle.
pub fn bundle(folder: &str, children: &[String]) -> bool {
    let label = crate::re!(r"^(?:\([^)]*\)\s*)?\[\d{6,8}\]");
    if label.is_match(folder) {
        return false;
    }
    let mut works: Vec<(String, String)> = Vec::new();
    for child in children.iter().filter(|c| label.is_match(c)) {
        let key = crate::matching::normalized(&crate::matching::clean_name(child));
        if key.chars().count() < 2 {
            continue;
        }
        // Children of one work share their leading title word (桜花裁き 修正パッチ / 桜花裁き 初回限定特装版 Disk-1).
        let first = crate::matching::clean_name(child)
            .split_whitespace()
            .next()
            .map(crate::matching::normalized)
            .unwrap_or_default();
        let same = |w: &(String, String)| {
            let common = w.0.chars().zip(key.chars()).take_while(|(x, y)| x == y).count();
            common >= 6.min(w.0.chars().count()).min(key.chars().count())
                || (!first.is_empty() && w.1 == first)
        };
        if !works.iter().any(same) {
            works.push((key, first));
        }
    }
    works.len() >= 2
}
pub fn clean_title(s: &str) -> String {
    use std::sync::LazyLock;
    // Compiling these takes far longer than using them, and a first scan names thousands of resources.
    static EXTENSION: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"(?i)\.(rar|zip|7z|iso)(\.\d+)?$").unwrap());
    static LABEL: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\[[^\]]*\]").unwrap());
    static PREFIX: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^\([^)]*\)\s*").unwrap());
    let text = EXTENSION.replace(s, "");
    let text = LABEL.replace_all(&text, "");
    PREFIX.replace(&text, "").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    #[test]
    fn utf8_validation_checks_parent_components_and_accepts_literal_replacement_character() {
        use std::{ffi::OsString, os::unix::ffi::OsStringExt};
        let bad = PathBuf::from(OsString::from_vec(b"parent-\xff/valid.bin".to_vec()));
        assert_eq!(
            utf8_path(&bad).unwrap_err(),
            format!("File name is not valid UTF-8 and was skipped: {}", bad.display())
        );
        assert_eq!(utf8_path(Path::new("valid-�.bin")).unwrap(), "valid-�.bin");
    }
    #[cfg(unix)]
    #[test]
    fn non_utf8_files_and_directories_are_source_issues_not_catalog_paths() {
        use std::{ffi::OsString, os::unix::ffi::OsStringExt};
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("source");
        fs::create_dir(&root).unwrap();
        let bad_file = root.join(OsString::from_vec(b"invalid-\xff.bin".to_vec()));
        let bad_dir = root.join(OsString::from_vec(b"invalid-\xfe-dir".to_vec()));
        for result in [fs::write(&bad_file, b"bad"), fs::create_dir(&bad_dir)] {
            if let Err(e) = result {
                // macOS APFS rejects invalid UTF-8 names instead of storing them.
                #[cfg(target_os = "macos")]
                {
                    eprintln!("Skipping non-UTF-8 fixture: this macOS filesystem rejects the name: {e}");
                    return;
                }
                #[cfg(not(target_os = "macos"))]
                {
                    panic!("Cannot create non-UTF-8 fixture: {e}");
                }
            }
        }
        fs::write(bad_dir.join("hidden.bin"), b"bad").unwrap();
        fs::create_dir(root.join("Good Game")).unwrap();
        fs::write(root.join("Good Game/game.bin"), b"good").unwrap();
        let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
        {
            let c = db.lock().unwrap();
            c.execute("INSERT INTO roots(id,path,label) VALUES('r',?1,'Fixture')", [root.to_str().unwrap()])
                .unwrap();
            crate::watching::ensure(&c).unwrap();
        }
        let job =
            create(&db, ScanSpec { root_id: "r".into(), scope: String::new(), exclude: vec![] }).unwrap();
        run(db.clone(), job.clone());
        let c = db.lock().unwrap();
        crate::source_issues::reconcile(&c).unwrap();
        assert_eq!(c.query_row("SELECT count(*) FROM files", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        assert_eq!(
            c.query_row("SELECT relative_path FROM resources", [], |r| r.get::<_, String>(0)).unwrap(),
            "Good Game"
        );
        assert_eq!(
            c.query_row("SELECT errors FROM jobs WHERE id=?1", [&job], |r| r.get::<_, i64>(0)).unwrap(),
            2
        );
        let reason: String = c
            .query_row(
                "SELECT reason FROM issues WHERE root_id='r' AND category='source' AND kind='scan_partial'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(reason, "Scan completed: Scan completed with errors. Some folders could not be read.");
        for path in [&bad_file, &bad_dir] {
            let message = crate::say::SCAN_NAME_SKIPPED.with(&[("name", &path.display())]);
            assert_eq!(c.query_row("SELECT count(*) FROM events WHERE job_id=?1 AND code='scan.error' AND json_extract(payload,'$.message')=?2",params![job,message],|r|r.get::<_,i64>(0)).unwrap(),1);
        }
        assert_eq!(
            c.query_row(
                "SELECT count(*) FROM frontier WHERE instr(path,'�')>0 OR path LIKE '%invalid-%'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        assert!(utf8_path(&bad_dir).is_err());
    }
    #[test]
    fn mac_and_nas_housekeeping_is_never_a_resource() {
        for n in ["._DAV", "._game.rar", ".DS_Store", "@eaDir", "#recycle", ".Spotlight-V100"] {
            assert!(system_entry(n), "{n}");
        }
        for n in ["game.rar", "[251219] ママ×カノEX", ".hidden-game"] {
            assert!(!system_entry(n), "{n}");
        }
    }
    #[test]
    fn only_folders_of_several_works_releases_are_bundles() {
        let v = |xs: &[&str]| xs.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert!(bundle("WaffleTokuten",&v(&["[240830][1297042][WAFFLE] 善悪 フルHDリマスター版 Webアンケート特典 (files).rar","[240830][1297042][WAFFLE] 善悪 フルHDリマスター版 オフィシャル通販特典 「原法子との邂逅」 (files).rar","[241025][1297034][WAFFLE] 恋愛弱者な幼馴染少女と恋愛強者な彼女 Webアンケート特典 (files).rar"])));
        assert!(!bundle("1326550",&v(&["OTOCHIKA.mdf","[250725][1326550][ensemble] 宿りし乙女の誓いと魔法 Crack.rar","[250725][1326550][ensemble] 宿りし乙女の誓いと魔法 修正パッチVer1.01 (files).rar","[250725][1326550][ensemble] 宿りし乙女の誓いと魔法 豪華版特典「オリジナルサウンドトラック」 (mdf+mds).rar","metadata.json"])));
        // Short titles: one work with patch, discs and extras is not a bundle.
        assert!(!bundle(
            "桜花裁き 初回限定特装版 + 予約特典",
            &v(&[
                "(18禁ゲーム) [170224] [IRODORI] 桜花裁き イラスト & 4コマ.rar",
                "(18禁ゲーム) [170224] [IRODORI] 桜花裁き 修正パッチ Ver1.02.rar",
                "(18禁ゲーム) [170224] [IRODORI] 桜花裁き 初回限定特装版 Disk-1 (iso+mds+rr3).rar"
            ])
        ));
        assert!(!bundle(
            "コイカツ！ + 特典 + DLC",
            &v(&[
                "(18禁ゲーム) [180427] [ILLUSION] コイカツ！ DISC-1 (iso+rr3).rar",
                "(18禁ゲーム) [180427] [ILLUSION] コイカツ！ VRパッチ.rar",
                "(18禁ゲーム) [180427] [ILLUSION] コイカツ！ 予約特典 魔法少女衣装データ.rar"
            ])
        ));
        assert!(bundle(
            "夜のひつじ",
            &v(&[
                "[110626][夜のひつじ][CHS]孤独に効く百合",
                "[110819][夜のひつじ]親友が美少女になって帰ってきた"
            ])
        ));
        assert!(!bundle("1327332",&v(&["[250725][1327332][Archive] アンラベル・トリガー -Prelude to War- DL版 (files).rar","[250725][1327332][Archive] アンラベル・トリガー -Prelude to War- 豪華限定版特典 設定資料集 (pdf).rar"])));
        // A folder that is itself a release is never split, even with differently named extras.
        assert!(!bundle(
            "[251219] [しばそふと] ママ×カノEX 豪華限定版 + Vocal CD + Update",
            &v(&[
                "(18禁ゲーム) [251219] [しばそふと] ママ×カノEX  豪華限定版 (mdf+mds+rr3).rar",
                "[260101][x][y] Something Else.rar"
            ])
        ));
    }
    #[test]
    fn nas_and_os_housekeeping_files_never_become_resources() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("source");
        for path in [
            "[241025] [Navel] Game/game.rar",
            "[241025] [Navel] Game/._game.rar",
            "[241025] [Navel] Game/Thumbs.db",
            "._DAV/[241025] [Navel] Game.rar.dir",
            "._DAV/[241025] [Navel] Game.rar.pag",
            ".DS_Store",
            "@Recycle/old.rar",
            "$RECYCLE.BIN/x.rar",
        ] {
            let p = root.join(path);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, b"fixture").unwrap();
        }
        let db = crate::db::open(&t.path().join("state/db.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute("INSERT INTO roots(id,path,label) VALUES('r',?1,'test')", [root.to_str().unwrap()])
            .unwrap();
        let j = create(&db, ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] }).unwrap();
        run(db.clone(), j);
        let c = db.lock().unwrap();
        let files: Vec<String> = c
            .prepare("SELECT relative_path FROM files")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(
            files,
            vec![Path::new("[241025] [Navel] Game").join("game.rar").to_string_lossy().to_string()]
        );
        assert!(
            system_entry("._DAV")
                && system_entry("._x.rar")
                && system_entry("THUMBS.DB")
                && !system_entry("_DAV")
                && !system_entry(".hidden-game")
        );
        // A library scanned before these were skipped: the old cache resource loses its files on the next scan.
        c.execute("INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job) VALUES('junk','r',?1,?2,1,'1','dir','old')",[root.canonicalize().unwrap().join("._DAV").join("Game.rar.dir").to_string_lossy().to_string(),Path::new("._DAV").join("Game.rar.dir").to_string_lossy().to_string()]).unwrap();
        c.execute_batch("INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES('cache','r','._DAV','._DAV','directory');INSERT INTO resource_files(resource_id,file_id) VALUES('cache','junk');").unwrap();
        drop(c);
        let j = create(&db, ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] }).unwrap();
        run(db.clone(), j);
        let c = db.lock().unwrap();
        assert_eq!(
            c.query_row("SELECT count(*) FROM resource_files WHERE resource_id='cache'", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            c.query_row("SELECT count(*) FROM resource_files", [], |r| r.get::<_, i64>(0)).unwrap(),
            1
        );
    }
    #[test]
    fn removed_subtree_is_missing_but_excluded_scoped_and_offline_files_are_preserved() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("source");
        for path in ["A/gone/story.zip", "A/excluded/extra.zip", "B/outside.zip"] {
            let p = root.join(path);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, b"fixture").unwrap();
        }
        let db = crate::db::open(&t.path().join("state/db.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute("INSERT INTO roots(id,path,label) VALUES('r',?1,'test')", [root.to_str().unwrap()])
            .unwrap();
        let scan = |scope: &str, exclude: Vec<String>| {
            let j = create(&db, ScanSpec { root_id: "r".into(), scope: scope.into(), exclude }).unwrap();
            run(db.clone(), j.clone());
            j
        };
        scan("", vec![]);
        fs::rename(root.join("A"), t.path().join("saved-A")).unwrap();
        fs::create_dir(root.join("A")).unwrap();
        fs::rename(root.join("B"), t.path().join("saved-B")).unwrap();
        scan("A", vec!["A/excluded".into()]);
        let status = |suffix: &str| {
            let c = db.lock().unwrap();
            c.query_row(
                "SELECT availability FROM files WHERE relative_path=?1",
                [suffix.replace('/', std::path::MAIN_SEPARATOR_STR)],
                |r| r.get::<_, String>(0),
            )
            .unwrap()
        };
        assert_eq!(status("A/gone/story.zip"), "missing");
        assert_eq!(status("A/excluded/extra.zip"), "present");
        assert_eq!(status("B/outside.zip"), "present");
        let j = create(&db, ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] }).unwrap();
        fs::rename(&root, t.path().join("offline-source")).unwrap();
        run(db.clone(), j.clone());
        assert_eq!(state(&db, &j), "failed");
        assert_eq!(status("B/outside.zip"), "present");
        assert_eq!(status("A/excluded/extra.zip"), "present");
    }
    #[test]
    fn scoped_scan_preserves_outside_and_resumes() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("source");
        fs::create_dir_all(root.join("A")).unwrap();
        fs::create_dir_all(root.join("B")).unwrap();
        fs::write(root.join("A/a.zip"), b"a").unwrap();
        fs::write(root.join("B/b.rar"), b"b").unwrap();
        let db = crate::db::open(&t.path().join("state/db.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute("INSERT INTO roots(id,path,label) VALUES('r',?1,'test')", [root.to_str().unwrap()])
            .unwrap();
        let j = create(&db, ScanSpec { root_id: "r".into(), scope: "A".into(), exclude: vec![] }).unwrap();
        run(db.clone(), j.clone());
        assert_eq!(state(&db, &j), "completed");
        let n: i64 = db.lock().unwrap().query_row("SELECT count(*) FROM files", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        assert!(in_scope(&canonical(&root).unwrap(), "../").is_err());
        let j2 = create(&db, ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] }).unwrap();
        run(db.clone(), j2);
        let n: i64 = db.lock().unwrap().query_row("SELECT count(*) FROM files", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 2);
    }
    /// A source folder named `source` in `t` and a catalog that knows it as root `r`.
    fn catalog(t: &Path) -> (PathBuf, Db) {
        let root = t.join("source");
        fs::create_dir_all(&root).unwrap();
        let db = crate::db::open(&t.join("state/library.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute("INSERT INTO roots(id,path,label) VALUES('r',?1,'test')", [root.to_str().unwrap()])
            .unwrap();
        (root, db)
    }
    fn put(root: &Path, names: &[&str]) {
        for name in names {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"fixture").unwrap();
        }
    }
    fn scan(db: &Db) -> String {
        let j = create(db, ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] }).unwrap();
        run(db.clone(), j.clone());
        j
    }
    fn number(db: &Db, sql: &str) -> i64 {
        db.lock().unwrap().query_row(sql, [], |r| r.get(0)).unwrap()
    }
    #[test]
    fn paused_scan_recovers_after_core_restart_without_duplicate_observations() {
        let t = tempfile::tempdir().unwrap();
        let (root, db) = catalog(t.path());
        let total = 3 * BATCH_ENTRIES + 7;
        for i in 0..total {
            fs::write(root.join(format!("{i}.zip")), b"fixture").unwrap();
        }
        // Someone presses Pause while the folder is half read: as soon as the first files are in the catalog.
        db.lock().unwrap().execute_batch("CREATE TRIGGER press_pause AFTER UPDATE OF processed ON jobs WHEN OLD.processed=0 AND NEW.processed>0 AND NEW.state='running' BEGIN UPDATE jobs SET state='pausing' WHERE id=NEW.id; END;").unwrap();
        let j = scan(&db);
        assert_eq!(state(&db, &j), "paused");
        let read = number(&db, "SELECT processed FROM jobs");
        assert!(
            read > 0 && read <= BATCH_ENTRIES as i64,
            "{read} of {total} files were read before the pause"
        );
        assert_eq!(read, number(&db, "SELECT count(*) FROM files"));
        assert_eq!(number(&db, "SELECT count(*) FROM frontier WHERE state='pending'"), 1);
        db.lock()
            .unwrap()
            .execute_batch("DROP TRIGGER press_pause; UPDATE jobs SET state='running';")
            .unwrap();
        drop(db);
        let db = crate::db::open(&t.path().join("state/library.sqlite")).unwrap();
        assert_eq!(state(&db, &j), "interrupted");
        db.lock().unwrap().execute("UPDATE jobs SET state='queued' WHERE id=?1", [&j]).unwrap();
        run(db.clone(), j.clone());
        assert_eq!(state(&db, &j), "completed");
        assert_eq!(number(&db, "SELECT processed FROM jobs"), total as i64);
        assert_eq!(number(&db, "SELECT count(*) FROM files"), total as i64);
        let summary = crate::job_summary::read(&db.lock().unwrap(), &j).unwrap();
        assert_eq!(summary["new_files"], total);
        assert_eq!(summary["new_resources"], total);
        assert_eq!(summary["updated_files"], 0);
    }
    #[test]
    fn a_batch_that_cannot_be_written_leaves_its_folders_for_the_next_run() {
        let t = tempfile::tempdir().unwrap();
        let (root, db) = catalog(t.path());
        put(&root, &["A/1.bin", "A/2.bin", "B/3.bin"]);
        db.lock().unwrap().execute_batch("CREATE TRIGGER fail BEFORE INSERT ON files WHEN NEW.relative_path LIKE '%3.bin' BEGIN SELECT RAISE(ABORT,'injected'); END;").unwrap();
        let j = scan(&db);
        assert_eq!(state(&db, &j), "failed");
        assert_eq!(number(&db, "SELECT count(*) FROM files"), 0);
        assert_eq!(number(&db, "SELECT processed FROM jobs"), 0);
        assert_eq!(number(&db, "SELECT count(*) FROM frontier WHERE state='pending'"), 2);
        db.lock()
            .unwrap()
            .execute_batch("DROP TRIGGER fail; UPDATE jobs SET state='queued',message='';")
            .unwrap();
        run(db.clone(), j.clone());
        assert_eq!(state(&db, &j), "completed");
        assert_eq!(number(&db, "SELECT count(*) FROM files"), 3);
        assert_eq!(number(&db, "SELECT processed FROM jobs"), 3);
    }
    #[test]
    fn a_rescan_with_nothing_changed_tells_nobody_that_something_changed() {
        let t = tempfile::tempdir().unwrap();
        let (root, db) = catalog(t.path());
        put(&root, &["Game/data.bin", "Game/bonus/art.zip", "loose.iso"]);
        scan(&db);
        let revisions = "SELECT (SELECT revision FROM member_catalog_state)+(SELECT revision FROM smart_catalog_state)+(SELECT collection_revision FROM smart_catalog_state)+(SELECT sum(revision) FROM resources)";
        let before = number(&db, revisions);
        let j = scan(&db);
        assert_eq!(number(&db, revisions), before);
        let read: i64 = db
            .lock()
            .unwrap()
            .query_row("SELECT processed FROM jobs WHERE id=?1", [&j], |r| r.get(0))
            .unwrap();
        assert_eq!(read, 3);
        fs::write(root.join("loose.iso"), b"grown").unwrap();
        scan(&db);
        assert!(number(&db, revisions) > before);
    }
    #[test]
    fn a_removed_file_is_missing_only_in_its_own_folder() {
        let t = tempfile::tempdir().unwrap();
        let (root, db) = catalog(t.path());
        // Names that sort between a folder and what is in it, and names that begin like it.
        put(&root, &["A/x.bin", "A/in/y.bin", "A b/x.bin", "A-c/x.bin", "A0/x.bin", "Ab/x.bin", "Aé/x.bin"]);
        scan(&db);
        fs::remove_file(root.join("A/x.bin")).unwrap();
        fs::remove_dir_all(root.join("Aé")).unwrap();
        scan(&db);
        let missing = |db: &Db| {
            let c = db.lock().unwrap();
            let mut s =
                c.prepare("SELECT relative_path FROM files WHERE availability='missing' ORDER BY 1").unwrap();
            let rows =
                s.query_map([], |r| r.get::<_, String>(0)).unwrap().map(|r| r.unwrap().replace('\\', "/"));
            rows.collect::<Vec<_>>()
        };
        assert_eq!(missing(&db), ["A/x.bin", "Aé/x.bin"]);
        put(&root, &["A/x.bin"]);
        scan(&db);
        assert_eq!(missing(&db), ["Aé/x.bin"]);
    }
}
