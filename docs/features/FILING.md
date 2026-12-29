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

## Libraries of earlier versions

A collection that was filed before keeps the old names (`Title [v123]/Patches/…`) until a language is chosen under **Settings → Library care**. Files that are filed already stay where they are.

## Scans of the library

The studio, work and type folders are not part of what a scan groups: files put into `Library/Studio/[date] Work/Extras/` by hand become one resource per item there, as they would at the top of a source. A folder counts as a studio when it holds a folder that begins with a date in brackets.

## Settings

`organization.layout` in the catalog: `{version, language, studios: {key: {name, custom}}}`, where the key is the VNDB id of the studio or `name:` and its name. It is part of every backup. `GET /api/filing` reads it with the folder of every studio, `POST /api/filing` changes the language or one studio.

`cargo run --release -p galroon-core --example filing_preview -- <copy of library.sqlite> zh-TW` prints where every matched resource of a collection would go, without touching a file.
