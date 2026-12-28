//! What was copied to this device, so that it can be opened again and given back when its space is needed.
//!
//! The desktop app keeps this list beside its own settings: it is about one computer, not about the collection, and
//! never leaves it. A folder goes to the Recycle Bin only on a person's word.
use crate::plans;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, UNIX_EPOCH},
};
type R<T> = Result<T, String>;

const FILE: &str = "copies.json";
/// Changed files that are named; the rest are counted.
const NAMED: usize = 5;
/// A folder with more files than this is measured no further.
const MAX_FILES: usize = 300_000;

/// What a copy belongs to.
#[derive(Clone, Debug, Deserialize)]
pub struct About {
    pub library: String,
    pub work: String,
    pub title: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Copy {
    pub id: String,
    pub library: String,
    pub work: String,
    /// What the work was called then, for when it is not in the collection any more.
    pub title: String,
    pub folder: String,
    /// When it was complete, in seconds.
    pub copied: i64,
}
#[derive(Debug, Serialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Present,
    /// Its drive is not there now.
    Away,
    /// Somebody moved, renamed or deleted it.
    Gone,
}
#[derive(Debug, Serialize)]
pub struct Found {
    #[serde(flatten)]
    pub copy: Copy,
    pub state: State,
    pub bytes: u64,
    /// Files that are newer than the copy, such as save data: how many, and the names of some.
    pub changed: usize,
    pub changed_names: Vec<String>,
    /// Free space on its drive.
    pub free: Option<u64>,
}

/// One change at a time: a copy can finish while another is forgotten.
static CHANGES: Mutex<()> = Mutex::new(());

fn read(dir: &Path) -> R<Vec<Copy>> {
    match fs::read(dir.join(FILE)) {
        Ok(raw) => serde_json::from_slice(&raw).map_err(|e| format!("The list of copies is damaged: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.to_string()),
    }
}
fn change<T>(dir: &Path, change: impl FnOnce(&mut Vec<Copy>) -> T) -> R<T> {
    let _one = CHANGES.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut copies = read(dir)?;
    let result = change(&mut copies);
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let next = dir.join(format!("{FILE}.{}.new", crate::db::id()));
    let raw = serde_json::to_vec_pretty(&copies).map_err(|e| e.to_string())?;
    let written = fs::write(&next, raw).and_then(|()| fs::rename(&next, dir.join(FILE)));
    if written.is_err() {
        let _ = fs::remove_file(&next);
    }
    written.map_err(|e| e.to_string())?;
    Ok(result)
}
pub fn remember(dir: &Path, about: &About, folder: &Path) -> R<()> {
    let folder = folder.to_string_lossy().into_owned();
    change(dir, |copies| {
        copies.retain(|copy| copy.folder != folder);
        copies.push(Copy {
            id: crate::db::id(),
            library: about.library.clone(),
            work: about.work.clone(),
            title: about.title.clone(),
            folder,
            copied: crate::db::now(),
        });
    })
}
pub fn forget(dir: &Path, id: &str) -> R<()> {
    change(dir, |copies| copies.retain(|copy| copy.id != id))
}
/// Everything copied from one collection, or only of one work, the latest first, as it is on disk now.
pub fn list(dir: &Path, library: &str, work: Option<&str>) -> R<Vec<Found>> {
    let mut copies = read(dir)?;
    copies.retain(|copy| copy.library == library && work.is_none_or(|work| copy.work == work));
    copies.reverse();
    Ok(copies.into_iter().map(look).collect())
}
fn look(copy: Copy) -> Found {
    let folder = PathBuf::from(&copy.folder);
    let mut found =
        Found { state: State::Present, bytes: 0, changed: 0, changed_names: Vec::new(), free: None, copy };
    if !folder.is_dir() {
        let drive = folder.ancestors().last().unwrap_or(&folder);
        found.state = if drive.is_dir() { State::Gone } else { State::Away };
        return found;
    }
    found.free = space(&folder);
    // Copying takes the time it takes, and clocks of file systems are coarse.
    let copied = UNIX_EPOCH + Duration::from_secs(found.copy.copied.max(0) as u64 + 2);
    let mut open = vec![folder.clone()];
    let mut seen = 0;
    while let Some(next) = open.pop() {
        for entry in fs::read_dir(&next).into_iter().flatten().flatten() {
            // Of the entry itself, so a link leads nowhere and counts for nothing.
            let Ok(meta) = entry.metadata() else { continue };
            seen += 1;
            if seen > MAX_FILES {
                return found;
            }
            if meta.is_dir() && !crate::scan::link(&meta) {
                open.push(entry.path());
            } else if meta.is_file() {
                found.bytes += meta.len();
                if meta.modified().is_ok_and(|at| at > copied) {
                    found.changed += 1;
                    if found.changed_names.len() < NAMED {
                        let name = entry.path();
                        let name = name.strip_prefix(&folder).unwrap_or(&name);
                        found.changed_names.push(name.to_string_lossy().replace('\\', "/"));
                    }
                }
            }
        }
    }
    found
}
/// Free space where a folder is or would be made.
pub fn space(folder: &Path) -> Option<u64> {
    let there = folder.ancestors().filter(|p| p.is_absolute()).find(|p| p.is_dir())?;
    fs2::available_space(there).ok()
}
/// The folder of a copy that may be given up: one that this app made and that is still an ordinary folder.
pub fn removable(dir: &Path, id: &str) -> R<PathBuf> {
    let copy =
        read(dir)?.into_iter().find(|copy| copy.id == id).ok_or("This copy is not in the list any more")?;
    let folder = PathBuf::from(&copy.folder);
    if !folder.is_absolute() || folder.parent().is_none() {
        return Err("Not a folder that Galroon copied".into());
    }
    let meta = fs::symlink_metadata(&folder).map_err(|_| "The folder is not there any more")?;
    if !meta.is_dir() || crate::scan::link(&meta) {
        return Err("Not a folder that Galroon copied".into());
    }
    plans::validate_chain(&folder)?;
    Ok(folder)
}
/// To the Recycle Bin, as if deleted in Explorer: Windows asks by itself when something would be gone for good.
#[cfg(windows)]
pub fn recycle(folder: &Path) -> R<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW,
    };
    // A list of paths, so it ends with two zeros.
    let from = folder.as_os_str().encode_wide().chain([0, 0]).collect::<Vec<u16>>();
    // SAFETY: plain data, for which all zeros is a valid empty request.
    let mut operation: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    operation.wFunc = FO_DELETE;
    operation.pFrom = from.as_ptr();
    operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING) as u16;
    // SAFETY: `from` outlives the call and ends as the function requires.
    let code = unsafe { SHFileOperationW(&mut operation) };
    if code != 0 {
        crate::diagnostics::record("error", "desktop.recycle", &format!("Windows said {code:#x}"), None);
    }
    if folder.exists() {
        Err("COPY_STILL_THERE".into())
    } else {
        Ok(())
    }
}
#[cfg(not(windows))]
pub fn recycle(_: &Path) -> R<()> {
    Err("Only the Windows app can move folders to the Recycle Bin".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn about(work: &str) -> About {
        About { library: "lib".into(), work: work.into(), title: work.to_uppercase() }
    }
    #[test]
    fn a_copy_is_found_again_with_what_was_added_to_it() {
        let t = tempfile::tempdir().unwrap();
        let (dir, games) = (t.path().join("app"), t.path().join("games"));
        assert!(list(&dir, "lib", None).unwrap().is_empty());
        let folder = games.join("Sky");
        fs::create_dir_all(folder.join("save")).unwrap();
        fs::write(folder.join("game.exe"), b"12345").unwrap();
        remember(&dir, &about("sky"), &folder).unwrap();
        remember(&dir, &About { library: "other".into(), ..about("moon") }, &games.join("Moon")).unwrap();

        assert!(list(&dir, "lib", Some("moon")).unwrap().is_empty());
        assert!(space(&games.join("not/there/yet")).is_some());
        assert!(space(Path::new("nowhere")).is_none());
        let found = list(&dir, "lib", Some("sky")).unwrap();
        assert_eq!(found.len(), 1);
        let sky = &found[0];
        assert_eq!((sky.state, sky.bytes, sky.changed), (State::Present, 5, 0));
        assert_eq!((sky.copy.work.as_str(), sky.copy.title.as_str()), ("sky", "SKY"));
        assert!(sky.free.is_some());

        // A save made later is counted and named.
        let save = fs::File::create(folder.join("save/slot1.dat")).unwrap();
        save.set_modified(std::time::SystemTime::now() + Duration::from_secs(60)).unwrap();
        let sky = &list(&dir, "lib", None).unwrap()[0];
        assert_eq!((sky.changed, sky.changed_names.clone()), (1, vec!["save/slot1.dat".to_owned()]));

        // Copied to the same place once more: one entry.
        remember(&dir, &about("sky"), &folder).unwrap();
        assert_eq!(list(&dir, "lib", None).unwrap().len(), 1);
        fs::remove_dir_all(&folder).unwrap();
        let sky = &list(&dir, "lib", None).unwrap()[0];
        assert_eq!(sky.state, State::Gone);
        assert!(removable(&dir, &sky.copy.id).is_err());
        forget(&dir, &sky.copy.id).unwrap();
        assert!(list(&dir, "lib", None).unwrap().is_empty());
        assert_eq!(list(&dir, "other", None).unwrap().len(), 1);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "nothing half-written stays");
    }
    #[test]
    fn only_a_folder_that_was_copied_can_be_given_up() {
        let t = tempfile::tempdir().unwrap();
        let folder = t.path().join("Sky");
        fs::create_dir(&folder).unwrap();
        remember(t.path(), &about("sky"), &folder).unwrap();
        let id = list(t.path(), "lib", None).unwrap()[0].copy.id.clone();
        assert_eq!(removable(t.path(), &id).unwrap(), folder);
        assert!(removable(t.path(), "someone-else").is_err());
        #[cfg(unix)]
        {
            // Swapped for a link to somewhere else.
            fs::remove_dir(&folder).unwrap();
            fs::create_dir(t.path().join("precious")).unwrap();
            std::os::unix::fs::symlink(t.path().join("precious"), &folder).unwrap();
            assert!(removable(t.path(), &id).is_err());
        }
        fs::write(t.path().join(FILE), b"[{").unwrap();
        assert!(list(t.path(), "lib", None).is_err());
        assert!(remember(t.path(), &about("sky"), &folder).is_err());
        assert_eq!(fs::read(t.path().join(FILE)).unwrap(), b"[{", "a damaged list is not replaced");
    }
    #[cfg(windows)]
    #[test]
    fn a_folder_goes_to_the_recycle_bin_with_all_that_is_in_it() {
        let t = tempfile::tempdir().unwrap();
        let folder = t.path().join("夏空 (copy)");
        fs::create_dir_all(folder.join("save")).unwrap();
        fs::write(folder.join("save/slot1.dat"), b"1").unwrap();
        fs::write(t.path().join("beside.txt"), b"2").unwrap();
        recycle(&folder).unwrap();
        assert!(!folder.exists());
        assert!(t.path().join("beside.txt").exists());
        assert!(recycle(&t.path().join("never there")).is_ok());
    }
}
