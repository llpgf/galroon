# Filing

**Organize → To file** moves matched files into one library folder. The folders are meant for people: someone who never opens Galroon, or who stops using it, finds every work by its folders alone.

```text
Library/
└─ あざらしそふと＋1/
   └─ [2023-10-27] アイコトバ-Silver Snow Sister-/
      ├─ Game files/
      │  └─ (18禁ゲーム) [231027] アイコトバ.rar
      └─ Extras/
         └─ Bonus/
```

Studio, date and original title, type, then the file or folder under the name it always had. `crates/core/src/filing.rs` decides all of it, for the list and for the plan of a single move alike.

## Rules

- **Nothing moves by itself.** Scans, matching, new metadata, another language and another studio name change no file. A person starts every move, sees where each part goes, and can put it back.
- **A work keeps its folder.** Once something of it is filed, everything else joins that folder, whatever its title, date or studio are called later. The language names only type folders that do not exist yet.
- **Studios.** A studio written on the work by hand comes first, then the first one VNDB lists, under the name it uses itself. Its folder name is kept from the first filing on. Under **Settings → Library care → Studio folders** it can be changed for works that are not filed yet; two studios with the same name share the folder.
- **Languages.** The words for types, unknown studios and unknown dates exist in English, Traditional Chinese, Simplified Chinese and Japanese. The list asks for the language before the first filing, beginning with that of the interface. It belongs to the collection.
- **Names that are taken.** Two works of one name in the same studio and on the same date: the second gets its VNDB id. Two files or folders of one name: the second gets `(2)`. Volumes of an archive are never renamed, because they find each other by name; they go into a folder `(2)` instead. Names that differ only in case count as the same, as on Windows and macOS.
- **Characters.** What Windows does not allow becomes its full-width twin (`:` → `：`). Names Galroon makes are at most 200 bytes long. The list warns when a whole path has more than 240 characters.

## Files without a work

The list has them in a part of its own, and nothing there is picked to begin with. Picked ones go to `_Unidentified/<own name>` (`_未辨識`, `_未识别`, `_未識別`), with `unmatched: true` in `POST /api/plans/organize`; without it Core asks for a match first. They still wait for a match. Once they have one they are in the list again, with their place under the work.

## What explains the library

Core writes three files into every work folder, and one page for all of it (`crates/core/src/info.rs`):

| File | For | Holds |
| --- | --- | --- |
| `About this work.txt` (`作品資訊.txt`, `作品信息.txt`, `作品情報.txt`) | people | names, studio, date, links, description, what each file is |
| `cover.jpg`, `.png` or `.webp` | people and file managers | the cover, once it is downloaded |
| `galroon.json` | programs | the same as data |
| `index.html`, in the library | people | every work with its cover, search, by studio, year or tag; no network, relative links |

- They are written after a move and brought up to date in the background, seconds after the catalog changed, and only where the content differs.
- **Personal data.** Status, rating and the person's own tags are written unless that is turned off; notes only when that is turned on (`personal` and `notes` in `organization.layout`).
- **Whose file it is.** Every text ends with a seal, `galroon:` and 32 hex digits: the start of the SHA-256 of the file with zeros in that place. The hash of the cover is in `galroon.json`. A file that does not fit was changed by a person and is never written or removed. The library alone tells this, so it holds after an older backup is restored and in a new collection.
- An undo that takes the last file of a work out of the library removes these files too, if nobody changed them.
- Scans leave out these names at exactly these places. `Work/Extras/cover.jpg` is a file like any other.
- Files that belong to several works are listed with all of them. A work whose files all lie with another one has no folder, but is on the page.

### `galroon.json`

UTF-8. `format` is `galroon-work`, `version` is `1`. Readers have to accept fields they do not know; a change that breaks them raises `version`. Paths use `/`.

| Field | |
| --- | --- |
| `id` | of the work in the collection that wrote it |
| `title`, `original_title`, `aliases`, `developer`, `released`, `description`, `tags` | as in the catalog; the description has the brackets of VNDB |
| `vndb_id`, `bangumi_id`, `dlsite_id`, `steam_id` | where known |
| `personal` | `status` (`none`, `backlog`, `playing`, `completed`, `on_hold`, `dropped`), `rating` (10 to 100), `tags`, `notes` |
| `editions` | `label`, `languages`, `edition_type`, `released`, `vndb_id` |
| `files` | `path` in the work folder, `role` (`main`, `patch`, `extra`, `soundtrack`, `drama`, `save`, `unknown`), `edition` (index into `editions`), `files` and `bytes`, `also` (other works they belong to) |
| `elsewhere` | the same for parts in another folder; `path` is in the library |
| `cover` | `file`, `sha256`, `source` |
| `seal` | see above |

## Libraries of earlier versions

A collection that was filed before keeps the old names (`Title [v123]/Patches/…`) until a language is chosen under **Settings → Library care**. Files that are filed already stay where they are.

## Scans of the library

The studio, work and type folders are not part of what a scan groups: files put into `Library/Studio/[date] Work/Extras/` by hand become one resource per item there, as they would at the top of a source. A folder counts as a studio when it holds a folder that begins with a date in brackets.

## Settings

`organization.layout` in the catalog: `{version, language, studios: {key: {name, custom}}, personal, notes}`, where the key is the VNDB id of the studio or `name:` and its name. It is part of every backup. `GET /api/filing` reads it with the folder of every studio, `POST /api/filing` changes the language or one studio.

`cargo run --release -p galroon-core --example filing_preview -- <copy of library.sqlite> zh-TW` prints where every matched resource of a collection would go, without touching a file. `library_preview` with an empty folder as the third argument writes the files that explain the library there.
