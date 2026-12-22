//! A test build that people run beside their everyday Galroon, without any way for it to touch that one or the real
//! files.
//!
//! It is chosen when the program is built (`GALROON_TRIAL=<label>`), so a missing setting cannot turn the protection
//! off. In a test build:
//! - files and folders may be moved or removed inside the sample collection only. Copying to a folder the person
//!   chooses writes new files and never replaces one, so that works everywhere;
//! - lists on VNDB and Bangumi are read, never changed;
//! - scheduled backups are off, because their clean-up removes older backups of the same collection, and a copied
//!   collection is the same collection;
//! - the network listener and update checks are off;
//! - credentials are kept under names of their own.
use serde_json::{json, Value};
use std::{
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
type R<T> = Result<T, String>;

/// What this build is called, such as a commit. `None` in every ordinary build.
pub const BUILD: Option<&str> = option_env!("GALROON_TRIAL");
static ENTERED: AtomicBool = AtomicBool::new(false);

/// Behave as a test build for the rest of this process. For tests; it cannot be undone.
pub fn enter() {
    ENTERED.store(true, Ordering::SeqCst);
}
pub fn on() -> bool {
    BUILD.is_some() || ENTERED.load(Ordering::SeqCst)
}
/// Name for something kept outside the data folder, such as a credential, so the two installations never share it.
pub fn name(ordinary: &str) -> String {
    if on() {
        format!("{ordinary}.Test")
    } else {
        ordinary.into()
    }
}
/// The sample collection sits beside the data folder: sources may not be inside it.
pub fn sample_dir(device_dir: &Path) -> PathBuf {
    device_dir.parent().unwrap_or(device_dir).join("sample")
}
static SAMPLE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
/// Remember where the sample collection of this Core is.
pub(crate) fn opened(device_dir: &Path) {
    if on() {
        let _ = SAMPLE.set(sample_dir(device_dir));
    }
}
/// Refuse a change to files outside the sample collection.
pub fn files<'a>(paths: impl IntoIterator<Item = &'a Path>) -> R<()> {
    if !on() {
        return Ok(());
    }
    let sample = SAMPLE.get().and_then(|dir| dir.canonicalize().ok());
    match sample {
        Some(sample) if paths.into_iter().all(|path| inside(&sample, path)) => Ok(()),
        _ => Err(crate::say::TRIAL_FILES.into()),
    }
}
/// Whether a path, which may not exist yet, is under `dir` once links are followed.
fn inside(dir: &Path, path: &Path) -> bool {
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    path.ancestors().find_map(|p| p.canonicalize().ok()).is_some_and(|existing| existing.starts_with(dir))
}
/// Refuse a change to a list kept by VNDB or Bangumi.
pub fn account() -> R<()> {
    if on() {
        Err(crate::say::TRIAL_ACCOUNT.into())
    } else {
        Ok(())
    }
}
/// What programs are told about it, or null in an ordinary build.
pub fn describe(device_dir: &Path) -> Value {
    if on() {
        // As sources are written, so the two can be compared.
        let sample = sample_dir(device_dir);
        let sample = sample.canonicalize().unwrap_or(sample);
        json!({"build":BUILD.unwrap_or("dev"),"sample":sample})
    } else {
        Value::Null
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_paths_that_end_up_in_the_folder_count_as_inside() {
        let t = tempfile::tempdir().unwrap();
        let base = t.path().canonicalize().unwrap();
        let (sample, real) = (base.join("sample"), base.join("real"));
        std::fs::create_dir_all(sample.join("game")).unwrap();
        std::fs::create_dir_all(real.join("game")).unwrap();
        for ok in ["", "game", "game/new folder/deeper.zip", "not yet"] {
            assert!(inside(&sample, &sample.join(ok)), "{ok}");
        }
        for no in [real.join("game"), base.clone(), base.join("sample 2/x"), sample.join("../real/game")] {
            assert!(!inside(&sample, &no), "{}", no.display());
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&real, sample.join("link")).unwrap();
            assert!(!inside(&sample, &sample.join("link/game")));
        }
    }
    #[test]
    fn an_ordinary_build_is_not_held_back() {
        assert!(!on(), "Tests of the ordinary build must not run with GALROON_TRIAL set");
        assert_eq!(files([Path::new("/anywhere")]), Ok(()));
        assert_eq!(account(), Ok(()));
        assert_eq!(name("Galroon.VNDB"), "Galroon.VNDB");
        assert_eq!(describe(Path::new("/x")), Value::Null);
    }
}
