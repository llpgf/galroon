# Collection browsing

The collection shows one card per work. Shared editions or resources do not duplicate that card. Search matches title, original title, aliases, translated titles, studio and tags; see [Search](#search) for how forgiving it is and for finding people.

## Months, years and files

Sorted by when they were added, works stand under the month they joined the collection; sorted by release, under the year. The headings count the whole result, not the page, and can be turned off in the menu of the page. A single heading says nothing and is not shown. The month is the one where the reader is: the page sends its distance from UTC.

`works.added_at` (schema 61) is set when a work is made. For older works the upgrade takes the day a file was first given to it, and never a later one than that of a work that came after it. Without any such history it stays unknown.

**Files it has** narrows the collection to works with a soundtrack, bonus material, save data, a patch and so on. A second press asks for works without it, a third clears it. Several kinds are all needed. Only files that are indexed count, also when their source is offline.

Smart lists have no rules for these two; saving one names them as left out.

## Search

The palette (Ctrl/⌘ K, or `/`) finds works, people, characters and studios; `GET /api/search?q=` answers it. The collection's own search box shows the same works, with filters and sorting applied.

- **What is searched.** Works by title, original title, alias, studio and tag, by the Chinese title on Bangumi, and by VNDB's titles in other languages. Voices and staff by every name they ever used, so 「佐藤 詩乃」 also finds what is credited to 「七種 結花」. Characters and studios by name and alias. People, characters and studios come from the VNDB pages Galroon has already stored; a keystroke never asks a provider. Characters that a work's page hides as spoilers, and those hidden by hand, are left out.
- **What is on disk.** The names of folders and archives count too: a product code such as `RJ01234567`, the folder of a month's batch, a disc image. Those works come after the ones that are called that, with the name that led to them, and only for what was typed as it is spelled. The files inside an unpacked game are left out. The palette also lists matching folders and archives that have no work yet; opening one goes to Organize with it chosen. A browser that may only look around is not shown those.
- **How forgiving it is.** Upper and lower case, width, spaces and punctuation do not matter. Traditional, simplified and Japanese characters are the same (「樱之诗」 finds 「櫻の詩」-style titles). Kana finds romanized names and the other way round, in any common romanization (`Satou`, `Sato`, `Satoh`). Words may come in any order.
- **Guesses.** Typos, swapped letters and abbreviations (「白相簿2」) are tried as well, but only shown, and said to be guesses, when nothing fits.
- **Works through people.** When a query begins a name, the works of the best three matches are listed too, saying who does what there. A query that fits more than sixty names lists the names only.
- **Not covered.** Kanji names are not read aloud: 「さとうしの」 finds 佐藤 詩乃 through the romanized name VNDB has, so a name without one is found by its own characters only. Chinese names of characters are not stored.

**Recent searches.** Before anything is typed, the palette offers the last five searches above the works added lately. The words are kept once they have led somewhere: a result was opened, or the sites were asked. The x on a row forgets it, as does `Delete` (`Shift Backspace` on a Mac) for the row chosen, and the heading clears them all. The collection's own box has the same list, ten long. It stays on this device, for each collection by itself, and goes when a browser signs out.

**Looking online.** The last row of the palette asks VNDB, Bangumi and Steam for the same words: `Shift Enter`, a click, or plain `Enter` when nothing here fits. Typing never does. Core sends only the words and adds nothing to the collection or to anyone's list. Each site is asked by itself: whoever answers first is shown first, below what is here, and later answers go to the end of their kind, while the row chosen stays chosen. What several have is one row with a link to its page on each, the row that asked says how many each has found, and works the collection has are marked and open there. Answers are kept in memory for 24 hours; whether a work is in the collection is looked up each time. When a site or a part of it fails the rest is shown with the reason, and retrying asks only for what is missing ([plan](../plans/2026-12-26-online-search.md)).

- **VNDB** finds works, people, characters and studios with four requests that go ahead of background downloads. Characters whose every appearance is a spoiler are left out. It is stricter than the search of the collection: it forgives no typos, and does not take a simplified Chinese name for the Japanese one of a person.
- **Bangumi** knows the Chinese names. It is asked with the connected account; without one it leaves out adult games, and the palette says so. Results that share no part of a name with the words are dropped. A game opens its page here when its entry names the one on VNDB, or when exactly one work there has the same title and release day; people and characters when they were paired for the favourites or a portrait. Everything else opens on bgm.tv in the browser.
- **Steam** is asked for Chinese and Japanese titles. VNDB's releases say which works the results belong to. Other games are listed only when their name fits well, and open in the store.

**Pages elsewhere.** The page of a work links to VNDB, Bangumi and Steam where it has a page. Steam pages come from VNDB: a work has one when an official release that is neither a trial nor a patch names it, the whole work before a part of it, and the earliest first. Core reads them in the background for a hundred works at a time and again after 30 days (`vndb.steam.<id>` in `settings`). An app chosen for the metadata of a work goes first. The Bangumi link needs a linked entry, or a Chinese title that was read from one.

VNDB's titles are read a hundred works at a time in the background and again after 90 days (`vndb.titles.<id>` in `settings`). Names are kept in memory only: about a second of reading after Core starts for a thousand works, then only what changed.

Studio/brand, release year, edition language, tag and resource availability filters combine with search and reading state. Empty metadata is explicitly selectable as **Not specified**. Studio labels are currently treated as whole values: a provider's comma-separated developer label is not split into separate company identities.

Resource availability is based on indexed file states and the source status at the latest refresh. A work may match several states when it has multiple resources. A resource is available only when its source is online, it has indexed files and none are missing or unverified. An offline source never makes a resource available. This is a catalog check, not a fresh integrity or full-hash guarantee.

**Title display** switches between the corrected display title and original title, with a fallback when one is empty. The preference is stored on the frontend device and does not alter metadata. Sorting supports recently added, title, release date (newest or oldest first), status recently changed and personal rating (unrated works last). Status tabs include Dropped. Cards are rendered in pages of 60 or as an infinite list; entering a work and returning preserves filters and the current page, and so does opening another page from the sidebar and coming back, scroll position included.

The address bar follows the page and the open work (`#/library`, `#/library/work/<id>`), so Back and Forward, including a mouse's back button in the desktop app, move between the collection and works, and a reload or a saved link opens the same work. Changing search, filters, title display or sort starts at page one.

The Core currently returns complete work/resource/edition lists; pagination limits rendered cards, not API transfer size. People/related-work navigation, server pagination and very large work-count acceptance remain unfinished.

## Verification

- `npm test`: six collection-model tests plus three API session tests.
- `test-output/ui-library/report.json`: live browser assertions for pagination, exact combined results, all availability states, unknown metadata, alias/fullwidth search, original title persistence and Back behavior. Desktop and 390px screenshots were inspected.
- `test-output/ui-library/scale-report.json`: 6,600 generated tiny files, 120 resources and 121 works. Three metadata-only scans took 14,285 / 17,097 / 13,760 ms. Twenty warm API samples per route had p95 below 41 ms. This does not measure cold caches, peak memory, real-game throughput or identification accuracy.

All fixture file changes occurred inside `test-output/ui-library`. The supplied game originals were not modified.
