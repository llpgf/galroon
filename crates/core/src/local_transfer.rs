//! Copy catalog files to a folder on the device that runs this code.
//!
//! The desktop app uses this when its Core runs elsewhere (for example on a NAS): it reads the
//! files through a path this computer can reach, such as a mapped SMB share, and writes a new
//! folder on a local disk. Sources are only read. Nothing is published until every file is
//! copied (and extracted when asked); a failed or cancelled transfer removes only its own staging
//! folder.
use crate::{acquire, archive_manifest, multipart, plans};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
type R<T> = Result<T, String>;

#[derive(Clone, Debug, Deserialize)]
pub struct TransferFile {
    pub source: String,
    pub relative: String,
    pub size: u64,
}
#[derive(Clone, Debug, Deserialize)]
pub struct TransferItem {
    pub label: String,
    pub files: Vec<TransferFile>,
}
#[derive(Clone, Debug, Deserialize)]
pub struct TransferRequest {
    pub destination: String,
    pub folder: String,
    pub items: Vec<TransferItem>,
    #[serde(default)]
    pub extract: bool,
    /// The work these files belong to, so that the copy can be found again.
    #[serde(default)]
    pub about: Option<crate::local_copies::About>,
}
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Progress {
    pub state: String,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub current: String,
    pub error: Option<String>,
    pub output: Option<String>,
}

#[derive(Clone, Default)]
pub struct Control {
    pub progress: Arc<Mutex<Progress>>,
    pub cancel: Arc<AtomicBool>,
}
impl Control {
    fn update(&self, f: impl FnOnce(&mut Progress)) {
        if let Ok(mut p) = self.progress.lock() {
            f(&mut p);
        }
    }
    fn check(&self) -> R<()> {
        if self.cancel.load(Ordering::Acquire) {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }
    pub fn snapshot(&self) -> Progress {
        self.progress.lock().map(|p| p.clone()).unwrap_or_default()
    }
}
const CANCELLED: &str = "Transfer cancelled. Nothing was left in the destination.";

struct Copy {
    source: PathBuf,
    target: PathBuf,
    size: u64,
    label: String,
    relative: String,
}
struct Plan {
    final_folder: PathBuf,
    staging: PathBuf,
    copies: Vec<Copy>,
    total: u64,
}

fn plan(req: &TransferRequest) -> R<Plan> {
    let dest = PathBuf::from(req.destination.trim());
    if !dest.is_absolute() || !dest.is_dir() {
        return Err("Choose an existing folder on this computer".into());
    }
    plans::validate_chain(&dest)?;
    if req.items.is_empty() || req.items.iter().all(|i| i.files.is_empty()) {
        return Err("Choose at least one resource to copy".into());
    }
    let final_folder = dest.join(plans::safe_name(&req.folder));
    if final_folder.exists() {
        return Err(format!(
            "{} already exists. Choose another folder or remove it first.",
            final_folder.display()
        ));
    }
    let staging = dest.join(format!(".galroon-transfer-{}", crate::db::id()));
    let mut labels = BTreeSet::new();
    let mut copies = Vec::new();
    let mut total = 0u64;
    for item in &req.items {
        if item.files.is_empty() {
            continue;
        }
        let base = plans::safe_name(&item.label);
        let mut label = base.clone();
        let mut n = 2;
        while !labels.insert(label.to_lowercase()) {
            label = format!("{base} ({n})");
            n += 1;
        }
        let relatives: Vec<String> = item.files.iter().map(|f| f.relative.replace('\\', "/")).collect();
        multipart::check_known(&relatives)?;
        let mut seen = BTreeSet::new();
        for (file, relative) in item.files.iter().zip(relatives) {
            archive_manifest::safe_path(&relative)?;
            if !seen.insert(relative.to_lowercase()) {
                return Err(format!("{relative} is listed twice"));
            }
            let source = PathBuf::from(file.source.trim());
            if !source.is_absolute() {
                return Err("Source paths must be absolute".into());
            }
            let meta=fs::metadata(&source).map_err(|_|format!("{} is not reachable from this computer. Check the folder mapping and that the share is connected.",source.display()))?;
            if !meta.is_file() {
                return Err(format!("{} is not a file", source.display()));
            }
            if meta.len() != file.size {
                return Err(format!(
                    "{} changed since the catalog was scanned. Rescan its source first.",
                    source.display()
                ));
            }
            total = total.checked_add(file.size).ok_or("Transfer size is too large")?;
            copies.push(Copy {
                source,
                target: PathBuf::from(&label).join(&relative),
                size: file.size,
                label: label.clone(),
                relative,
            });
        }
    }
    archive_manifest::require_space(total, fs2::available_space(&dest).map_err(|e| e.to_string())?)?;
    Ok(Plan { final_folder, staging, copies, total })
}

/// Copies every file, extracts archives when asked, then publishes the folder. Returns the new folder.
pub fn run(req: &TransferRequest, password: Option<&str>, control: &Control) -> R<PathBuf> {
    control.update(|p| {
        *p = Progress { state: "preparing".into(), ..Default::default() };
    });
    let result = plan(req).and_then(|plan| {
        control.update(|p| p.bytes_total = plan.total);
        fs::create_dir(&plan.staging).map_err(|e| e.to_string())?;
        let outcome = execute(&plan, req.extract, password, control);
        if outcome.is_err() {
            let _ = fs::remove_dir_all(&plan.staging);
        }
        outcome.map(|_| plan.final_folder)
    });
    match &result {
        Ok(folder) => control.update(|p| {
            p.state = "done".into();
            p.current.clear();
            p.output = Some(folder.to_string_lossy().into_owned());
        }),
        Err(e) => {
            let cancelled = e == CANCELLED;
            control.update(|p| {
                p.state = if cancelled { "cancelled".into() } else { "failed".into() };
                p.error = Some(e.clone());
            });
        }
    }
    result
}

fn execute(plan: &Plan, extract: bool, password: Option<&str>, control: &Control) -> R<()> {
    control.update(|p| p.state = "copying".into());
    let mut buffer = vec![0u8; 1024 * 1024];
    let mut done = 0u64;
    for c in &plan.copies {
        control.check()?;
        control.update(|p| p.current = format!("{}/{}", c.label, c.relative));
        let target = plan.staging.join(&c.target);
        fs::create_dir_all(target.parent().ok_or("Invalid target")?).map_err(|e| e.to_string())?;
        let mut input = fs::File::open(&c.source).map_err(|e| format!("{}: {e}", c.source.display()))?;
        let mut output = fs::File::create(&target).map_err(|e| e.to_string())?;
        let mut copied = 0u64;
        loop {
            control.check()?;
            let n = input.read(&mut buffer).map_err(|e| format!("{}: {e}", c.source.display()))?;
            if n == 0 {
                break;
            }
            output.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
            copied += n as u64;
            done += n as u64;
            control.update(|p| p.bytes_done = done);
        }
        output.sync_all().map_err(|e| e.to_string())?;
        if copied != c.size {
            return Err(format!("{} changed while it was being copied", c.source.display()));
        }
    }
    if extract {
        let archives: Vec<&Copy> =
            plan.copies.iter().filter(|c| acquire::is_archive_entry(&c.relative)).collect();
        if !archives.is_empty() {
            control.update(|p| p.state = "extracting".into());
            for c in archives {
                control.check()?;
                control.update(|p| p.current = format!("{}/{}", c.label, c.relative));
                extract_one(&plan.staging.join(&c.target), password, control)?;
            }
        }
    }
    control.check()?;
    plans::publish(&plan.staging, &plan.final_folder)
}

fn extract_one(archive: &Path, password: Option<&str>, control: &Control) -> R<()> {
    let members = acquire::list_archive_controlled(archive, password, || control.check())?;
    let needed = archive_manifest::total_bytes(members.iter().map(|(_, s)| *s))?;
    let parent = archive.parent().ok_or("Invalid archive path")?;
    archive_manifest::require_space(needed, fs2::available_space(parent).map_err(|e| e.to_string())?)?;
    let name = archive.file_name().unwrap_or_default().to_string_lossy();
    let out = parent.join(format!("{name}-extracted"));
    let exe = acquire::helper().ok_or(crate::say::ARCHIVE_TOOL_MISSING_COPY)?;
    let mut cmd = acquire::hidden_command(&exe);
    cmd.args(["x", "-y", "-sccUTF-8", "-bd"])
        .arg(format!("-o{}", out.display()))
        .arg("--")
        .arg(archive)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        if let Some(pw) = password {
            stdin.write_all(pw.as_bytes()).map_err(|e| e.to_string())?;
            stdin.write_all(b"\n").map_err(|e| e.to_string())?;
        }
    }
    loop {
        if control.check().is_err() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CANCELLED.into());
        }
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            if !status.success() {
                return Err(format!(
                    "Could not extract {name}. Check the password, archive volumes and free space."
                ));
            }
            break;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    for (p, size) in members {
        let p = out.join(p);
        let m =
            fs::metadata(&p).map_err(|_| format!("Extracting {name} did not produce the expected files"))?;
        if m.is_file() && m.len() != size {
            return Err(format!("Extracting {name} did not produce the expected file sizes"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn file(dir: &Path, rel: &str, body: &[u8]) -> TransferFile {
        let p = dir.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, body).unwrap();
        TransferFile { source: p.to_string_lossy().into(), relative: rel.into(), size: body.len() as u64 }
    }
    fn request(dest: &Path, items: Vec<TransferItem>) -> TransferRequest {
        TransferRequest {
            destination: dest.to_string_lossy().into(),
            folder: "Game: Title?".into(),
            items,
            extract: false,
            about: None,
        }
    }
    fn dirs() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("share");
        let dest = t.path().join("games");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dest).unwrap();
        (t, src, dest)
    }

    #[test]
    fn copies_each_resource_into_its_own_folder_and_publishes_once() {
        let (_t, src, dest) = dirs();
        let main = TransferItem {
            label: "Main".into(),
            files: vec![file(&src, "game/data/a.bin", b"abc"), file(&src, "game/start.exe", b"exe")],
        };
        let patch = TransferItem { label: "Main".into(), files: vec![file(&src, "patch/fix.txt", b"p")] };
        let control = Control::default();
        let out = run(&request(&dest, vec![main, patch]), None, &control).unwrap();
        assert_eq!(out, dest.join("Game_ Title_"));
        assert_eq!(fs::read(out.join("Main/game/data/a.bin")).unwrap(), b"abc");
        assert_eq!(fs::read(out.join("Main (2)/patch/fix.txt")).unwrap(), b"p");
        let p = control.snapshot();
        assert_eq!((p.state.as_str(), p.bytes_done, p.bytes_total), ("done", 7, 7));
        assert_eq!(fs::read_dir(&dest).unwrap().count(), 1, "staging folder is gone");
        assert_eq!(fs::read(src.join("game/start.exe")).unwrap(), b"exe", "source untouched");
    }

    #[test]
    fn refuses_existing_folder_unsafe_paths_and_changed_sources() {
        let (_t, src, dest) = dirs();
        let good = file(&src, "a.txt", b"a");
        fs::create_dir(dest.join("Game_ Title_")).unwrap();
        assert!(run(
            &request(&dest, vec![TransferItem { label: "x".into(), files: vec![good.clone()] }]),
            None,
            &Control::default()
        )
        .unwrap_err()
        .contains("already exists"));
        fs::remove_dir(dest.join("Game_ Title_")).unwrap();
        let mut escape = good.clone();
        escape.relative = "../a.txt".into();
        assert!(run(
            &request(&dest, vec![TransferItem { label: "x".into(), files: vec![escape] }]),
            None,
            &Control::default()
        )
        .is_err());
        let mut stale = good.clone();
        stale.size = 99;
        assert!(run(
            &request(&dest, vec![TransferItem { label: "x".into(), files: vec![stale] }]),
            None,
            &Control::default()
        )
        .unwrap_err()
        .contains("Rescan"));
        let mut missing = good;
        missing.source = src.join("gone.txt").to_string_lossy().into();
        assert!(run(
            &request(&dest, vec![TransferItem { label: "x".into(), files: vec![missing] }]),
            None,
            &Control::default()
        )
        .unwrap_err()
        .contains("not reachable"));
        assert!(run(&request(&dest, vec![]), None, &Control::default()).is_err());
        assert_eq!(fs::read_dir(&dest).unwrap().count(), 0);
    }

    #[test]
    fn cancelling_removes_the_staging_folder() {
        let (_t, src, dest) = dirs();
        let control = Control::default();
        control.cancel.store(true, Ordering::Release);
        let err = run(
            &request(&dest, vec![TransferItem { label: "x".into(), files: vec![file(&src, "a.txt", b"a")] }]),
            None,
            &control,
        )
        .unwrap_err();
        assert_eq!(err, CANCELLED);
        assert_eq!(control.snapshot().state, "cancelled");
        assert_eq!(fs::read_dir(&dest).unwrap().count(), 0);
    }

    #[test]
    fn incomplete_archive_volume_sets_are_rejected() {
        let (_t, src, dest) = dirs();
        let item = TransferItem {
            label: "x".into(),
            files: vec![file(&src, "g.part1.rar", b"1"), file(&src, "g.part3.rar", b"3")],
        };
        assert!(run(&request(&dest, vec![item]), None, &Control::default()).is_err());
    }

    #[test]
    fn extracts_archives_next_to_the_copy_when_a_helper_exists() {
        let Some(exe) = acquire::helper() else { return };
        let (_t, src, dest) = dirs();
        let content = src.join("content");
        fs::create_dir_all(&content).unwrap();
        fs::write(content.join("readme.txt"), b"hello").unwrap();
        let zip = src.join("game.zip");
        assert!(std::process::Command::new(&exe)
            .args(["a", "-tzip"])
            .arg(&zip)
            .arg(content.join("readme.txt"))
            .stdout(Stdio::null())
            .status()
            .unwrap()
            .success());
        let size = fs::metadata(&zip).unwrap().len();
        let mut req = request(
            &dest,
            vec![TransferItem {
                label: "Main".into(),
                files: vec![TransferFile {
                    source: zip.to_string_lossy().into(),
                    relative: "game.zip".into(),
                    size,
                }],
            }],
        );
        req.extract = true;
        let out = run(&req, None, &Control::default()).unwrap();
        assert_eq!(fs::read(out.join("Main/game.zip-extracted/readme.txt")).unwrap(), b"hello");
        assert!(out.join("Main/game.zip").is_file());
    }
}
