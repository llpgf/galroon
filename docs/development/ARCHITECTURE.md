# Architecture

Galroon is one **Core** that owns the collection, and clients that show it.

| Part | Where | What it does |
| --- | --- | --- |
| Core | `crates/core/src/` | The SQLite catalog, metadata, matching, tasks, file plans, permissions, and the HTTP and event API |
| Desktop | `apps/desktop/src-tauri/` | Finds, starts or pairs with a Core, native dialogs, installer |
| Interface | `src/` | The React app, used by the desktop window and by browsers |
| Assistant server | `crates/mcp/` | Lets AI assistants read the collection and suggest changes, within the permission its owner gave |

Core runs on the same Windows computer as the desktop app, or in Docker on a NAS ([NAS guide](NAS.md)). It keeps running
when the window closes. Core checks every permission itself, whatever the client shows.

## The catalog

A **work** is a title. It has **editions**. A **resource** is one folder or archive on disk, made of **files**, and
belongs to a work with a type such as main game, soundtrack or save data. Several editions make one card, and a resource
can be shared by several works without a second copy.

The active catalog lives on a local disk, with one Core per catalog. Reads use their own connections, so a long write
never holds up a page. `crates/core/src/db.rs` holds the schema version; opening an older catalog backs it up first.

## Tasks

Scans, matching, copies and downloads are tasks stored in the catalog. They can be paused, and an interrupted one
resumes from what it recorded. A scan of unchanged folders costs one directory read each.

## Moving files

Nothing on disk changes without a **plan**: the exact files, their hashes, and where each goes. A person approves that
plan by its digest, and only then can it run. Each file is checked again right before it moves, a move never replaces
anything, and each finished plan can be reversed by another plan. A plan that moved nothing leaves its files free for a
new one; one that was cut short stays until it is finished.

## Messages

Every sentence Core says to a person has a stable code in `crates/core/src/say.rs`, which the interface translates.
The protocol is in the [API contract](API_CONTRACT.md).
