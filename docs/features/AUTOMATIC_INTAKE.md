# Automatic discovery to collection — 2026-09-06

Latest update: matching algorithm v2 is applied to the Windows release. An algorithm upgrade retries prior-version review cases once, while preserving existing bindings and paused/interrupted queues. Same-source/brand manual confirmation and ancillary filename handling are documented in MATCHING.md. The actual remaining nine resources all matched: 30 works, 32 resources, 32 bindings, zero unmatched. Current release evidence is `test-output/matching-v2/build-report.json`; the original intake verification below remains historical.

The user explicitly requested a continuous Roon-like workflow: watch sources, notify on arrivals, match automatically with visible progress, and show posters in Collection. This extends the scoped matching fix, not the unrelated MVP backlog. No Goal was created or resumed.

## User flow

1. Save a source once. Watching is enabled by default. The local/paired desktop enables automatic intake; Core then performs the initial read-only scan when idle.
2. Native file events are coalesced after a three-second quiet period. Core scans affected folders. Initial attachment, reconnect and missed-event gaps trigger a full reconciliation scan. Disabled watchers remain disabled; paused, interrupted or failed scans require attention in Activity instead of endless retries.
3. Newly created resource groups produce durable, grouped in-app Updates notifications. Counts are resources, not games or files. Events survive closing the frontend; unread state is local to each frontend and collection. These are in-app notifications, not Windows system toasts.
4. After completed scans, Core matches unmatched resources in a durable queue. Unique strong title/alias/release/explicit-ID evidence binds automatically, creating or reusing a VNDB work. Contradictory meaningful member titles, subtitles, sequel conflicts, ambiguous or incomplete results stay Unmatched.
5. Catalog polling updates work cards and Matched status as items finish. Collection defaults to Recently added; filters start collapsed. Progress expands while work runs and collapses when idle. Updates links lead to the collection or remaining resources.
6. Refresh matches retries all remaining Unmatched resources. It never overwrites existing bindings. Repeated requests while active reuse the sequence. Automatic scans avoid repeatedly retrying unchanged review cases. Pause/Resume/Stop retain per-resource progress; provider failures pause for retry. A Core restart retains progress as interrupted, ready for Resume.

## Integrity and implementation

- Schema 11 adds `match_items` and lookup indexes. Existing migration machinery makes a credential-sanitized SQLite backup before upgrading schema 10.
- Membership/revision/fingerprint are rechecked in the same transaction that creates/reuses the work, follows merge history, binds the resource, records resource history and marks the queue item complete. A concurrent manual edit wins.
- Original titles/notes/overrides on existing works remain intact. Matched resources receive an unclassified edition and a role from the resource-type rules below (unknown when unclear); work identification does not establish exact edition, completeness or file equivalence.
- `matching::search` remains a read-only candidate API. `automatch` performs catalog admission; `/api/matching/start` starts the first run or one for a newer algorithm, and never turns matching on again after someone turned it off ([library care](LIBRARY_CARE.md)). `/api/matching/refresh` retries, also while it is off. Browser read-only sessions can see progress/updates but cannot start or control matching.
- No automatic rename, move, extraction, hashing, quarantine or file-plan approval. Original game files remain in place. SQLite stays local to one Core.
- Source watcher and matcher run independently of the frontend. Core shutdown stops scheduling and retains existing busy-job protection.

## Verification

- Core 84 tests passed, including seven automatic matching tests and an automatic reconciliation/notification regression. Coverage includes ambiguity, conflicting names, partial provider responses, unique-work reuse, original fixture bytes, no plans, manual edits during search, changed membership/revisions, pause/cancel/error recovery, restart/idempotence and refresh deferral. Browser mutation denial covers the two new write routes.
- Frontend 23 tests and TypeScript/production build passed. Browser checks verified desktop and 390-pixel layouts, Updates controls, Refresh, no horizontal document overflow and loaded VNDB poster images.
- Generated fixture: saving a source containing `Clannad.rar` and an unidentified numeric ZIP produced one automatic scan, one match, one review, and the CLANNAD poster. Adding `Steins;Gate.rar` later triggered watcher discovery, a second scan and one new automatic match without pressing Scan/Match. Refresh retried only the remaining numeric resource. Two work cards, three resource-discovery events, zero file plans. Evidence: `test-output/automatch/flow-report.json` and screenshots.
- The generated filenames are test inputs; the files contain only short fixture text. Real game content was not read or changed by these tests. This small flow verification is not a large-library matching-accuracy benchmark.

Release-native verification and current catalog counts are recorded in PROGRESS.md and the build/user-after reports in `test-output/automatch`.

## Resource types

Since schema 56 a resource bound to a work has one of seven roles: `main` (game files), `patch`, `save` (save data), `soundtrack`, `drama` (drama CDs and voice bonuses), `extra` (other bonus material such as art books or wallpapers) and `unknown`.

Automatic matching picks the role with `crates/core/src/resource_kinds.rs`:

- Save data and patches are recognised by name (セーブ, 存档, パッチ, update, 补丁, クラック …), but only when the resource is at most 2 GiB, so a game folder named "… + update" or "パッチ適用済み" stays a game.
- A resource that holds only audio files (with covers, cue sheets and notes) is a soundtrack, or a drama when its name or files say ドラマ, drama, 音声特典 or ボイス特典.
- A bonus subfolder (特典, 設定資料, 壁紙 …) or a top-level folder of bonus-named files becomes a drama, a soundtrack or a general extra.
- Everything else stays `unknown`. Matching never guesses `main`.

**Organize → All files → Check types** reviews the existing collection with the same rules. It lists resources filed as `unknown` or general `extra` that can get a clearer type, all ticked. Nothing changes until **Apply**; each change is recorded in the resource history like a manual edit. Roles a person chose (`main`, `patch`, `soundtrack`, `drama`, `save`) are never suggested for change. A role can always be changed on the file's row in **To file**, or with **Linked works** in its menu.

The library filter that hides bonus-only works now treats soundtrack, drama and save resources as bonus material too.

## Filing a new batch

The **To file** stage of Organize lists every matched resource that is not in the managed folder yet, grouped by work, with the folder each one will move to. `GET /api/plans/organize/batch` returns that list (up to 500 at a time, with `more` when there are others) and the current managed root. Resources that are merged into another, have missing files, sit inside the managed root already or have an organize plan in progress are left out.

Each resource keeps going through the normal reviewed flow, one at a time: the app previews an organize plan, approves its exact digest and executes it, so file hashing, conflict checks and recovery are the same as for a single move. A failure leaves that resource where it was and the batch continues; Stop ends it after the resource in hand. Filing goes on when the page is left, and waits while other tasks are running.

Folders inside a work folder follow the resource type:

- Main game and unknown resources: `{release} [{edition}]/{resource}` when the resource belongs to an edition, otherwise `{release} [{id}]`.
- Patches, save data, soundtracks, drama CDs and extras: `Patches/`, `Save data/`, `Soundtrack/`, `Drama/` and `Extras/`, each holding `{title} [{id}]`.

Undo last batch walks the completed plans newest first and runs each one's reviewed undo plan. The list of the last batch's plans is kept in this browser.
