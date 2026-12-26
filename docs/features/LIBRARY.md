# Collection browsing

The collection shows one card per work. Shared editions or resources do not duplicate that card. Search matches title, original title, aliases, translated titles, studio and tags; see [Search](#search) for how forgiving it is and for finding people.

## Search

The palette (Ctrl/⌘ K, or `/`) finds works, people, characters and studios; `GET /api/search?q=` answers it. The collection's own search box shows the same works, with filters and sorting applied.

- **What is searched.** Works by title, original title, alias, studio and tag, by the Chinese title on Bangumi, and by VNDB's titles in other languages. Voices and staff by every name they ever used, so 「佐藤 詩乃」 also finds what is credited to 「七種 結花」. Characters and studios by name and alias. People, characters and studios come from the VNDB pages Galroon has already stored; a keystroke never asks a provider. Characters that a work's page hides as spoilers, and those hidden by hand, are left out.
- **How forgiving it is.** Upper and lower case, width, spaces and punctuation do not matter. Traditional, simplified and Japanese characters are the same (「樱之诗」 finds 「櫻の詩」-style titles). Kana finds romanized names and the other way round, in any common romanization (`Satou`, `Sato`, `Satoh`). Words may come in any order.
- **Guesses.** Typos, swapped letters and abbreviations (「白相簿2」) are tried as well, but only shown, and said to be guesses, when nothing fits.
- **Works through people.** When a query begins a name, the works of the best three matches are listed too, saying who does what there. A query that fits more than sixty names lists the names only.
- **Not covered.** Kanji names are not read aloud: 「さとうしの」 finds 佐藤 詩乃 through the romanized name VNDB has, so a name without one is found by its own characters only. Chinese names of characters are not stored.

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
