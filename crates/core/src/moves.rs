//! What the disk has to say about a move: whether it can happen at all, whether a file is still the same one without
//! reading it, whether a folder can go in one piece, and what is left behind.
use crate::{db::id, plans::Item, scan};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeSet, HashSet},
    fs, io,
    path::{Path, PathBuf},
};
type R<T> = Result<T, String>;

/// Tells a file from any other on its file system. Renaming keeps all of it; writing to the file does not.
/// The number of the volume is left out: Btrfs hands out a new one at every mount.
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
pub struct Mark {
    pub file: String,
    pub mtime: String,
}
/// The size and mark of a regular file.
pub fn mark(path: &Path) -> R<(u64, Mark)> {
    let meta = fs::symlink_metadata(path).map_err(|e| crate::say::file_error(path, &e))?;
    if !meta.is_file() || scan::link(&meta) {
        return Err("Not a regular file".into());
    }
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|t| t.as_nanos().to_string())
        .unwrap_or_default();
    let file = number(path, &meta).map_err(|e| crate::say::file_error(path, &e))?;
    Ok((meta.len(), Mark { file, mtime }))
}
#[cfg(unix)]
fn number(_: &Path, meta: &fs::Metadata) -> io::Result<String> {
    use std::os::unix::fs::MetadataExt;
    Ok(meta.ino().to_string())
}
#[cfg(windows)]
fn number(path: &Path, _: &fs::Metadata) -> io::Result<String> {
    let info = handle_info(path)?;
    Ok(((u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow)).to_string())
}
#[cfg(not(any(unix, windows)))]
fn number(_: &Path, _: &fs::Metadata) -> io::Result<String> {
    Err(io::ErrorKind::Unsupported.into())
}
#[cfg(windows)]
pub(crate) fn handle_info(
    path: &Path,
) -> io::Result<windows_sys::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    // Attributes only, so a file another program holds open can be looked at; the flag opens folders too.
    let f = fs::OpenOptions::new().access_mode(0x80).custom_flags(0x0200_0000).open(path)?;
    let mut info = unsafe { std::mem::zeroed() };
    let ok = unsafe {
        windows_sys::Win32::Storage::FileSystem::GetFileInformationByHandle(f.as_raw_handle(), &mut info)
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(info)
}

/// Whether a folder is on a disk of this computer. File numbers seen over a network are the server's or made up.
#[cfg(target_os = "macos")]
fn local(path: &Path) -> bool {
    statfs(path).is_some_and(|s| s.f_flags & libc::MNT_LOCAL as u32 != 0)
}
#[cfg(target_os = "linux")]
fn local(path: &Path) -> bool {
    // NFS, SMB, CIFS, SMB2, FUSE, 9P, AFS, Ceph
    const REMOTE: [i64; 8] =
        [0x6969, 0x517B, 0xFF53_4D42, 0xFE53_4D42, 0x6573_5546, 0x0102_1997, 0x5346_414F, 0x00C3_6400];
    statfs(path).is_some_and(|s| !REMOTE.contains(&(s.f_type as i64 & 0xFFFF_FFFF)))
}
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn statfs(path: &Path) -> Option<libc::statfs> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut out = unsafe { std::mem::zeroed() };
    (unsafe { libc::statfs(path.as_ptr(), &mut out) } == 0).then_some(out)
}
#[cfg(windows)]
fn local(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    let Some(Component::Prefix(prefix)) = path.components().next() else { return false };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else { return false };
    let root = [u16::from(letter), u16::from(b':'), u16::from(b'\\'), 0];
    const REMOVABLE: u32 = 2;
    const FIXED: u32 = 3;
    matches!(
        unsafe { windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(root.as_ptr()) },
        REMOVABLE | FIXED
    )
}
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn local(_: &Path) -> bool {
    false
}

/// Renames without ever replacing anything: the kernel refuses when the new name is taken.
pub fn rename_new(a: &Path, b: &Path) -> io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let aw: Vec<u16> = a.as_os_str().encode_wide().chain(Some(0)).collect();
        let bw: Vec<u16> = b.as_os_str().encode_wide().chain(Some(0)).collect();
        if unsafe { windows_sys::Win32::Storage::FileSystem::MoveFileExW(aw.as_ptr(), bw.as_ptr(), 0x8) } == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        use std::os::unix::ffi::OsStrExt;
        let ac = std::ffi::CString::new(a.as_os_str().as_bytes())?;
        let bc = std::ffi::CString::new(b.as_os_str().as_bytes())?;
        #[cfg(target_os = "macos")]
        let rc = unsafe { libc::renamex_np(ac.as_ptr(), bc.as_ptr(), libc::RENAME_EXCL) };
        #[cfg(target_os = "linux")]
        let rc = unsafe {
            libc::renameat2(libc::AT_FDCWD, ac.as_ptr(), libc::AT_FDCWD, bc.as_ptr(), libc::RENAME_NOREPLACE)
        };
        if rc != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        let _ = (a, b);
        Err(io::ErrorKind::Unsupported.into())
    }
}

/// Moves a small file of its own from one folder to the other, which is the only sure way to know that Core may.
/// A folder can be mounted read-only, and two mounts of one disk look like one but refuse a rename.
/// Answers whether files can be told apart by their mark there, so that their content need not be read.
pub fn probe(from: &Path, to: &Path) -> R<bool> {
    let name = format!(".galroon-probe-{}", id());
    let (a, b) = (from.join(&name), to.join(format!("{name}-moved")));
    let made = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&a)
        .and_then(|mut f| io::Write::write_all(&mut f, b"galroon\n"));
    if let Err(e) = made {
        let _ = fs::remove_file(&a);
        return Err(refused(from, to, from, &e));
    }
    let before = mark(&a).ok();
    if let Err(e) = rename_new(&a, &b) {
        let _ = fs::remove_file(&a);
        return Err(refused(from, to, to, &e));
    }
    let after = mark(&b).ok();
    fs::remove_file(&b).map_err(|e| refused(from, to, to, &e))?;
    Ok(before.is_some() && before == after && local(from) && local(to))
}
fn refused(from: &Path, to: &Path, at: &Path, error: &io::Error) -> String {
    match error.kind() {
        io::ErrorKind::ReadOnlyFilesystem => crate::say::FOLDER_READ_ONLY.with(&[("folder", &at.display())]),
        io::ErrorKind::PermissionDenied => crate::say::FOLDER_NOT_WRITABLE.with(&[("folder", &at.display())]),
        io::ErrorKind::CrossesDevices => {
            crate::say::SEPARATE_MOUNTS.with(&[("from", &from.display()), ("to", &to.display())])
        }
        _ => crate::say::file_reason(at, error).unwrap_or_else(|| {
            crate::say::MOVE_FAILED.with(&[
                ("from", &from.display()),
                ("to", &to.display()),
                ("reason", error),
            ])
        }),
    }
}

/// The folder that can be renamed as one to file all of `items`, and its new place `to`. That is so when it holds
/// nothing else a scan would care about. Links, system files and empty folders go along; an unknown file does not,
/// so with one of those the files move one by one.
pub fn whole_folder(items: &[Item], to: &Path, roots: &[PathBuf]) -> Option<PathBuf> {
    let mut from: Option<PathBuf> = None;
    for item in items {
        let (source, target) = (Path::new(&item.source), Path::new(&item.target));
        let inside = target.strip_prefix(to).ok().filter(|p| !p.as_os_str().is_empty())?;
        if !source.ends_with(inside) {
            return None;
        }
        let folder = source.ancestors().nth(inside.components().count())?;
        match &from {
            Some(known) if known != folder => return None,
            Some(_) => {}
            None => from = Some(folder.to_path_buf()),
        }
    }
    let from = from?;
    if !from.is_dir()
        || fs::symlink_metadata(to).is_ok()
        || to.starts_with(&from)
        || roots.iter().any(|root| root.starts_with(&from))
    {
        return None;
    }
    let ours: HashSet<&Path> = items.iter().map(|i| Path::new(i.source.as_str())).collect();
    let mut pending = vec![from.clone()];
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(&dir).ok()? {
            let entry = entry.ok()?;
            let path = entry.path();
            if crate::backup::protected_path(&path) {
                return None;
            }
            if entry.file_name().to_str().is_some_and(scan::system_entry) {
                continue;
            }
            let meta = fs::symlink_metadata(&path).ok()?;
            if scan::link(&meta) {
                continue;
            }
            if meta.is_dir() {
                pending.push(path);
            } else if meta.is_file() && !ours.contains(path.as_path()) {
                return None;
            }
        }
    }
    Some(from)
}

/// Names that systems leave in folders by themselves and make again when they need them.
fn disposable(name: &str) -> bool {
    name.starts_with("._")
        || matches!(name, "@eaDir" | ".DS_Store")
        || matches!(name.to_ascii_lowercase().as_str(), "thumbs.db" | "desktop.ini")
}
/// Removes the folders that moving `items` away has emptied, up to the source they are in and never the source
/// itself. Answers those that now hold nothing but system files; with `system` these are removed as well.
pub fn tidy(items: &[Item], roots: &[PathBuf], system: bool) -> Vec<PathBuf> {
    let mut folders: Vec<PathBuf> = items
        .iter()
        .filter_map(|i| Path::new(&i.source).parent())
        .map(Path::to_path_buf)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    folders.sort_by_key(|p| std::cmp::Reverse(p.components().count()));
    let mut left = BTreeSet::new();
    for folder in folders {
        for dir in folder.ancestors() {
            if !roots.iter().any(|root| dir.starts_with(root) && dir != root) {
                break;
            }
            if fs::symlink_metadata(dir).is_err() {
                continue;
            }
            if fs::remove_dir(dir).is_ok() {
                continue;
            }
            match only_system(dir) {
                Some(names) if system => {
                    for path in names {
                        let _ =
                            if path.is_dir() { fs::remove_dir_all(&path) } else { fs::remove_file(&path) };
                    }
                    if fs::remove_dir(dir).is_ok() {
                        continue;
                    }
                }
                Some(_) => {
                    left.insert(dir.to_path_buf());
                }
                None => {}
            }
            break;
        }
    }
    left.into_iter().collect()
}
fn only_system(dir: &Path) -> Option<Vec<PathBuf>> {
    let mut names = Vec::new();
    for entry in fs::read_dir(dir).ok()? {
        let entry = entry.ok()?;
        if entry.file_type().ok()?.is_symlink() || !entry.file_name().to_str().is_some_and(disposable) {
            return None;
        }
        names.push(entry.path());
    }
    (!names.is_empty()).then_some(names)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn item(source: &Path, target: &Path) -> Item {
        Item {
            id: id(),
            file_id: id(),
            source: source.to_string_lossy().into(),
            target: target.to_string_lossy().into(),
            sha256: String::new(),
            size: 0,
            retained: None,
            mark: None,
            loose: false,
        }
    }
    fn folder() -> (tempfile::TempDir, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().canonicalize().unwrap();
        (t, root)
    }
    #[test]
    fn a_mark_survives_a_rename_and_notices_a_change() {
        let (_t, root) = folder();
        let (a, b) = (root.join("a"), root.join("b"));
        fs::write(&a, b"one").unwrap();
        let before = mark(&a).unwrap();
        rename_new(&a, &b).unwrap();
        assert_eq!(mark(&b).unwrap(), before);
        fs::write(&a, b"two").unwrap();
        assert_ne!(mark(&a).unwrap().1, before.1);
        assert_eq!(rename_new(&a, &b).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&b).unwrap(), b"one");
    }
    #[test]
    fn a_probe_leaves_nothing_behind() {
        let (_t, root) = folder();
        let (from, to) = (root.join("from"), root.join("to"));
        fs::create_dir(&from).unwrap();
        fs::create_dir(&to).unwrap();
        probe(&from, &to).unwrap();
        probe(&from, &from).unwrap();
        assert!(fs::read_dir(&from).unwrap().next().is_none());
        assert!(fs::read_dir(&to).unwrap().next().is_none());
    }
    #[cfg(unix)]
    #[test]
    fn a_probe_names_the_folder_that_refuses() {
        use std::os::unix::fs::PermissionsExt;
        if unsafe { libc::geteuid() } == 0 {
            return; // root may write anywhere
        }
        let (_t, root) = folder();
        let (from, to) = (root.join("from"), root.join("to"));
        fs::create_dir(&from).unwrap();
        fs::create_dir(&to).unwrap();
        for (closed, open) in [(&from, &to), (&to, &from)] {
            fs::set_permissions(closed, fs::Permissions::from_mode(0o555)).unwrap();
            let error = probe(&from, &to).unwrap_err();
            fs::set_permissions(closed, fs::Permissions::from_mode(0o755)).unwrap();
            assert_eq!(error, crate::say::FOLDER_NOT_WRITABLE.with(&[("folder", &closed.display())]));
            assert!(fs::read_dir(open).unwrap().next().is_none());
        }
        let error = refused(&from, &to, &to, &io::Error::from_raw_os_error(libc::EXDEV));
        assert_eq!(crate::say::find(&error).unwrap().message.code, "separate_mounts");
        let error = refused(&from, &to, &from, &io::Error::from_raw_os_error(libc::EROFS));
        assert_eq!(crate::say::find(&error).unwrap().message.code, "folder_read_only");
    }
    #[test]
    fn a_folder_goes_as_one_only_when_everything_in_it_is_filed() {
        let (_t, root) = folder();
        let (from, to) = (root.join("in/work"), root.join("lib/work"));
        fs::create_dir_all(from.join("disc/empty")).unwrap();
        fs::write(from.join("disc/a.iso"), b"a").unwrap();
        fs::write(from.join(".DS_Store"), b"").unwrap();
        let items = [item(&from.join("disc/a.iso"), &to.join("disc/a.iso"))];
        let roots = [root.join("in"), root.join("lib")];
        assert_eq!(whole_folder(&items, &to, &roots), Some(from.clone()));
        // Never the source itself, nor a folder that holds one.
        assert_eq!(whole_folder(&items, &to, &[from.clone()]), None);
        fs::write(from.join("new.txt"), b"unknown").unwrap();
        assert_eq!(whole_folder(&items, &to, &roots), None);
        fs::remove_file(from.join("new.txt")).unwrap();
        fs::create_dir_all(&to).unwrap();
        assert_eq!(whole_folder(&items, &to, &roots), None);
    }
    #[test]
    fn tidying_stops_at_the_source_and_at_anything_that_is_still_used() {
        let (_t, root) = folder();
        let source = root.join("in");
        fs::create_dir_all(source.join("batch/one/sub")).unwrap();
        fs::create_dir_all(source.join("batch/two")).unwrap();
        fs::write(source.join("batch/two/keep"), b"k").unwrap();
        let roots = [source.clone()];
        let gone = item(&source.join("batch/one/sub/a"), &root.join("x"));
        assert!(tidy(&[gone], &roots, false).is_empty());
        assert!(!source.join("batch/one").exists() && source.join("batch/two/keep").exists());
        // System files are only reported at first, and then removed when asked.
        fs::remove_file(source.join("batch/two/keep")).unwrap();
        fs::create_dir(source.join("batch/two/@eaDir")).unwrap();
        fs::write(source.join("batch/two/@eaDir/thumb"), b"").unwrap();
        let gone = [item(&source.join("batch/two/keep"), &root.join("y"))];
        assert_eq!(tidy(&gone, &roots, false), [source.join("batch/two")]);
        assert!(source.join("batch/two/@eaDir/thumb").exists());
        assert!(tidy(&gone, &roots, true).is_empty());
        assert!(source.exists() && !source.join("batch").exists());
    }
}
