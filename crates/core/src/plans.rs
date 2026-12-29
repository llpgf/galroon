//! Persisted, explicitly approved, no-replace file moves. Test only on generated fixtures.
use crate::{
    db::{id, now, Db},
    scan,
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};
type R<T> = Result<T, String>;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Item {
    pub id: String,
    pub file_id: String,
    pub source: String,
    pub target: String,
    pub sha256: String,
    pub size: u64,
    pub retained: Option<String>,
    /// Set instead of `sha256` for a rename on one local disk, which does not touch the content.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mark: Option<crate::moves::Mark>,
    /// Undo only: the file number differs from the one of the move, so only size and time say it is the same file.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub loose: bool,
}
impl Item {
    /// What the journal keeps to tell which content was moved.
    fn fingerprint(&self) -> String {
        self.mark.as_ref().map_or_else(|| self.sha256.clone(), |m| format!("file:{}:{}", m.file, m.mtime))
    }
}
pub fn hash(p: &Path) -> R<(u64, String)> {
    let before = fs::symlink_metadata(p).map_err(|e| crate::say::file_error(p, &e))?;
    if !before.is_file() || scan::link(&before) {
        return Err("Not a regular file".into());
    }
    let mut f = fs::File::open(p).map_err(|e| crate::say::file_error(p, &e))?;
    let mut h = Sha256::new();
    let mut buf = vec![0; 1024 * 1024];
    let mut bytes = 0;
    loop {
        let n = f.read(&mut buf).map_err(|e| crate::say::file_error(p, &e))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        bytes += n as u64;
    }
    let after = f.metadata().map_err(|e| crate::say::file_error(p, &e))?;
    if before.len() != after.len() || bytes != before.len() || before.modified().ok() != after.modified().ok()
    {
        return Err(crate::say::SOURCE_CHANGED.into());
    }
    Ok((bytes, hex::encode(h.finalize())))
}
pub fn validate_chain(path: &Path) -> R<()> {
    for p in path.ancestors() {
        if p.exists() {
            let m = fs::symlink_metadata(p).map_err(|e| e.to_string())?;
            if scan::link(&m) && !system_link(p, &m) {
                return Err("Linked paths cannot be mutated".into());
            }
        }
    }
    Ok(())
}
// macOS publishes /var, /tmp and /etc as root-owned links into /private. A link that only root could
// have placed (root-owned, in a root-owned directory nobody else can write) is OS layout, not a redirect.
#[cfg(unix)]
fn system_link(p: &Path, m: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    m.uid() == 0
        && p.parent()
            .and_then(|d| fs::metadata(d).ok())
            .is_some_and(|d| d.uid() == 0 && d.mode() & 0o022 == 0)
}
#[cfg(not(unix))]
fn system_link(_: &Path, _: &fs::Metadata) -> bool {
    false
}
pub(crate) fn existing_parent(p: &Path) -> R<PathBuf> {
    let mut p = p.to_path_buf();
    while !p.exists() {
        if !p.pop() {
            return Err("Destination has no accessible parent".into());
        }
    }
    scan::canonical(&p)
}
fn same_volume(a: &Path, b: &Path) -> R<bool> {
    #[cfg(windows)]
    {
        let volume = |p: &Path| {
            crate::moves::handle_info(p).map(|info| info.dwVolumeSerialNumber).map_err(|e| e.to_string())
        };
        Ok(volume(a)? == volume(b)?)
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(fs::metadata(a).map_err(|e| e.to_string())?.dev()
            == fs::metadata(b).map_err(|e| e.to_string())?.dev())
    }
}
pub fn no_replace_move(a: &Path, b: &Path) -> R<()> {
    crate::trial::files([a, b])?;
    publish(a, b)
}
fn move_error(a: &Path, b: &Path, error: &std::io::Error) -> String {
    crate::say::file_reason(a, error).unwrap_or_else(|| {
        crate::say::MOVE_FAILED.with(&[("from", &a.display()), ("to", &b.display()), ("reason", error)])
    })
}
/// The move itself. For files Galroon has just written, wherever the person asked for them.
pub(crate) fn publish(a: &Path, b: &Path) -> R<()> {
    validate_chain(a)?;
    validate_chain(b)?;
    if b.exists() {
        return Err(crate::say::DESTINATION_EXISTS.into());
    }
    if !same_volume(a, &existing_parent(b)?)? {
        return Err(crate::say::OTHER_VOLUME.into());
    }
    fs::create_dir_all(b.parent().ok_or("Missing destination parent")?).map_err(|e| e.to_string())?;
    validate_chain(b)?;
    // Antivirus/indexer handles can briefly deny a directory rename on Windows. Every retry retains the kernel's
    // no-replace guarantee and rechecks links.
    let attempts = if cfg!(windows) { 6 } else { 1 };
    for attempt in 1..=attempts {
        validate_chain(a)?;
        validate_chain(b)?;
        if b.exists() {
            return Err(crate::say::DESTINATION_EXISTS.into());
        }
        let Err(error) = crate::moves::rename_new(a, b) else { break };
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            return Err(crate::say::DESTINATION_EXISTS.into());
        }
        if attempt == attempts || !matches!(error.raw_os_error(), Some(5 | 32 | 33)) {
            return Err(move_error(a, b, &error));
        }
        std::thread::sleep(std::time::Duration::from_millis(100 * attempt));
    }
    Ok(())
}
pub fn safe_name(s: &str) -> String {
    let mut n: String =
        s.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }).collect();
    n = n.trim().trim_end_matches(['.', ' ']).chars().take(110).collect();
    if n.is_empty() {
        n = "Untitled".into();
    }
    let stem = n.split('.').next().unwrap_or("").to_uppercase();
    if [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ]
    .contains(&stem.as_str())
    {
        n.insert(0, '_');
    }
    n
}
fn store(db: &Db, kind: &str, items: Vec<Item>) -> R<Value> {
    let c = db.lock().map_err(|e| e.to_string())?;
    store_in(&c, kind, items)
}
pub(crate) fn store_in(c: &rusqlite::Connection, kind: &str, items: Vec<Item>) -> R<Value> {
    if items.is_empty() {
        return Err(crate::say::NOTHING_TO_MOVE.into());
    }
    let payload = serde_json::to_string(&items).map_err(|e| e.to_string())?;
    let digest = hex::encode(Sha256::digest(payload.as_bytes()));
    let pid = id();
    c.execute(
        "INSERT INTO plans(id,kind,state,items,digest,created) VALUES(?1,?2,'ready',?3,?4,?5)",
        params![pid, kind, payload, digest, now()],
    )
    .map_err(|e| e.to_string())?;
    Ok(json!({"id":pid,"kind":kind,"state":"ready","digest":digest,"items":items}))
}
/// Where organizing puts a resource inside the managed folder: the work folder, then the folder for this resource.
/// Game files go under their edition; patches, save data, soundtracks, dramas and other extras get a folder per type,
/// named after the resource so the tree is readable in Explorer.
pub fn type_folder(role: Option<&str>) -> Option<&'static str> {
    match role {
        Some("patch") => Some("Patches"),
        Some("save") => Some("Save data"),
        Some("soundtrack") => Some("Soundtrack"),
        Some("drama") => Some("Drama"),
        Some("extra") => Some("Extras"),
        _ => None,
    }
}
#[allow(clippy::too_many_arguments)]
pub fn layout(
    original: &str,
    external: Option<&str>,
    workid: &str,
    release: &str,
    edition_id: Option<&str>,
    role: Option<&str>,
    rid: &str,
    title: &str,
) -> (String, String) {
    let folder = format!("{} [{}]", safe_name(original), safe_name(external.unwrap_or(workid)));
    let short = &rid[..rid.len().min(8)];
    let release_folder = if let Some(kind) = type_folder(role) {
        format!("{kind}/{} [{short}]", safe_name(title))
    } else if let Some(edition) = edition_id {
        format!("{} [{}]/{rid}", safe_name(release), edition)
    } else {
        format!("{} [{short}]", safe_name(release))
    };
    (folder, release_folder)
}
struct Leaf {
    /// Empty when the folder itself is the place of the resource.
    name: String,
    volumes: bool,
}
impl Leaf {
    fn of(&self, folder: &Path) -> PathBuf {
        if self.name.is_empty() {
            folder.to_path_buf()
        } else {
            folder.join(&self.name)
        }
    }
}
pub fn organize(db: &Db, rid: &str, destination: &str) -> R<Value> {
    organize_checked(db, rid, destination, How::default())
}
#[derive(Clone, Copy, Default)]
pub struct How {
    /// Every file is read and compared before and after the move, also where that is not needed.
    pub read_all: bool,
    /// Files of no work go into a folder for them. Without this they have to be matched first.
    pub unmatched: bool,
}
pub fn organize_checked(db: &Db, rid: &str, destination: &str, how: How) -> R<Value> {
    let origin = {
        let c = db.lock().map_err(|e| e.to_string())?;
        crate::roots::require_files_idle(&c)?;
        crate::undo::capture(&c, rid)?
    };
    require_resource_available(db, rid)?;
    {
        let c = db.lock().map_err(|e| e.to_string())?;
        let started:i64=c.query_row("SELECT count(*) FROM plan_locations l JOIN plans p ON p.id=l.plan_id WHERE l.resource_id=?1 AND p.state IN ('executing','partial')",[rid],|r|r.get(0)).map_err(|e|e.to_string())?;
        if started > 0 {
            return Err(crate::say::RESOURCE_HAS_PLAN.into());
        }
    }
    let dest = scan::canonical(Path::new(destination))?;
    validate_chain(&dest)?;
    if !dest.is_dir() {
        return Err(crate::say::MANAGED_FOLDER_REQUIRED.into());
    }
    {
        let c = db.lock().map_err(|e| e.to_string())?;
        crate::managed_root::validate(&c, &dest)?;
    }
    let (root, relative, original, workid, external, release, edition_id, role, files) = {
        let c = db.lock().map_err(|e| e.to_string())?;
        let (root,rel,original,wid,ext,release,edition_id,role):(String,String,Option<String>,Option<String>,Option<String>,String,Option<String>,Option<String>)=c.query_row("SELECT rt.path,r.relative_path,w.original_title,w.id,w.vndb_id,r.release_label,b.release_id,b.role FROM resources r JOIN roots rt ON rt.id=r.root_id LEFT JOIN works w ON w.id=r.work_id LEFT JOIN resource_bindings b ON b.resource_id=r.id AND b.work_id=r.work_id WHERE r.id=?1",[rid],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?))).map_err(|_|crate::say::MATCH_FIRST)?;
        if wid.is_none() && !how.unmatched {
            return Err(crate::say::MATCH_FIRST.into());
        }
        let mut s=c.prepare("SELECT f.id,f.path FROM resource_files rf JOIN files f ON f.id=rf.file_id WHERE rf.resource_id=?1 AND f.availability='present' ORDER BY f.path").map_err(|e|e.to_string())?;
        let rows = s
            .query_map([rid], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        (root, rel, original, wid, ext, release, edition_id, role, rows)
    };
    let source = Path::new(&root).join(&relative);
    let source = scan::canonical(&source)?;
    let manual: bool = db
        .lock()
        .map_err(|e| e.to_string())?
        .query_row("SELECT manual_group FROM resources WHERE id=?1", [rid], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if !manual && dest.starts_with(&source) {
        return Err(crate::say::MANAGED_FOLDER_IN_RESOURCE.into());
    }
    if !manual && source.is_dir() {
        let (root_path, exclude): (String, String) = {
            let c = db.lock().map_err(|e| e.to_string())?;
            c.query_row("SELECT rt.path,coalesce((SELECT exclude FROM source_watch WHERE root_id=rt.id),'[]') FROM resources r JOIN roots rt ON rt.id=r.root_id WHERE r.id=?1",[rid],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|e|e.to_string())?
        };
        let exclude: Vec<String> = serde_json::from_str(&exclude).unwrap_or_default();
        if let Some(found) = uncatalogued(db, &scan::canonical(Path::new(&root_path))?, &source, &exclude)? {
            return Err(crate::say::FILES_NEW_UNSCANNED.with(&[("file", &found.display())]));
        }
    }
    let title: String = db
        .lock()
        .map_err(|e| e.to_string())?
        .query_row("SELECT title FROM resources WHERE id=?1", [rid], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    crate::trial::files([source.as_path(), dest.as_path()])?;
    // The folder that takes the files, and the name of what is put there. Volumes keep their names.
    let (folder, leaf) = {
        let c = db.lock().map_err(|e| e.to_string())?;
        match crate::filing::Planner::new(&c, Some(&dest), Default::default())? {
            Some(mut planner) => {
                let paths: Vec<PathBuf> = files.iter().map(|(_, p)| PathBuf::from(p)).collect();
                let parts = crate::filing::parts(&source, &title, &paths, relative.is_empty())?;
                let volumes = matches!(&parts, crate::filing::Parts::Files(names) if names.len() > 1);
                let own = crate::filing::position(&c, rid)?;
                let place = match &workid {
                    Some(work) => planner.place(&c, work, role.as_deref(), &parts, own.as_deref())?,
                    None => planner.unmatched(&parts, own.as_deref()),
                };
                (place.folder, Leaf { name: place.leaf, volumes })
            }
            None => {
                // The old names have no place for these.
                let (Some(original), Some(workid)) = (&original, &workid) else {
                    return Err(crate::say::FILING_LANGUAGE_FIRST.into());
                };
                let (folder, release_folder) = layout(
                    original,
                    external.as_deref(),
                    workid,
                    &release,
                    edition_id.as_deref(),
                    role.as_deref(),
                    rid,
                    &title,
                );
                // Under the old names every resource has a folder of its own, also when it is a single file.
                let folder = Path::new(&folder).join(release_folder);
                (folder, Leaf { name: String::new(), volumes: true })
            }
        }
    };
    let beside = match source.parent() {
        Some(parent) if source != scan::canonical(Path::new(&root))? => parent,
        _ => &source,
    };
    let quick = crate::moves::probe(beside, &dest)? && !how.read_all;
    let mut items = Vec::new();
    for (fid, p) in files {
        let p = scan::canonical(Path::new(&p))?;
        validate_chain(&p)?;
        let target = if source.is_dir() {
            let inside = p.strip_prefix(&source).map_err(|_| "Resource member is outside its folder")?;
            leaf.of(&dest.join(&folder)).join(inside)
        } else if leaf.volumes {
            dest.join(&folder).join(p.file_name().ok_or("Invalid filename")?)
        } else {
            leaf.of(&dest.join(&folder))
        };
        if target == p {
            continue;
        }
        if target.exists() {
            return Err(crate::say::DESTINATION_EXISTS_AT.with(&[("path", &target.display())]));
        }
        if !same_volume(&p, &dest)? {
            return Err(crate::say::MANAGED_OTHER_VOLUME.into());
        }
        let (size, sha256, mark) = if quick {
            let (size, mark) = crate::moves::mark(&p)?;
            (size, String::new(), Some(mark))
        } else {
            let (size, sha256) = hash(&p)?;
            (size, sha256, None)
        };
        items.push(Item {
            id: id(),
            file_id: fid,
            source: p.to_string_lossy().into(),
            target: target.to_string_lossy().into(),
            sha256,
            size,
            retained: None,
            mark,
            loose: false,
        });
    }
    let mut c = db.lock().map_err(|e| e.to_string())?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    crate::managed_root::validate(&tx, &dest)?;
    if crate::undo::capture(&tx, rid)? != origin {
        return Err(crate::say::PLAN_MOVED.into());
    }
    let plan = store_in(&tx, "organize", items)?;
    crate::undo::store(&tx, plan["id"].as_str().unwrap(), &origin)?;
    tx.execute(
        "INSERT INTO plan_locations(plan_id,resource_id,root_path,relative_path) VALUES(?1,?2,?3,?4)",
        params![
            plan["id"].as_str().unwrap(),
            rid,
            dest.to_string_lossy(),
            leaf.of(&folder).to_string_lossy()
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(plan)
}
/// Organize moves catalogued files only. A file the scanner would catalogue but has not (it appeared after the last
/// scan) would stay behind, so the first one found is reported. Entries the scanner skips are skipped here too.
fn uncatalogued(db: &Db, root: &Path, folder: &Path, exclude: &[String]) -> R<Option<PathBuf>> {
    let mut pending = vec![folder.to_path_buf()];
    while let Some(dir) = pending.pop() {
        if crate::backup::protected_path(&dir) {
            continue;
        }
        for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                return Ok(Some(path));
            };
            if crate::backup::protected_path(&path) || scan::system_entry(&name) {
                continue;
            }
            let rel = path.strip_prefix(root).map_err(|e| e.to_string())?.to_path_buf();
            if exclude.iter().any(|ex| rel.starts_with(Path::new(ex))) {
                continue;
            }
            let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if scan::link(&meta) {
                continue;
            }
            if meta.is_dir() {
                pending.push(path);
                continue;
            }
            if !meta.is_file() {
                continue;
            }
            let known: bool = db
                .lock()
                .map_err(|e| e.to_string())?
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM files WHERE path=?1)",
                    [path.to_string_lossy()],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            if !known {
                return Ok(Some(path));
            }
        }
    }
    Ok(None)
}
pub fn require_resource_available(db: &Db, rid: &str) -> R<()> {
    let c = db.read();
    let n:i64=c.query_row("SELECT count(*) FROM resource_files rf JOIN files f ON f.id=rf.file_id WHERE rf.resource_id=?1 AND f.availability!='present'",[rid],|r|r.get(0)).map_err(|e|e.to_string())?;
    if n > 0 {
        return Err(crate::say::FILES_UNVERIFIED.into());
    }
    Ok(())
}
pub fn approve(db: &Db, pid: &str, digest: &str) -> R<()> {
    let mut c = db.lock().map_err(|e| e.to_string())?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let n = tx
        .execute(
            "UPDATE plans SET state='approved',approved=?3 WHERE id=?1 AND digest=?2 AND state='ready'",
            params![pid, digest, now()],
        )
        .map_err(|e| e.to_string())?;
    if n != 1 {
        return Err(crate::say::PLAN_CHANGED.into());
    }
    // Only the plan that was approved last can move these files.
    tx.execute(
        "UPDATE plans SET state='superseded',approved=NULL WHERE id!=?1 AND state IN ('approved','failed')
 AND id IN (SELECT plan_id FROM plan_locations WHERE resource_id=(SELECT resource_id FROM plan_locations WHERE plan_id=?1))",
        [pid],
    )
    .map_err(|e| e.to_string())?;
    crate::managed_root::select_plan(&tx, pid)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}
fn verify(p: &Path, item: &Item) -> R<()> {
    validate_chain(p)?;
    if let Some(mark) = &item.mark {
        let (size, now) = crate::moves::mark(p)?;
        if size != item.size || now != *mark {
            return Err(crate::say::PLAN_CONTENT_CHANGED.into());
        }
        return Ok(());
    }
    let (size, h) = hash(p)?;
    if size != item.size || h != item.sha256 {
        return Err(crate::say::PLAN_CONTENT_CHANGED.into());
    }
    Ok(())
}
pub fn execute(db: &Db, pid: &str) -> R<Value> {
    let (kind, items) = {
        let c = db.lock().map_err(|e| e.to_string())?;
        crate::roots::require_files_idle(&c)?;
        let (kind, state, payload, digest): (String, String, String, String) = c
            .query_row("SELECT kind,state,items,digest FROM plans WHERE id=?1", [pid], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .map_err(|e| e.to_string())?;
        if !["approved", "partial", "failed"].contains(&state.as_str()) {
            return Err(crate::say::PLAN_NOT_APPROVED.into());
        }
        if hex::encode(Sha256::digest(payload.as_bytes())) != digest {
            return Err(crate::say::PLAN_INTEGRITY.into());
        }
        let items = serde_json::from_str::<Vec<Item>>(&payload).map_err(|e| e.to_string())?;
        crate::trial::files(items.iter().flat_map(|i| [Path::new(&i.source), Path::new(&i.target)]))?;
        if kind == "undo_organize" {
            crate::undo::validate(&c, pid, &items)?;
        }
        crate::managed_root::select_plan(&c, pid)?;
        // Find out that a folder cannot be written before the first file is on its way.
        if let Some(item) = items.iter().find(|i| Path::new(&i.source).exists()) {
            let from = Path::new(&item.source).parent().ok_or("Missing source parent")?;
            let to = Path::new(&item.target).parent().ok_or("Missing destination parent")?;
            if let Err(e) = crate::moves::probe(from, &existing_parent(to)?) {
                c.execute("UPDATE plans SET state='failed' WHERE id=?1 AND state='approved'", [pid])
                    .map_err(|e| e.to_string())?;
                return Err(e);
            }
        }
        c.execute("UPDATE plans SET state='executing' WHERE id=?1", [pid]).map_err(|e| e.to_string())?;
        (kind, items)
    };
    // An error or panic after this point must not leave the plan executing, which blocks all work until restart.
    // Partial is the recovery state startup already uses: a retry re-verifies completed items.
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run_items(db, pid, &kind, &items)))
        .unwrap_or_else(|panic| {
            Err(format!("File plan stopped unexpectedly: {}", crate::core_host::panic_message(&*panic)))
        });
    if let Err(error) = &result {
        crate::diagnostics::record("error", "plan.failed", error, Some(pid));
        let c = db.lock().unwrap_or_else(|e| e.into_inner());
        let _ = c.execute("UPDATE plans SET state='partial' WHERE id=?1 AND state='executing'", [pid]);
        drop(c);
        db.clear_poison();
    }
    result
}
/// Every folder of the collection, as the file system spells it.
fn root_paths(c: &rusqlite::Connection) -> R<Vec<PathBuf>> {
    let mut s = c.prepare("SELECT path FROM roots").map_err(|e| e.to_string())?;
    let rows = s.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    rows.map(|r| {
        let path = PathBuf::from(r.map_err(|e| e.to_string())?);
        Ok(scan::canonical(&path).unwrap_or(path))
    })
    .collect()
}
/// Renames the folder of a resource in one step when nothing else is in it: all of it arrives or none does. The
/// journal is written first, so after a crash the files are found in the new place like any that were moved.
/// Answers how many files stand in the way of that, or None when the files have to go one by one.
fn move_whole(db: &Db, pid: &str, items: &[Item]) -> R<Option<usize>> {
    let (to, roots, started) = {
        let c = db.lock().map_err(|e| e.to_string())?;
        let to: Option<PathBuf> = c
            .query_row("SELECT root_path,relative_path FROM plan_locations WHERE plan_id=?1", [pid], |r| {
                Ok(Path::new(&r.get::<_, String>(0)?).join(r.get::<_, String>(1)?))
            })
            .optional()
            .map_err(|e| e.to_string())?;
        let started: bool = c
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM operations WHERE plan_id=?1 AND state='completed')",
                [pid],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        (to, root_paths(&c)?, started)
    };
    let Some(to) = to.filter(|_| !started) else { return Ok(None) };
    let Some(from) = crate::moves::whole_folder(items, &to, &roots) else { return Ok(None) };
    let record = |c: &rusqlite::Connection, item: &Item, state: &str, error: &str| {
        c.execute("INSERT INTO operations(id,plan_id,source,target,state,fingerprint,error) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(id) DO UPDATE SET state=excluded.state,error=excluded.error",params![item.id,pid,item.source,item.target,state,item.fingerprint(),error]).map(|_| ()).map_err(|e| e.to_string())
    };
    let changed: Vec<(&Item, String)> = items
        .iter()
        .filter_map(|item| verify(Path::new(&item.source), item).err().map(|e| (item, e)))
        .collect();
    let mut c = db.lock().map_err(|e| e.to_string())?;
    if !changed.is_empty() {
        for (item, error) in &changed {
            record(&c, item, "conflict", error)?;
        }
        return Ok(Some(changed.len()));
    }
    let tx = c.transaction().map_err(|e| e.to_string())?;
    for item in items {
        record(&tx, item, "prepared", "")?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    if let Err(error) = no_replace_move(&from, &to) {
        c.execute("DELETE FROM operations WHERE plan_id=?1 AND state='prepared'", [pid])
            .map_err(|e| e.to_string())?;
        record(&c, &items[0], "conflict", &error)?;
        return Ok(Some(1));
    }
    Ok(Some(0))
}
/// A work that has left the library takes along what Galroon wrote about it there.
fn leave_library(c: &rusqlite::Connection, items: &[Item]) -> R<()> {
    if let Some(library) = crate::filing::managed_folder(c)? {
        crate::info::leave(items.iter().map(|i| Path::new(&i.source)), Path::new(&library));
    }
    Ok(())
}
/// Removes the system files that kept folders of a finished move from being removed with it.
pub fn tidy(db: &Db, pid: &str) -> R<Value> {
    let c = db.lock().map_err(|e| e.to_string())?;
    crate::roots::require_files_idle(&c)?;
    let payload: String = c
        .query_row(
            "SELECT items FROM plans WHERE id=?1 AND state='completed' AND kind IN ('organize','undo_organize')",
            [pid],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let items: Vec<Item> = serde_json::from_str(&payload).map_err(|e| e.to_string())?;
    crate::trial::files(items.iter().map(|i| Path::new(&i.source)))?;
    let left = crate::moves::tidy(&items, &root_paths(&c)?, true);
    leave_library(&c, &items)?;
    Ok(json!({"id":pid,"left":left}))
}
/// Moves each file that is still in its old place. A plan of which nothing moved ends as `failed` and leaves the
/// files free for another plan; one that moved a part stays `partial` until it is finished.
fn run_items(db: &Db, pid: &str, kind: &str, items: &[Item]) -> R<Value> {
    let filing = ["organize", "undo_organize"].contains(&kind);
    let blocked = if filing { move_whole(db, pid, items)?.unwrap_or(0) } else { 0 };
    let mut failed = blocked;
    let mut moved = false;
    for item in items.iter().filter(|_| blocked == 0) {
        let result = (|| -> R<()> {
            let state: Option<String> = {
                let c = db.lock().map_err(|e| e.to_string())?;
                c.query_row("SELECT state FROM operations WHERE id=?1", [&item.id], |r| r.get(0))
                    .optional()
                    .map_err(|e| e.to_string())?
            };
            if state.as_deref() == Some("completed") {
                moved = true;
                return verify(Path::new(&item.target), item);
            }
            let source = Path::new(&item.source);
            let target = Path::new(&item.target);
            if let Some(keep) = &item.retained {
                verify(Path::new(keep), item)?;
            }
            if source.exists() {
                verify(source, item)?;
                if target.exists() {
                    return Err(crate::say::DESTINATION_CONFLICT.into());
                }
                {
                    let c = db.lock().map_err(|e| e.to_string())?;
                    c.execute("INSERT INTO operations(id,plan_id,source,target,state,fingerprint) VALUES(?1,?2,?3,?4,'prepared',?5) ON CONFLICT(id) DO UPDATE SET state='prepared',error=''",params![item.id,pid,item.source,item.target,item.fingerprint()]).map_err(|e|e.to_string())?;
                }
                no_replace_move(source, target)?;
            } else if state.is_none() {
                return Err(crate::say::SOURCE_GONE.into());
            }
            moved = true;
            verify(target, item)?;
            let mut c = db.lock().map_err(|e| e.to_string())?;
            let tx = c.transaction().map_err(|e| e.to_string())?;
            let planned_root: Option<String> = tx
                .query_row("SELECT root_path FROM plan_locations WHERE plan_id=?1", [pid], |r| r.get(0))
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(rp) = &planned_root {
                tx.execute("INSERT OR IGNORE INTO roots(id,path,label,role) VALUES(?1,?2,'Managed library','managed')",params![id(),rp]).map_err(|e|e.to_string())?;
            }
            let existing_root: Option<(String, String)> = {
                let mut s = tx.prepare("SELECT id,path FROM roots").map_err(|e| e.to_string())?;
                let rows = s
                    .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                    .map_err(|e| e.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| e.to_string())?;
                rows.into_iter()
                    .filter(|(_, p)| {
                        planned_root.as_ref().map_or_else(|| target.starts_with(p), |rp| rp == p)
                    })
                    .max_by_key(|(_, p)| p.len())
            };
            let (root_id, root_path) = if let Some(r) = existing_root {
                r
            } else {
                let root_id = id();
                let rp = target.parent().ok_or("No parent")?.to_string_lossy().to_string();
                tx.execute(
                    "INSERT INTO roots(id,path,label,role) VALUES(?1,?2,?3,?4)",
                    params![
                        root_id,
                        rp,
                        "Managed location",
                        if kind == "quarantine" { "quarantine" } else { "managed" }
                    ],
                )
                .map_err(|e| e.to_string())?;
                (root_id, rp)
            };
            let rel = target
                .strip_prefix(scan::canonical(Path::new(&root_path))?)
                .map_err(|e| e.to_string())?
                .to_string_lossy();
            tx.execute(
                "UPDATE files SET path=?2,root_id=?3,relative_path=?4 WHERE id=?1",
                params![item.file_id, item.target, root_id, rel],
            )
            .map_err(|e| e.to_string())?;
            if kind == "quarantine" {
                tx.execute(
                    "INSERT OR IGNORE INTO quarantine(id,plan_id,original,current) VALUES(?1,?2,?3,?4)",
                    params![item.id, pid, item.source, item.target],
                )
                .map_err(|e| e.to_string())?;
            }
            if kind == "restore" {
                tx.execute(
                    "UPDATE quarantine SET state='restored' WHERE current=?1 AND original=?2",
                    params![item.source, item.target],
                )
                .map_err(|e| e.to_string())?;
            }
            tx.execute("UPDATE operations SET state='completed',error='' WHERE id=?1", [&item.id])
                .map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
            Ok(())
        })();
        if let Err(e) = result {
            failed += 1;
            let c = db.lock().map_err(|e| e.to_string())?;
            c.execute("INSERT INTO operations(id,plan_id,source,target,state,fingerprint,error) VALUES(?1,?2,?3,?4,'conflict',?5,?6) ON CONFLICT(id) DO UPDATE SET state='conflict',error=excluded.error",params![item.id,pid,item.source,item.target,item.fingerprint(),e]).map_err(|e|e.to_string())?;
        }
    }
    let mut c = db.lock().map_err(|e| e.to_string())?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let state = match (failed, moved) {
        (0, _) => "completed",
        (_, true) => "partial",
        (_, false) => "failed",
    };
    if failed == 0 && filing {
        tx.execute("UPDATE resources SET revision=revision+1,root_id=(SELECT rt.id FROM plan_locations l JOIN roots rt ON rt.path=l.root_path WHERE l.plan_id=?1),relative_path=(SELECT relative_path FROM plan_locations WHERE plan_id=?1) WHERE id=(SELECT resource_id FROM plan_locations WHERE plan_id=?1)",[pid]).map_err(|e|e.to_string())?;
    }
    tx.execute("UPDATE plans SET state=?2 WHERE id=?1", params![pid, state]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    // Only now, when nothing needs the old folders any more.
    let left =
        if failed == 0 && filing { crate::moves::tidy(items, &root_paths(&c)?, false) } else { vec![] };
    if failed == 0 && filing {
        leave_library(&c, items)?;
    }
    Ok(json!({"id":pid,"state":state,"failed":failed,"total":items.len(),"left":left}))
}
pub fn isolate(db: &Db, fid: &str, keep: &str, dest: &str) -> R<Value> {
    if fid == keep {
        return Err(crate::say::KEEP_ANOTHER_COPY.into());
    }
    let (source, retained) = {
        let c = db.lock().map_err(|e| e.to_string())?;
        let query = |id: &str| {
            c.query_row("SELECT path FROM files WHERE id=?1 AND availability='present'", [id], |r| {
                r.get::<_, String>(0)
            })
            .map_err(|e| e.to_string())
        };
        let paths = (query(fid)?, query(keep)?);
        // The retained copy must stay where it is: otherwise quarantining A for B, then B for A, isolates both.
        let quarantined:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM files f JOIN roots rt ON rt.id=f.root_id WHERE f.id=?1 AND rt.role='quarantine') OR EXISTS(SELECT 1 FROM quarantine WHERE current=?2 AND state='isolated')",params![keep,paths.1],|r|r.get(0)).map_err(|e|e.to_string())?;
        if quarantined {
            return Err(crate::say::KEEP_COPY_QUARANTINED.into());
        }
        let pending:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM plans p,json_each(p.items) i WHERE p.state IN ('approved','executing','partial') AND json_extract(i.value,'$.file_id')=?1)",[keep],|r|r.get(0)).map_err(|e|e.to_string())?;
        if pending {
            return Err(crate::say::KEEP_COPY_IN_PLAN.into());
        }
        paths
    };
    let src = scan::canonical(Path::new(&source))?;
    let retained = scan::canonical(Path::new(&retained))?;
    if src == retained {
        return Err(crate::say::KEEP_SAME_PATH.into());
    }
    let (size, sha256) = hash(&src)?;
    let (kbytes, khash) = hash(&retained)?;
    if size != kbytes || sha256 != khash {
        return Err(crate::say::COPIES_DIFFER.into());
    }
    let dest = scan::canonical(Path::new(dest))?;
    validate_chain(&dest)?;
    if !dest.is_dir() {
        return Err(crate::say::QUARANTINE_FOLDER_REQUIRED.into());
    }
    if !same_volume(&src, &dest)? {
        return Err(crate::say::QUARANTINE_OTHER_VOLUME.into());
    }
    let target = dest.join(id()).join(src.file_name().ok_or("Invalid name")?);
    store(
        db,
        "quarantine",
        vec![Item {
            id: id(),
            file_id: fid.into(),
            source: src.to_string_lossy().into(),
            target: target.to_string_lossy().into(),
            sha256,
            size,
            retained: Some(retained.to_string_lossy().into()),
            mark: None,
            loose: false,
        }],
    )
}
pub fn restore(db: &Db, qid: &str) -> R<Value> {
    let (source, target, fid) = {
        let c = db.lock().map_err(|e| e.to_string())?;
        c.query_row("SELECT q.current,q.original,f.id FROM quarantine q JOIN files f ON f.path=q.current WHERE q.id=?1 AND q.state='isolated'",[qid],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(|e|e.to_string())?
    };
    if Path::new(&target).exists() {
        return Err(crate::say::RESTORE_OCCUPIED.into());
    }
    let (size, sha256) = hash(Path::new(&source))?;
    store(
        db,
        "restore",
        vec![Item {
            id: id(),
            file_id: fid,
            source,
            target,
            sha256,
            size,
            retained: None,
            mark: None,
            loose: false,
        }],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    #[test]
    fn chain_allows_os_links_but_rejects_user_links() {
        let t = tempfile::tempdir().unwrap();
        let real = t.path().join("real");
        fs::create_dir(&real).unwrap();
        validate_chain(&real.join("item")).unwrap();
        let link = t.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert!(validate_chain(&link.join("item")).is_err());
    }
    #[test]
    fn nested_directory_can_be_published() {
        let t = tempfile::tempdir().unwrap();
        let a = t.path().join("a");
        let b = t.path().join("b");
        let c = t.path().join("c");
        fs::create_dir(&a).unwrap();
        fs::create_dir(&b).unwrap();
        fs::write(a.join("hello.txt"), b"hello").unwrap();
        no_replace_move(&a, &b.join("nested")).unwrap();
        no_replace_move(&b, &c).unwrap();
        assert_eq!(fs::read(c.join("nested/hello.txt")).unwrap(), b"hello");
    }
    #[test]
    fn active_scan_and_file_execution_cannot_overlap() {
        let (t, db, a, b) = fixture();
        let q = t.path().join("quarantine");
        fs::create_dir(&q).unwrap();
        let p = isolate(&db, &a, &b, q.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        let spec = scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] };
        let j = scan::create(&db, spec.clone()).unwrap();
        assert!(execute(&db, pid).is_err());
        assert!(t.path().join("source/a.zip").exists());
        db.lock().unwrap().execute("UPDATE jobs SET state='cancelled' WHERE id=?1", [j]).unwrap();
        db.lock().unwrap().execute("UPDATE plans SET state='executing' WHERE id=?1", [pid]).unwrap();
        assert!(scan::create(&db, spec).is_err());
    }
    #[test]
    fn recovered_batch_rechecks_previously_completed_targets() {
        let (t, db, a, b) = fixture();
        let q = t.path().join("quarantine");
        fs::create_dir(&q).unwrap();
        let p = isolate(&db, &a, &b, q.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        execute(&db, pid).unwrap();
        let target = p["items"][0]["target"].as_str().unwrap();
        fs::write(target, b"externally changed").unwrap();
        db.lock().unwrap().execute("UPDATE plans SET state='partial' WHERE id=?1", [pid]).unwrap();
        assert_eq!(execute(&db, pid).unwrap()["failed"], 1);
        assert_eq!(fs::read(target).unwrap(), b"externally changed");
        assert_eq!(fs::read(t.path().join("source/b.zip")).unwrap(), b"identical content");
    }
    #[test]
    fn interrupted_move_reconciles_without_overwriting() {
        let (t, db, a, b) = fixture();
        let q = t.path().join("quarantine");
        fs::create_dir(&q).unwrap();
        let p = isolate(&db, &a, &b, q.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        let item: Item = serde_json::from_value(p["items"][0].clone()).unwrap();
        db.lock().unwrap().execute("INSERT INTO operations(id,plan_id,source,target,state,fingerprint) VALUES(?1,?2,?3,?4,'prepared',?5)",params![item.id,pid,item.source,item.target,item.sha256]).unwrap();
        no_replace_move(Path::new(&item.source), Path::new(&item.target)).unwrap();
        // Crash boundary: filesystem committed, database still says prepared.
        assert_eq!(execute(&db, pid).unwrap()["failed"], 0);
        let stored: String =
            db.lock().unwrap().query_row("SELECT path FROM files WHERE id=?1", [&a], |r| r.get(0)).unwrap();
        assert_eq!(stored, item.target);
        assert_eq!(fs::read(&stored).unwrap(), b"identical content");
    }
    #[test]
    fn final_catalog_error_leaves_plan_partial_and_retry_completes() {
        let (t, db, a, _) = fixture();
        let dest = t.path().join("managed");
        fs::create_dir(&dest).unwrap();
        let rid: String = {
            let c = db.lock().unwrap();
            c.execute("INSERT INTO works(id,title,original_title) VALUES('w','Test','Original')", [])
                .unwrap();
            let rid: String = c
                .query_row("SELECT resource_id FROM resource_files WHERE file_id=?1", [&a], |r| r.get(0))
                .unwrap();
            c.execute("UPDATE resources SET work_id='w' WHERE id=?1", [&rid]).unwrap();
            rid
        };
        let p = organize(&db, &rid, dest.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        db.lock().unwrap().execute_batch("CREATE TRIGGER fail_resource BEFORE UPDATE OF relative_path ON resources BEGIN SELECT RAISE(ABORT,'generated failure'); END;").unwrap();
        assert!(execute(&db, pid).unwrap_err().contains("generated failure"));
        let state = |db: &Db| {
            db.lock()
                .unwrap()
                .query_row("SELECT state FROM plans WHERE id=?1", [pid], |r| r.get::<_, String>(0))
                .unwrap()
        };
        assert_eq!(state(&db), "partial");
        // The plan no longer blocks other work, and a retry finishes it.
        crate::roots::require_idle(&db.lock().unwrap()).unwrap();
        db.lock().unwrap().execute_batch("DROP TRIGGER fail_resource;").unwrap();
        assert_eq!(execute(&db, pid).unwrap()["failed"], 0);
        assert_eq!(state(&db), "completed");
    }
    #[test]
    fn retained_copy_must_not_be_quarantined_or_pending() {
        let (t, db, a, b) = fixture();
        let q = t.path().join("quarantine");
        fs::create_dir(&q).unwrap();
        let p = isolate(&db, &a, &b, q.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        assert!(isolate(&db, &b, &a, q.to_str().unwrap()).unwrap_err().contains("another file plan"));
        assert_eq!(execute(&db, pid).unwrap()["failed"], 0);
        assert!(isolate(&db, &b, &a, q.to_str().unwrap()).unwrap_err().contains("in quarantine"));
        assert!(t.path().join("source/b.zip").is_file());
    }
    #[test]
    fn organize_refuses_files_added_after_the_last_scan() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("source");
        let game = root.join("Game");
        fs::create_dir_all(&game).unwrap();
        fs::write(game.join("game.bin"), b"game").unwrap();
        fs::write(game.join("Thumbs.db"), b"system").unwrap();
        let dest = t.path().join("managed");
        fs::create_dir(&dest).unwrap();
        let db = crate::db::open(&t.path().join("state/db.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute("INSERT INTO roots(id,path,label) VALUES('r',?1,'Test')", [root.to_str().unwrap()])
            .unwrap();
        let rescan = || {
            let j =
                scan::create(&db, scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] })
                    .unwrap();
            scan::run(db.clone(), j);
        };
        rescan();
        let rid: String = {
            let c = db.lock().unwrap();
            c.execute("INSERT INTO works(id,title,original_title) VALUES('w','Test','Original')", [])
                .unwrap();
            let rid: String =
                c.query_row("SELECT id FROM resources WHERE title='Game'", [], |r| r.get(0)).unwrap();
            c.execute("UPDATE resources SET work_id='w' WHERE id=?1", [&rid]).unwrap();
            rid
        };
        fs::write(game.join("patch.bin"), b"new").unwrap();
        assert!(organize(&db, &rid, dest.to_str().unwrap()).unwrap_err().contains("patch.bin"));
        rescan();
        let p = organize(&db, &rid, dest.to_str().unwrap()).unwrap();
        assert_eq!(p["items"].as_array().unwrap().len(), 2);
    }
    /// A resource of two files, matched to a work, and an empty folder on the same disk to file it in.
    fn folder_to_file() -> (tempfile::TempDir, Db, String, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let game = t.path().join("source/Game");
        let dest = t.path().join("managed");
        fs::create_dir_all(&game).unwrap();
        fs::create_dir(&dest).unwrap();
        fs::write(game.join("a.bin"), b"first").unwrap();
        fs::write(game.join("b.bin"), b"second").unwrap();
        let db = crate::db::open(&t.path().join("state/db.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute(
                "INSERT INTO roots(id,path,label) VALUES('r',?1,'Source')",
                [t.path().join("source").to_string_lossy()],
            )
            .unwrap();
        let spec = scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] };
        let j = scan::create(&db, spec).unwrap();
        scan::run(db.clone(), j);
        let rid: String = {
            let c = db.lock().unwrap();
            c.execute("INSERT INTO works(id,title,original_title) VALUES('w','Test','Original')", [])
                .unwrap();
            let rid: String = c.query_row("SELECT id FROM resources", [], |r| r.get(0)).unwrap();
            c.execute("UPDATE resources SET work_id='w' WHERE id=?1", [&rid]).unwrap();
            rid
        };
        (t, db, rid, dest)
    }
    fn waiting(db: &Db) -> (usize, usize) {
        let found = crate::organize_batch::candidates(&db.lock().unwrap(), 10, Default::default()).unwrap();
        (found["items"].as_array().unwrap().len(), found["unfinished"].as_array().unwrap().len())
    }
    #[test]
    fn a_plan_that_moved_nothing_leaves_its_files_to_be_filed_again() {
        let (_t, db, rid, dest) = folder_to_file();
        let dest = dest.to_str().unwrap();
        // Approved and then left: the resource still waits, and a newer plan takes its place.
        let left = organize(&db, &rid, dest).unwrap();
        approve(&db, left["id"].as_str().unwrap(), left["digest"].as_str().unwrap()).unwrap();
        assert_eq!(waiting(&db), (1, 0));
        let p = organize(&db, &rid, dest).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        assert!(execute(&db, left["id"].as_str().unwrap()).is_err());
        // Something is in the way.
        for item in p["items"].as_array().unwrap() {
            let target = Path::new(item["target"].as_str().unwrap());
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, b"in the way").unwrap();
        }
        let result = execute(&db, pid).unwrap();
        assert_eq!((&result["state"], &result["failed"]), (&json!("failed"), &json!(2)));
        assert!(Path::new(p["items"][0]["source"].as_str().unwrap()).is_file());
        assert_eq!(waiting(&db), (1, 0));
        for item in p["items"].as_array().unwrap() {
            assert_eq!(fs::read(item["target"].as_str().unwrap()).unwrap(), b"in the way");
            fs::remove_file(item["target"].as_str().unwrap()).unwrap();
        }
        // The same plan can be tried again.
        assert_eq!(execute(&db, pid).unwrap()["state"], "completed");
        assert_eq!(waiting(&db), (0, 0));
    }
    #[test]
    fn a_plan_that_moved_a_part_is_shown_until_it_is_finished() {
        let (_t, db, rid, dest) = folder_to_file();
        let p = organize(&db, &rid, dest.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        let blocked = Path::new(p["items"][1]["target"].as_str().unwrap());
        fs::create_dir_all(blocked.parent().unwrap()).unwrap();
        fs::write(blocked, b"in the way").unwrap();
        assert_eq!(execute(&db, pid).unwrap()["state"], "partial");
        assert_eq!(waiting(&db), (0, 1));
        assert!(organize(&db, &rid, dest.to_str().unwrap()).is_err());
        fs::remove_file(blocked).unwrap();
        assert_eq!(execute(&db, pid).unwrap()["state"], "completed");
        assert_eq!(waiting(&db), (0, 0));
    }
    /// Plans, approves and carries out one filing.
    fn file(db: &Db, rid: &str, dest: &Path) -> (Value, Value) {
        let p = organize(db, rid, dest.to_str().unwrap()).unwrap();
        approve(db, p["id"].as_str().unwrap(), p["digest"].as_str().unwrap()).unwrap();
        let done = execute(db, p["id"].as_str().unwrap()).unwrap();
        (p, done)
    }
    #[test]
    fn a_folder_moves_as_one_with_what_a_scan_leaves_out() {
        let (t, db, rid, dest) = folder_to_file();
        let game = t.path().join("source/Game");
        fs::create_dir_all(game.join("empty")).unwrap();
        fs::write(game.join("Thumbs.db"), b"system").unwrap();
        let (p, done) = file(&db, &rid, &dest);
        assert_eq!((&done["state"], &done["left"]), (&json!("completed"), &json!([])));
        assert!(!game.exists() && t.path().join("source").exists());
        let new = Path::new(p["items"][0]["target"].as_str().unwrap()).parent().unwrap();
        assert!(new.join("empty").is_dir() && new.join("Thumbs.db").is_file());
    }
    #[test]
    fn a_folder_with_an_unknown_file_is_filed_one_by_one_and_stays() {
        let (t, db, rid, dest) = folder_to_file();
        let game = t.path().join("source/Game");
        let p = organize(&db, &rid, dest.to_str().unwrap()).unwrap();
        approve(&db, p["id"].as_str().unwrap(), p["digest"].as_str().unwrap()).unwrap();
        fs::write(game.join("late.txt"), b"came later").unwrap();
        assert_eq!(execute(&db, p["id"].as_str().unwrap()).unwrap()["state"], "completed");
        assert_eq!(fs::read(game.join("late.txt")).unwrap(), b"came later");
        assert_eq!(fs::read_dir(&game).unwrap().count(), 1);
    }
    #[test]
    fn system_files_left_behind_are_removed_only_when_asked() {
        let (t, db, rid, dest) = folder_to_file();
        let game = t.path().join("source/Game");
        fs::write(game.join("Thumbs.db"), b"system").unwrap();
        let p = organize(&db, &rid, dest.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        // Its folder exists already, so the files go one by one and the system file does not go along.
        fs::create_dir_all(Path::new(p["items"][0]["target"].as_str().unwrap()).parent().unwrap()).unwrap();
        let done = execute(&db, pid).unwrap();
        let left = scan::canonical(&game).unwrap();
        assert_eq!((&done["state"], &done["left"]), (&json!("completed"), &json!([left])));
        assert!(game.join("Thumbs.db").exists());
        assert_eq!(tidy(&db, pid).unwrap()["left"], json!([]));
        assert!(!game.exists() && t.path().join("source").exists());
    }
    #[test]
    fn a_file_that_changed_since_the_preview_keeps_the_whole_folder_in_place() {
        for read_all in [false, true] {
            let (t, db, rid, dest) = folder_to_file();
            let game = t.path().join("source/Game");
            let p =
                organize_checked(&db, &rid, dest.to_str().unwrap(), How { read_all, ..Default::default() })
                    .unwrap();
            assert_eq!(p["items"][0].get("mark").is_none(), read_all, "{p}");
            approve(&db, p["id"].as_str().unwrap(), p["digest"].as_str().unwrap()).unwrap();
            fs::write(game.join("b.bin"), b"changed").unwrap();
            let done = execute(&db, p["id"].as_str().unwrap()).unwrap();
            assert_eq!((&done["state"], &done["failed"]), (&json!("failed"), &json!(1)));
            assert!(game.join("a.bin").is_file() && game.join("b.bin").is_file());
            assert_eq!(waiting(&db), (1, 0));
        }
    }
    #[test]
    fn a_folder_moved_before_a_crash_is_recorded_on_the_next_try() {
        let (_t, db, rid, dest) = folder_to_file();
        let p = organize(&db, &rid, dest.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        let items: Vec<Item> = serde_json::from_value(p["items"].clone()).unwrap();
        assert_eq!(move_whole(&db, pid, &items).unwrap(), Some(0));
        // Core stopped here: the folder is in its new place and no file is recorded there yet.
        assert_eq!(execute(&db, pid).unwrap()["state"], "completed");
        assert_eq!(waiting(&db), (0, 0));
    }
    #[cfg(unix)]
    #[test]
    fn a_folder_core_may_not_write_is_reported_before_anything_moves() {
        use std::os::unix::fs::PermissionsExt;
        if unsafe { libc::geteuid() } == 0 {
            return;
        }
        let (t, db, rid, dest) = folder_to_file();
        let mode = |bits| fs::set_permissions(&dest, fs::Permissions::from_mode(bits)).unwrap();
        mode(0o555);
        let refused = organize(&db, &rid, dest.to_str().unwrap()).unwrap_err();
        mode(0o755);
        assert_eq!(crate::say::find(&refused).unwrap().message.code, "folder_not_writable");
        let p = organize(&db, &rid, dest.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        mode(0o555);
        let refused = execute(&db, pid).unwrap_err();
        mode(0o755);
        assert_eq!(crate::say::find(&refused).unwrap().message.code, "folder_not_writable");
        assert!(t.path().join("source/Game/a.bin").is_file());
        assert_eq!(waiting(&db), (1, 0));
        assert_eq!(execute(&db, pid).unwrap()["state"], "completed");
    }
    #[test]
    fn organized_resource_can_be_organized_again() {
        let (t, db, a, _) = fixture();
        let first = t.path().join("managed-one");
        let second = t.path().join("managed-two");
        fs::create_dir(&first).unwrap();
        fs::create_dir(&second).unwrap();
        let rid: String = {
            let c = db.lock().unwrap();
            c.execute("INSERT INTO works(id,title,original_title) VALUES('w','Test','Original title')", [])
                .unwrap();
            let rid: String = c
                .query_row("SELECT resource_id FROM resource_files WHERE file_id=?1", [&a], |r| r.get(0))
                .unwrap();
            c.execute("UPDATE resources SET work_id='w' WHERE id=?1", [&rid]).unwrap();
            rid
        };
        for (index, dest) in [&first, &first].into_iter().enumerate() {
            if index == 1 {
                db.lock()
                    .unwrap()
                    .execute(
                        "INSERT INTO resource_bindings(resource_id,work_id,role) SELECT id,'w','patch' FROM resources",
                        [],
                    )
                    .unwrap();
                assert!(organize(&db, &rid, second.to_str().unwrap())
                    .unwrap_err()
                    .contains("one managed folder"));
            }
            let p = organize(&db, &rid, dest.to_str().unwrap()).unwrap();
            let pid = p["id"].as_str().unwrap();
            approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
            assert_eq!(execute(&db, pid).unwrap()["failed"], 0);
            let (root,relative):(String,String)=db.lock().unwrap().query_row("SELECT rt.path,r.relative_path FROM resources r JOIN roots rt ON rt.id=r.root_id WHERE r.id=?1",[&rid],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
            assert_eq!(Path::new(&root), scan::canonical(dest).unwrap());
            assert!(Path::new(&root).join(relative).is_file());
        }
    }
    #[test]
    fn managed_root_is_selected_by_valid_approval_and_survives_reopen() {
        let (t, db, a, _) = fixture();
        let first = t.path().join("first");
        let second = t.path().join("second");
        fs::create_dir(&first).unwrap();
        fs::create_dir(&second).unwrap();
        let rid: String = {
            let c = db.lock().unwrap();
            c.execute("INSERT INTO works(id,title,original_title) VALUES('w','Test','Original')", [])
                .unwrap();
            let rid: String = c
                .query_row("SELECT resource_id FROM resource_files WHERE file_id=?1", [a], |r| r.get(0))
                .unwrap();
            c.execute("UPDATE resources SET work_id='w' WHERE id=?1", [&rid]).unwrap();
            rid
        };
        let p = organize(&db, &rid, first.to_str().unwrap()).unwrap();
        let q = organize(&db, &rid, second.to_str().unwrap()).unwrap();
        assert!(approve(&db, p["id"].as_str().unwrap(), "wrong digest").is_err());
        assert_eq!(
            db.lock()
                .unwrap()
                .query_row("SELECT count(*) FROM settings WHERE key=?1", [crate::managed_root::KEY], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
        approve(&db, p["id"].as_str().unwrap(), p["digest"].as_str().unwrap()).unwrap();
        assert!(approve(&db, q["id"].as_str().unwrap(), q["digest"].as_str().unwrap())
            .unwrap_err()
            .contains("one managed folder"));
        assert_eq!(
            db.lock()
                .unwrap()
                .query_row("SELECT state FROM plans WHERE id=?1", [q["id"].as_str().unwrap()], |r| r
                    .get::<_, String>(0))
                .unwrap(),
            "ready"
        );
        drop(db);
        let db = crate::db::open(&t.path().join("state/db.sqlite")).unwrap();
        assert_eq!(
            PathBuf::from(
                db.lock()
                    .unwrap()
                    .query_row("SELECT value FROM settings WHERE key=?1", [crate::managed_root::KEY], |r| {
                        r.get::<_, String>(0)
                    })
                    .unwrap()
            ),
            scan::canonical(&first).unwrap()
        );
        assert!(approve(&db, q["id"].as_str().unwrap(), q["digest"].as_str().unwrap()).is_err());
        assert!(t.path().join("source/a.zip").is_file());
        assert!(fs::read_dir(&first).unwrap().next().is_none());
        let backup = crate::backup::export(&db, t.path()).unwrap();
        let restored = crate::backup::restore_new(&backup, &t.path().join("restore"), None).unwrap();
        let restored = crate::db::open(&restored.join("library.sqlite")).unwrap();
        assert_eq!(
            PathBuf::from(
                restored
                    .lock()
                    .unwrap()
                    .query_row("SELECT value FROM settings WHERE key=?1", [crate::managed_root::KEY], |r| {
                        r.get::<_, String>(0)
                    })
                    .unwrap()
            ),
            scan::canonical(&first).unwrap()
        );
        let root_id: String = db
            .lock()
            .unwrap()
            .query_row("SELECT id FROM roots WHERE role='managed'", [], |r| r.get(0))
            .unwrap();
        let remap = crate::roots::preview(&db, &root_id, &second).unwrap();
        crate::roots::remap(&db, &root_id, &second, &remap.digest).unwrap();
        assert_eq!(
            PathBuf::from(
                db.lock()
                    .unwrap()
                    .query_row("SELECT value FROM settings WHERE key=?1", [crate::managed_root::KEY], |r| {
                        r.get::<_, String>(0)
                    })
                    .unwrap()
            ),
            scan::canonical(&second).unwrap()
        );
        assert_eq!(
            db.lock()
                .unwrap()
                .query_row("SELECT state FROM plans WHERE id=?1", [p["id"].as_str().unwrap()], |r| r
                    .get::<_, String>(0))
                .unwrap(),
            "superseded"
        );
    }
    #[test]
    fn new_source_overlap_after_approval_blocks_execution_before_moves() {
        let (t, db, a, _) = fixture();
        let dest = t.path().join("managed");
        fs::create_dir(&dest).unwrap();
        let rid: String = {
            let c = db.lock().unwrap();
            c.execute("INSERT INTO works(id,title,original_title) VALUES('w','Test','Original')", [])
                .unwrap();
            let rid: String = c
                .query_row("SELECT resource_id FROM resource_files WHERE file_id=?1", [a], |r| r.get(0))
                .unwrap();
            c.execute("UPDATE resources SET work_id='w' WHERE id=?1", [&rid]).unwrap();
            rid
        };
        for path in [t.path().to_path_buf(), t.path().join("source")] {
            assert!(organize(&db, &rid, path.to_str().unwrap()).unwrap_err().contains("separate"));
        }
        let p = organize(&db, &rid, dest.to_str().unwrap()).unwrap();
        approve(&db, p["id"].as_str().unwrap(), p["digest"].as_str().unwrap()).unwrap();
        db.lock()
            .unwrap()
            .execute(
                "INSERT INTO roots(id,path,label) VALUES('overlap',?1,'New source')",
                [dest.join("nested-source").to_str().unwrap()],
            )
            .unwrap();
        assert!(execute(&db, p["id"].as_str().unwrap()).unwrap_err().contains("separate"));
        assert!(t.path().join("source/a.zip").is_file());
        assert!(fs::read_dir(&dest).unwrap().next().is_none());
    }
    fn fixture() -> (tempfile::TempDir, Db, String, String) {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("source");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("a.zip"), b"identical content").unwrap();
        fs::write(root.join("b.zip"), b"identical content").unwrap();
        let db = crate::db::open(&t.path().join("state/db.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute("INSERT INTO roots(id,path,label) VALUES('r',?1,'Test')", [root.to_str().unwrap()])
            .unwrap();
        let j = scan::create(&db, scan::ScanSpec { root_id: "r".into(), scope: "".into(), exclude: vec![] })
            .unwrap();
        scan::run(db.clone(), j);
        let (a, b) = {
            let c = db.lock().unwrap();
            let mut s = c.prepare("SELECT id FROM files ORDER BY path").unwrap();
            let ids =
                s.query_map([], |r| r.get::<_, String>(0)).unwrap().collect::<Result<Vec<_>, _>>().unwrap();
            (ids[0].clone(), ids[1].clone())
        };
        (t, db, a, b)
    }
    #[test]
    fn matching_new_files_does_not_hold_up_filed_ones() {
        let (dir, db, _, _) = fixture();
        let running = |kind: &str| {
            let c = db.lock().unwrap();
            c.execute(
                "INSERT OR REPLACE INTO jobs(id,kind,state,spec,created,updated) VALUES('j',?1,'running','{}',1,1)",
                [kind],
            )
            .unwrap();
        };
        let rid: String =
            db.lock().unwrap().query_row("SELECT id FROM resources LIMIT 1", [], |r| r.get(0)).unwrap();
        let destination = dir.path().to_string_lossy().into_owned();
        running("match");
        assert_ne!(organize(&db, &rid, &destination).err(), Some(crate::say::TASKS_RUNNING.into()));
        running("scan");
        assert_eq!(organize(&db, &rid, &destination).err(), Some(crate::say::TASKS_RUNNING.into()));
    }
    #[test]
    fn unapproved_move_is_rejected() {
        let (t, db, a, b) = fixture();
        let q = t.path().join("quarantine");
        fs::create_dir(&q).unwrap();
        let plan = isolate(&db, &a, &b, q.to_str().unwrap()).unwrap();
        assert!(execute(&db, plan["id"].as_str().unwrap()).is_err());
        assert!(t.path().join("source/a.zip").exists());
    }
    #[test]
    fn isolation_and_restore_preserve_content() {
        let (t, db, a, b) = fixture();
        let q = t.path().join("quarantine");
        fs::create_dir(&q).unwrap();
        let p = isolate(&db, &a, &b, q.to_str().unwrap()).unwrap();
        let pid = p["id"].as_str().unwrap();
        approve(&db, pid, p["digest"].as_str().unwrap()).unwrap();
        let result = execute(&db, pid).unwrap();
        assert_eq!(result["failed"], 0);
        assert!(!t.path().join("source/a.zip").exists());
        let qid: String =
            db.lock().unwrap().query_row("SELECT id FROM quarantine", [], |r| r.get(0)).unwrap();
        let r = restore(&db, &qid).unwrap();
        approve(&db, r["id"].as_str().unwrap(), r["digest"].as_str().unwrap()).unwrap();
        assert_eq!(execute(&db, r["id"].as_str().unwrap()).unwrap()["failed"], 0);
        assert_eq!(fs::read(t.path().join("source/a.zip")).unwrap(), b"identical content");
    }
    #[test]
    fn changed_retained_copy_prevents_isolation() {
        let (t, db, a, b) = fixture();
        let q = t.path().join("quarantine");
        fs::create_dir(&q).unwrap();
        let p = isolate(&db, &a, &b, q.to_str().unwrap()).unwrap();
        approve(&db, p["id"].as_str().unwrap(), p["digest"].as_str().unwrap()).unwrap();
        fs::write(t.path().join("source/b.zip"), b"changed").unwrap();
        assert_eq!(execute(&db, p["id"].as_str().unwrap()).unwrap()["failed"], 1);
        assert!(t.path().join("source/a.zip").exists());
    }
}
