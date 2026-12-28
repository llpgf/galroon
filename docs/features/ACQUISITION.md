## Installed queued-path and publication-journal failures — 2026-09-08

Current installed Core41 passes three real Windows filesystem fault/restart/retry cases in path-faults-installed41-r1: a prepared source directory replaced by an NTFS junction, a prepared destination replaced by a junction, and an empty directory occupying publication.json. Each case uses a fresh generated two-file resource plus a separate generated sentinel directory. Initial scan/acquisition preparation uses the Core library with a paused durable job; both executions use the separate installed executable through authenticated HTTP resume. Junction cases fail with Linked paths before publishing or touching the sentinel target. The journal case copies both complete files into staging, then fails without publishing. Source and sentinel remain exact.

After scoped Core shutdown, the junction is unlinked nonrecursively and its original generated directory restored, or the verified empty journal obstruction is removed. Restart retains failed task state; HTTP resume completes with exact source-relative names and hashes, and the timeline retains the failed transition. All three test Cores stop through their identity channel. Independent Python readback after shutdown verifies six source files, six corresponding published files and three sentinels across the cases, including no remaining reparse points under the checked trees. The separate native-editor Desktop94396/Core91220 remain running while the user handles the unrelated download overlay.

Evidence: crates/core/examples/verify_path_faults_http.rs; test-output/mvp-goal/path-faults-installed41-r1/{report.json,post-stop-hashes.json,verify-post.py} and each case's failed/completed-job, timeline, hashes and cleanup JSON. Build and run passed; log path-faults-installed41-r1.log. Installed hash07b2e08bf1f4a022306b384aa5a0cc67a7ce656124ff2beb2b68bcc909cade84. The report's staged_files_preserved flag applies only to the journal case; junction cases reject before staging. This does not prove actual disk-full, every reparse/UNC/TOCTOU boundary or native fault dialogs. No product runtime change/package rebuild; current task-messages-package and prior271 Core/85 frontend/8 controller tests remain unchanged. Q18–19/Q30–32/Q34 gain these specific fault cases; remaining M0–M6 and all numbered gates stay intact. Windows MVP is incomplete.

## Installed Windows midstream write failure and restart/retry — 2026-09-08

verify_midstream_http executes a real Windows LockFile range failure against the current installed Core41 (hash07b2e08bf1f4a022306b384aa5a0cc67a7ce656124ff2beb2b68bcc909cade84). A generated3,145,901-byte resource and paused acquisition are prepared through the Core library, then both executions use the separate installed executable and authenticated HTTP resume. Locking the second MiB lets the actual copy write exactly1,048,576 bytes before failing. The task reports failed/errors1, partial bytes match the original prefix, and neither final folder nor publication receipt exists. After unlock and actual Core stop/restart, failed state and the partial prefix persist. HTTP resume completes, source/published SHA256 match, and the timeline retains the failed transition. Python independently rechecked both complete files after the fault-test Core stopped.

Evidence: test-output/mvp-goal/midstream-installed41-r2/{report.json,failed-job.json,completed-job.json,timeline.json,hashes.json,post-stop-hashes.json,cleanup.json}; run log midstream-installed41-r2.log, verifier crates/core/examples/verify_midstream_http.rs. R1 completed copy/retry but its final assertion used the wrong audit field state instead of to; corrected verifier R2 passes. R1 is retained as a harness failure, not product failure or final pass. The error count retained after completion is historical; completion is checked from task state and complete output bytes.

The scoped fault-test Core stopped through its identity channel. Only the separate native-editor Desktop94396/Core91220 remain for the pending user-handled download overlay. This is generated-data installed-executable/HTTP/OS evidence, not a native fault-dialog test, actual disk-full or all filesystem boundaries. No production runtime change or package rebuild; task-messages-package,271 Core/85 frontend/8 controller prior evidence remain. Q18–19/Q34 gain this specific installed recovery proof; broader capacity/format/native/fault/scale and all other M0–M6 gates remain. Windows MVP is incomplete.

## M5 Windows Unicode long-path lifecycle — 2026-09-07

`cargo run -p galroon-core --example verify_long_paths -- test-output/mvp-goal/long-paths-20260907-r2` passed on this Windows host. The retained report records three generated source files (two Unicode text/binary fixtures plus a real bundled7-Zip-created ZIP), source maximum328 UTF-16 units, organized target589, copied target342 and extracted file364. Preview preserves original hashes; approved organization moves only the generated files; reopen then reviewed undo restores them; catalog export/restore retains the active managed root; acquisition from the restored catalog copies and extracts successfully; replay of the completed publication is idempotent. All original hashes match after the complete flow.

Evidence: `crates/core/examples/verify_long_paths.rs`, `test-output/mvp-goal/long-paths-20260907-r2/report.json` and retained fixture databases/files. r1 was the earlier copy-only two-file run; r2 adds real ZIP extraction and is the current expanded evidence. Work identity is manually seeded for this filesystem test, not matching accuracy evidence. This directly validates Core-library/filesystem/7-Zip behavior, not a separate HTTP or installed UI process, universal long-path support, UNC/offline junctions, component-length limits or every archive format. No runtime/schema/frontend changes in this increment: Core262 and frontend84/build evidence remains applicable; source39/debug38/installed35 remain distinct. Goal active and all remaining gates retained.

## M5 single active managed root — 2026-09-07

Organization now keeps one active destination in catalog setting `organization.managed_root`. Preview validates but does not select it; the first valid approval atomically selects it and registers a managed root, so Sources can relink it even before a move executes. Later previews, approvals and execution reject a different destination. A selected folder must be separate from source/quarantine/other managed roots, including offline Windows roots whose verbatim prefix differs. Same-root title/layout changes still support sequential undo. Downloads/extraction retain per-transfer destinations.

Historical root rows and approved item manifests are not rewritten or deleted. For a legacy catalog without the setting, the next explicitly approved organization plan (or execution of a previously approved plan) selects its destination; other historical locations remain indexed but are not additional active organization destinations. Source remap updates the selected path in the same transaction and retires old pending plans. Catalog backups now preserve this non-credential setting while removing credentials.

Full **262/262 Core passed**: `test-output/mvp-goal/managed-root-core-tests-r4.log`. Coverage includes invalid-digest/no-reservation, competing destinations/approval rollback, reopen, export/restore, remap/invalidation, nested/ancestor source rejection, overlap added after approval/no moves, same-root reorganization and sequential undo. Earlier r1/r3 failures exposed obsolete nested-root fixture expectations and offline Win32-versus-verbatim comparison; these were corrected and r4 is current evidence. Frontend build passed; existing84 frontend tests remain prior unaffected logic evidence. Real PlanReview rendered from a generated component fixture at1200/390: `output/playwright/managed-root-1200.png`, `managed-root-390.png` inspected; readonly has no approval button. This is component UI plus Core-library evidence, not installed/native end-to-end.

Source schema39 unchanged; debug executable38 and installed35 have not been rebuilt for these changes. One-active-root core contract is implemented; installed combined acceptance remains. Actual disk-full/mid-stream failure, long-path/scale, remaining M1–M4/M6 and every numbered gate stay open as recorded. Goal active; original games/NAS untouched.

## M5 Windows write-failure recovery evidence — 2026-09-07

Full Core **260/260 passed**, `test-output/mvp-goal/acquire-write-failure-core-tests.log`. Two new tests execute the real acquisition path with generated local files: (1) a Windows exclusive sharing lock on a five-byte partial file causes failed state with no published destination; after unlocking, retry preserves the prefix and completes with exact source bytes; (2) a directory occupying publication.json causes journal creation failure after staging, leaves the destination unpublished, and retries successfully after removal of that generated obstruction. Both compare source receipts before and after. This is actual OS open/journal failure evidence, not disk-full, mid-stream write failure, HTTP retry or installed-binary evidence. No runtime/schema/frontend changes; source39/debug38/installed35 remain distinct. Frontend84/build reused. All MVP gates remain; Goal active.

# Local file acquisition

The Windows Core copies selected source files to an existing local destination. It never renames or deletes the source during acquisition. A separate destination receives a new resource folder; an occupied output folder is rejected. If the canonical destination equals the source folder, the task uses existing files without a duplicate copy. This is the local-Core path. Remote Core downloads over the network remain unimplemented; to copy files from a NAS Core to the PC, use **Copy to this PC** (below).

## Preview and submit

An authenticated desktop obtains `GET /api/resources/{id}/acquire-preview`. The response includes `files` (`id`, absolute `path`, `relative`, `size`, `archive_entry`), total `bytes`, known `volume_groups`, `source_folder`, and `manifest_digest`. Relative paths are computed from the entire resource, including any known sibling volumes from older catalogs.

Submit `POST /api/acquire` with `resource_id`, `destination`, `file_ids`, `manifest_digest`, optional `extract`, and optional `password`. The HTTP endpoint requires the reviewed manifest even when all files are selected. Empty, duplicate or unrelated file IDs, an outdated manifest, and a partial known volume group are rejected before a job is created. Selecting a subset does not bypass missing/unverified resource-member checks.

The manifest digest covers resource identity and the ordered file IDs, paths, sizes and modification times. It detects catalog changes; it is not a full-content hash or proof that an executable is runnable. Selected files are checked against their current filesystem metadata before queueing and again during copying. A changed file requires a new scan and preview. Known multipart groups additionally undergo a full archive test before publication, including copy-only transfers.

## Existing local files and device defaults

**Preparation method → Use existing files** submits the reviewed selection with its source folder as destination. Core also recognizes this case when the same folder is entered manually. It rechecks selected paths, file sizes and modification times when queued, on execution/resume, and after any multipart verification. The job records `reuse_existing: true`, reports zero copied bytes and completes with `Using existing files at ...`. No staging tree, duplicate resource folder, extraction or game launch is performed. Missing/unverified files, changed sources, invalid selections and incomplete volume groups still fail; passwords for encrypted volume verification are provided again on retry.

Extraction requires a separate destination. In-place extraction is rejected before queueing so generated files cannot be mixed into the source. Old jobs without `reuse_existing` retain copy behavior. This is an additive job-spec field, not a database schema migration.

**Save as default**, **Use default** and **Clear default** manage the destination in frontend-local storage on the current device. Saving a default does not start a task. A one-off destination change does not overwrite the saved value. Storage failures are shown explicitly. The default path is not part of catalog backup or restored catalog state; Core validates the selected folder when submitting each task.

## Copy, extract and recover

The durable job stores its exact selected members and the original member count. A partial copy reports `Selected N of M source files` on completion. Member paths preserve the full resource layout: selecting only `extras/readme.txt` still produces `extras/readme.txt`.

Copying uses a per-job staging directory and resumes partial files only after comparing their saved prefix with the source. Complete staged files are also checked before reuse. Cancellation and pausing leave the source intact. The current archive extraction restarts on resume; passwords are provided again and are never stored in the job or command line.

New jobs extract each archive beside its copied file into `<full archive filename>-extracted`. For example, `base/game.zip` and `extras/game.zip` produce separate extraction folders. Source-file conflicts with these folders are rejected. Older queued jobs preserve their previous extraction checkpoint paths. This selection UI selects source files, not individual entries inside a compressed archive.

Publication uses a no-replace move and a persisted receipt containing all output file hashes. After interruption, an existing final directory is accepted only if it matches that receipt. Acquisition does not overwrite an existing destination or silently merge a later selection into it.

## Verification

- `cargo test -p galroon-core --lib acquire::`: selected copy/layout/source preservation, empty/repeated/foreign IDs, partial volumes, stale manifests, source changes, missing members and extraction collisions.
- `verify_acquire`: encrypted archive extraction, password handling and publication recovery.
- `verify_multipart`: complete groups, missing last volume, gaps and legacy split catalogs.
- `verify_reuse`: generated five-volume encrypted archive, password retry, missing-last-volume rejection, zero-copy completion and unchanged original hashes.
- `test-output/ui-reuse/report.json`: default save/reload/clear and one-off override, selected reuse, separate copy, exact output bytes and inspected desktop/mobile layouts.
- `verify_selection`: two same-named archives in different directories, omitted unselected files, source hashes and publication recovery.
- `test-output/ui-selection/report.json`: live browser selection, submitted manifest, six HTTP rejection cases, exact output content and inspected desktop/narrow layouts.

Examples require a fresh output directory and use generated files only. They do not mutate `../sandbox_data`.

## M5 archive manifest safety and generated ISO acceptance — 2026-09-07

Added archive_manifest parsing before extraction: required checked file sizes, checked total-byte arithmetic, duplicate/case/separator path detection, file/directory conflicts, reserved Windows names and traversal/stream/wildcard rejection. Actual 7-Zip ISO listings exposed an existing false rejection: empty Symbolic Link fields are not links, and folder Size may be empty. Fixed those while rejecting nonempty link metadata and Unix symlink mode/attributes (the actual ZIP listing reports Attributes=lrwx...). Extracted files must be regular files of their declared sizes before publication. Copy space checks account for the verified partial offset; extraction space uses checked declared totals. Space checks are advisory against concurrent disk use; ordinary write failures still leave staged data and no published result.

Full Core254/254 passed (`test-output/mvp-goal/archive-core-tests.log`). Actual bundled7-Zip + generated8-case corpus passed (`archive-corpus-20260907-r3/report.json`): case collisions, reserved names, traversal, file/directory conflicts and symlink rejected BEFORE creating an extraction attempt; corrupt compressed data fails without publication; Unicode ZIP and Joliet ISO preserve expected bytes/zero-size entries. A same-folder ISO companion cue file is scanned/copied unchanged. Nine source hashes unchanged. Separate existing selection and encrypted7z/publication-recovery regressions pass (`archive-selection-20260907-r1`, `archive-encrypted-20260907-r1`). Earlier corpus r1 failed on the real ISO parsing defect; r2 exposed symlink attributes reaching extraction (no publication); only r3 is final acceptance.

Corpus generator: test-output/mvp-goal/generate-archive-corpus.py, Python zipfile plus test-only pycdlib1.20.0 installed in archive-test-deps. ISO generation follows the project's [Joliet example](https://clalancette.github.io/pycdlib/example-creating-joliet-iso.html); this dependency is not bundled into Galroon. Source schema39, debug executable38 and installed35 unchanged. No frontend change; favorite frontend84/build evidence remains applicable. This is generated Core/library/helper execution, not installed UI or full-format certification. Actual disk-full/injected write failure, long-path/link/journal matrix, bounded/cancellable archive listing, broader ISO/companion variants, one managed-root and remaining M0–M6 gates stay open. Goal active; original games/NAS untouched.


## M5 bounded and cancellable archive listing — 2026-09-07

Replaced unbounded wait_with_output in acquire listing with archive_process: concurrent bounded stdout/stderr readers, a120-second helper deadline,32MiB stdout and256KiB stderr limits, and50ms cooperative polling while the helper runs. Timeout, output/read error and pause/cancel kill and reap the owned child, join readers and discard incomplete listing output. Passwords stay on stdin (one line, at most1024bytes); no helper output/password is logged. Job listing calls the durable acquire control checkpoint, so paused/cancelled states are retained instead of becoming failed. The public listing helper has the same bounds without a job-control callback.

Full Core258/258 passed (`test-output/mvp-goal/archive-bounded-core-tests.log`). Real generated child-process tests cover successful output/private stdin, stdout and stderr limits, timeout, prompt cancellation and actual durable acquire paused/cancelled transitions. The258 total includes one subprocess-fixture test entry. Actual bundled7-Zip reruns passed8-corpus/9-unchanged-source cases (`archive-bounded-corpus-20260907-r1/report.json`) and encrypted7z/password/publication recovery (`archive-bounded-encrypted-20260907-r1/report.json`). Source39; debug executable38/installed35 unchanged. Frontend84/build evidence remains unchanged because no frontend files changed.

This bounds the helper-listing phase and its captured output; it is not a claim that every filesystem read or extraction phase has a universal deadline. Actual disk-full/injected write failures, long-path/journal boundaries, managed-root contract, scale and installed combined acceptance remain open. Goal active; all archive data generated and original games/NAS untouched.


## Copy to this PC

The work page's Resources section has **Copy to this PC** in the Windows app. It works with a local Core and with a NAS Core.

- Every resource of the work is listed. Game files, patches, save data and unclassified resources are ticked; bonus material, soundtracks and dramas are not, so a quick copy brings only what is needed to play.
- The desktop app reads the files itself. With a NAS Core it uses the per-device folder mapping that **Open folder** already uses (for example `/volume1/Galgame` → `\\nas\Galgame`). If a root has no mapping yet, the mapping bar opens and the copy waits.
- Files go into `<destination>/<folder name>/<resource title>/…`. The work folder must not exist yet. Files are copied into a hidden `.galroon-transfer-*` staging folder, sizes are checked, and the folder is renamed into place only when everything succeeded. Cancel or any error removes the staging folder, so the destination never holds a half copy.
- Source sizes must match the last scan, incomplete multi-volume sets are refused, and free space is checked first.
- **Extract archives after copying** unpacks each archive with the bundled 7-Zip into `<archive>-extracted` next to it. The password is used for this run only.
- When done, **Open folder** shows the result in Explorer. The library copy is never changed.

The copy runs inside the desktop app (`crates/core/src/local_transfer.rs`, Tauri commands `local_transfer_start`, `local_transfer_status`, `local_transfer_cancel`). One copy runs at a time.

### What is on this PC

Every finished copy goes on a list that the desktop app keeps beside its own settings (`copies.json`, `crates/core/src/local_copies.rs`). It is about one computer, so it is neither part of the catalog nor of its backups. **This PC** in the sidebar shows it for the open collection, and a work's page says when a copy of that work is here. Copies made before this list existed are not on it.

- Sizes and dates are read from the folder each time, so a copy that was deleted or renamed by hand reads **Not there any more** and only its line can be taken away. When its drive is not connected, it says that instead.
- Files that are newer than the copy are counted and up to five are named: usually save data, which exists nowhere else.
- Removing a copy moves its folder to the Recycle Bin, after a sheet that names the folder and those files. Only a folder on the list can be removed, only by its id, and never one that is a link. Nothing in the collection changes. If Windows does not move it, for example because the game is running, the copy stays on the list.
