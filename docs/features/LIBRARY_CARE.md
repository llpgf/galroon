# Library care

**Settings → Library care** keeps the catalog's records of files in order. Nothing on that page, and nothing below, moves, renames or deletes a file on disk. Works always stay, with their notes, ratings, status, lists and tags.

## Automatic matching switch

`POST /api/matching` `{enabled}` belongs to the collection, so every device sees the same choice. Turning it off cancels an automatic run on its way. New files are still found and wait in Organize. The background fill of missing covers and descriptions shares the switch. A match that a person asks for still runs.

## Removing a source

The menu of a source card opens a preview, and only exactly that preview can be confirmed: a changed catalog refuses the digest.

| Goes | Stays |
|---|---|
| File records, file groups, their matches, hashes and scan issues | Works and everything written about them |
| File plans that were not run (superseded) and unfinished scans of the source | Completed plans in the history, without undo |
| The source's watch settings | Groups that also hold files in another source; they move to that source |

It is refused while a scan, copy or file plan is active, while a plan is only partly executed, while a file of the source is in quarantine, and for the managed and quarantine folders. Automatic matching steps aside and carries on afterwards.

`library_care::Gone::forget` is the only place that deletes files and file groups. A test lists every foreign key to them and fails when a new table is not handled.

## Missing files

A file is missing when the last scan could not find it. Clearing looks at the disk once more and forgets a file only when the disk says it does not exist. Nothing can be cleared while the source is unreadable or empty, or when every file of the source is missing: a share that is not mounted looks just like that.

## Works without files

A wrong match that was undone, or files that are gone from the disk, leave a card with nothing behind it. **Library care → Works without files** shows them in the collection, where several can be chosen and removed at once (`Delete`). The menu of a work's page has the same step.

- Only a work without files can be removed, counting the works merged into it. With files it would come straight back from the next match, so its sheet says what to do first.
- Its rows leave their tables in one transaction and are kept as they were in `removed_works` (schema 62, `crates/core/src/removed_works.rs`): the card and those merged into it, editions nobody else has, preferences, tags, places on lists and links to accounts. A test walks the schema and fails when a new table belongs to works and is not kept.
- On lists, a work that VNDB knows stays as one that is not in the collection. Any other leaves its lists and gets its place back.
- Bangumi and VNDB accounts do not offer it again as a new work, and nothing changes there.
- **Removed works** lists them. Restoring puts everything back, except what was changed since: a tag that was deleted, a list it was taken off. When the same work was added again, it stays where it is. **Delete for good** is the only step that can't be undone.

An assistant paired through MCP can't remove works unless it has full access.

## Skipped by scans

Lists what the last complete scan of each source and the partial scans since left out: Galroon backups, system files, folders you excluded, links and special files. Reasons are kept as `skip_reason` entries of the job summary. Scans from before that show "not recorded".

## Preferred sources

For each of the eight metadata fields the collection can prefer VNDB, Bangumi, DLsite or Steam. The order is: text typed by a person, the choice made on the work, the preferred source, then the usual order. A source without a value gives way to the next one.

The preview is a dry run of the code that applies the choice. Applying changes only works that the preview counted. Works that are added or linked later follow within about 15 seconds: `metadata_defaults::settle` runs when the catalog changed, whether automatic matching is on or not. The choice is stored in the `metadata_defaults` setting, so it travels with backups.
