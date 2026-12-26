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

## Skipped by scans

Lists what the last complete scan of each source and the partial scans since left out: Galroon backups, system files, folders you excluded, links and special files. Reasons are kept as `skip_reason` entries of the job summary. Scans from before that show "not recorded".

## Preferred sources

For each of the eight metadata fields the collection can prefer VNDB, Bangumi, DLsite or Steam. The order is: text typed by a person, the choice made on the work, the preferred source, then the usual order. A source without a value gives way to the next one.

The preview is a dry run of the code that applies the choice. Applying changes only works that the preview counted. Works that are added or linked later follow within about 15 seconds: `metadata_defaults::settle` runs when the catalog changed, whether automatic matching is on or not. The choice is stored in the `metadata_defaults` setting, so it travels with backups.
