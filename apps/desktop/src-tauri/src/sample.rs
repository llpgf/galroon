//! The sample collection a test build brings along: a pack with the files and a backup of their catalog.
use galroon_core::{acquire, backup, db, trial};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[derive(Debug, Serialize)]
pub struct Sample {
    /// A backup to restore, and its checksum.
    pub backup: PathBuf,
    pub sha256: String,
    /// Where the files of its one source are now.
    pub library: PathBuf,
}
/// Unpack a fresh copy, so every visit starts from the same files. Earlier copies are removed when nothing uses them.
pub fn unpack(pack: &Path, data: &Path) -> Result<Sample, String> {
    if !trial::on() {
        return Err("Only the test version has a sample collection".into());
    }
    let home = trial::sample_dir(data);
    if let Ok(earlier) = fs::read_dir(&home) {
        for copy in earlier.flatten() {
            let _ = fs::remove_dir_all(copy.path());
        }
    }
    let copy = home.join(db::id());
    fs::create_dir_all(&copy).map_err(|e| e.to_string())?;
    let tool = acquire::helper().ok_or(galroon_core::say::ARCHIVE_TOOL_MISSING_COPY)?;
    let mut command = Command::new(tool);
    command
        .args(["x", "-y", "-bd"])
        .arg(format!("-o{}", copy.display()))
        .arg("--")
        .arg(pack)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x08000000);
    if !command.status().map_err(|e| e.to_string())?.success() {
        return Err("The sample collection could not be unpacked".into());
    }
    let folder = copy.join("backup");
    let manifest = backup::inspect(&folder)?;
    // Where its files are filed: the one place a test version may move them to.
    fs::create_dir(copy.join("filed")).map_err(|e| e.to_string())?;
    Ok(Sample { backup: folder, sha256: manifest.sha256, library: copy.join("library") })
}
