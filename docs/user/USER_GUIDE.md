# Using Galroon

[繁體中文](USER_GUIDE.zh-TW.md) · [简体中文](USER_GUIDE.zh-CN.md) · [日本語](USER_GUIDE.ja.md)

Galroon looks after the visual novels on your NAS or disk. It works out which title each folder belongs to, keeps the game, bonuses, soundtrack, saves and patches together, and finds them the moment you want to play. It does not launch games.

## A month with Galroon

1. **Put them on the NAS.** Drop the new titles into a source folder the way you always have.
2. **Let Galroon find them.** With **Look for new files automatically** on it scans by itself; **Sources → Scan** does it now.
3. **To match.** Most folders are matched to a VNDB entry on their own. The rest wait under **Organize → To match**: pick a candidate or search yourself.
4. **To file.** Matched files are listed under **Organize → To file** with the folder each will move to. Untick what should stay, then press **File**.
5. **When you want to play.** Press `Ctrl K`, type the title, open its page, and choose **Open folder** or **Copy to this PC**. **This PC** in the sidebar lists what you copied and how much space it takes; open it from there, or move it to the Recycle Bin once you are done.

The home page shows which of these steps has something waiting.

## Getting started

On first launch, start a new collection or restore a backup. Then choose the folder with your games under **Sources → Add a source**. Galroon only reads it: nothing is moved, renamed or deleted without your say.

The first time you file something you choose the folder everything is filed into. It has to be on the same disk or share as the source, because filing moves files instead of copying them. There, every studio gets a folder, with one folder per work inside. You also choose the language of folders such as Game files and Extras, which can be changed later in Settings.

Every filed work also gets a text file with its details, its cover and a data file, and the library an `index.html` that shows all of it in a browser, without Galroon and without a network. They hold your status, rating and tags, and your notes only if you want that: **Settings → Library care**. Once you change one of these files, Galroon leaves it alone.

## Finding a title

- **Search:** `Ctrl K` on any page. Part of a title, the original, romanized or translated one, a studio or a tag all work, and so do voices, staff and characters, by any name they use. A typo or two still finds the closest. So does the name of a folder or an archive, or a product code such as RJ01234567; files that have no work yet are listed apart and open where you match them. To look beyond your collection, press `Shift Enter` to search VNDB, Bangumi and Steam for the same words. The page of a work links to its pages there.
- **Collection:** filter by status, tag, studio, release year, month added, language, the files it has and whether they are there, and switch between layouts. Under *Files it has*, one press means with and a second means without, such as works with a soundtrack but no patch. Sorted by *Recently added*, works stand under the month they were added. The tag button in the toolbar takes a tag in, or leaves it out with the minus; with several you choose whether works need any or all of them. *Save as smart list* keeps your tags, the play status, favourites and the year as rules, and names what it can't take.
- **Tags:** every tag of yours with its covers. Its page shows the works and people it is on, and is where you rename, merge, delete or restore it. *Add to list* puts today's works into a manual list, or makes a smart list that later works join by themselves.
- **Several works at once:** right-click a cover, hold a finger on it, or press `X` to choose it, then click the others. `Shift` takes everything in between. The bar at the top adds tags (`T`), sets their status or favourite (`S`), or puts them on a list (`L`); `Esc` leaves. `Ctrl Z` takes the change back while the confirmation shows. Your own tags also stand under the title on the page of a work.
- **Lists:** order a manual list yourself, or let a smart list follow its rules. Your lists stand in the sidebar, where **+** starts a new one. A list shows its works as rows or as covers; press a column heading to sort by it, once more to turn it around, and a third time to get your own order back. Sorting and searching only change what you see. Right-click works, or press them long on a touch screen, to choose several and copy, move or remove them together. The **⋯** menu of a list puts it in a folder, gives it another cover, or exports it as a CSV table.
- **Home:** what arrived last, your play board, and each month's releases.

## A work's page

Status, rating and files come first; below are the description, characters and voices, staff and related titles. Fields you changed are marked as yours and survive every refresh.

If a title has two cards, open one and choose **Merge into another work** from its menu. A card with no files behind it, for example after a wrong match, can go with **Remove from the collection** in the same menu; **Settings → Library care** shows all such cards and puts removed ones back.

## Moving files, and taking it back

Every move first shows where from and where to. Core checks that no file has changed before it moves, and a file that is already at the destination is never replaced.

- **A file is open in another program**, a disk is offline or the name is taken: that item stays where it is, with the reason. Sort it out and press **Try these again**.
- **A move was cut short**, for example because the NAS dropped off: **Finish them** appears above the list.
- **Undo last batch** moves the files you filed last back. Older moves can be undone one at a time from **Activity → History**.
- **Quarantine** holds duplicates you set aside, and gives them back at any time.

## Library care

Cleaning up here changes only Galroon's records. No file on the disk is moved or deleted, and works keep their notes, ratings, lists and tags.

- **Remove a source:** open the source's menu under **Sources** and choose **Remove source…**. It first lists what is forgotten and what stays.
- **Missing files:** select them under **Settings → Library care** and clear their records. Nothing can be cleared while the source is offline or its folder is empty.
- **A game never shows up:** **Skipped by scans** on the same page lists what was left out, and why.
- **Preferred sources:** pick a source for titles, covers, descriptions and so on, for example Bangumi for titles. You see which works change before anything does, and what you wrote yourself stays.
- **Automatic matching:** turn it off on the same page. New files then wait to be matched, and missing covers and descriptions stay empty.

The desktop app has a text size under **Settings → Appearance**. Every key is listed under **Settings → Keyboard shortcuts**.

## Display and statistics

In **Settings → Appearance** you can hide all artwork, hide source images by rating, or collapse selected traits and taste analysis. These choices stay on this device. Saved collection covers follow the first switch. The rating switch applies to pictures supplied by a source, including fallback covers. Showing the text again uses the same data.

In **Statistics**, choose VNDB or Bangumi. Expand **All comparisons** to find a work even when you gave it the same score as the site. The unplayed list also includes works without a score. Choose **Full distribution** to see counts for the selected works, including entries that occur once. You can count only works marked as favourites and include spoilers independently. Open an entry to check the works behind it. Source coverage appears next to the controls.

## Language

**Settings → Appearance → Interface language** has English, Traditional Chinese, Simplified Chinese and Japanese. Until you choose, Galroon follows the device.

## Translation

With a translation service of your own under **Settings → Translation**, Galroon translates the descriptions of works and the profiles of characters.

- **Translate into** is the language of new translations. Changing it translates nothing, and what is translated already stays.
- The page of a work or a character can use another language. Those with a ✓ are translated already and show as soon as you choose them.
- **Translate the collection** says the language and the model before you start it. Your own account at the service pays for it.

## Backups

Under **Settings → Backup & restore**, back up to a folder or turn on scheduled backups. A backup holds the catalog, your edits, lists, ratings and artwork, but no game files.

Restoring shows what is in the backup first and keeps a copy of the collection you have now. If your folders are somewhere else afterwards, point each source at its new place with **Change location** under **Sources**.

## On other devices

Galroon's Core can run on a Windows PC or on a NAS. Open the same collection from Galroon on another PC, or in a browser. Pairing codes are under **Settings → Devices & access**. The [NAS guide](../development/NAS.md) covers installing Core there. To use it away from home, see [Galroon outside the home](OUTSIDE.md).

Closing the window leaves Core and its tasks running. To stop it entirely use **Settings → Core → Stop Core**.

## When something is wrong

- **A source is offline:** check that the NAS is connected, then scan again. Works and their files stay on record meanwhile.
- **A folder has the wrong title:** change it from the file's menu on the work's page, or under **Organize → All files**.
- **Reporting a problem:** view and download the error log under **Settings → About**. It stays on your computer. Read it before you share it, since it can contain folder names.

See [Platform support and limits](SUPPORT.md) for systems and formats.
