# The test version

A Windows build that someone can try beside the Galroon they use every day. It is made from any branch, kept as an
artifact of its workflow run, and never published as a release.

**Get one:** push a branch named `test-build/…`, or run the workflow *Windows test version*. The installer is the
artifact `galroon-test-windows`. It is not signed, so Windows asks before running it.

## What keeps it apart

| | Everyday | Test version |
| --- | --- | --- |
| Name, window, icon | Galroon, blue | Galroon Test / Galroon 測試版, orange |
| Program | `%LOCALAPPDATA%\Galroon` | `%LOCALAPPDATA%\Galroon Test` |
| Data | `%LOCALAPPDATA%\app.galroon.desktop` | `%LOCALAPPDATA%\app.galroon.desktop.test` |
| Credentials | `Galroon…` | `Galroon….Test` |
| Local port and control pipe | chosen per data folder | chosen per data folder |

A test build is one compiled with `GALROON_TRIAL` set, so no missing setting can turn its limits off
(`crates/core/src/trial.rs`). It:

- moves and removes files only inside its sample collection. Copying writes new files where someone chooses, and never
  replaces one;
- does not change lists on VNDB or Bangumi;
- makes no scheduled backups, whose clean-up would remove older backups of the same collection, because a copied
  collection has the identity of the original;
- does not listen on the network, does not pair with another Core and does not update itself.

Scanning, matching, editing, and copying files to this computer work as usual.

## What there is to look at

- **The sample:** the fictional collection of the screenshots (`tests/ui/make-sample.ts`), with small real archives.
- **A copy of someone's own collection:** any Galroon backup. Its sources then have to be pointed at where the folders
  are on this computer, under Sources.
- **A folder of theirs:** read, never changed.

## How it is checked

- `crates/core/tests/trial.rs` tries every way to change files, on Linux and Windows.
- `tests/windows/beside.ts` installs the released version and the test version on a Windows runner, uses both through
  their windows, and compares every file, credential and registry entry of the released one before and after.

**Remove it:** uninstall *Galroon Test* from Windows settings and tick the box to delete its data.
