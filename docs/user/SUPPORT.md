# Platform support and limits

What Galroon has been tried on, and where it stops.

## Systems

| | |
| --- | --- |
| Desktop app | Windows 11, x64. Test versions are also installed and used on Windows Server 2025. Windows 10 and ARM have not been tried |
| WebView2 | Needed by the window. Windows 11 includes it; for older systems Microsoft offers it as a [separate download](https://developer.microsoft.com/microsoft-edge/webview2/) |
| Core on a NAS | Synology with an x86-64 processor and Container Manager. See the [NAS guide](../development/NAS.md) |
| Browser | Chrome or Edge, on the same computer or the home network. Firefox and Safari are not checked |
| Outside the home | A browser, through Tailscale or a tunnel, to a Core on a NAS. The desktop app and AI assistants connect at home only. See [Outside the home](OUTSIDE.md) |
| Installer | Not code-signed, so Windows asks before the first run. Updates from inside the app are checked against Galroon's own signature |

Keep the collection itself on a local disk of the computer that runs Core. A shared folder is fine for games, not for the
collection, and two Cores must never open the same one.

## Files

| | |
| --- | --- |
| Folders and ordinary files | Read where they are. Moved only after you approve where they go |
| ZIP, 7z, RAR, ISO | Listed and unpacked with the bundled 7-Zip, with a password when needed. Disc images other than ISO are recognised but not unpacked |
| Split archives | Kept together as one item. A missing part is reported before anything is unpacked |
| Long and Japanese names | Paths longer than 260 characters work. Links and junctions are not followed |

Filing moves files, so the folder you file into has to be on the same disk or share as the source. Copying to another
place checks that there is room and continues where it stopped.

## Size

Tested with 100,000 made-up works and with a source of 24,000 files, which takes about 4 seconds to scan the first time
on a local disk and about 1 second again. A NAS over the network is slower.

## What is in a backup

The catalog, your edits, tags, lists, ratings, notes, history and artwork. Not the games, saves, account tokens or
copies under way. Restoring a backup never moves files on disk.

## Online

Matching, details and artwork come from VNDB, DLsite, Bangumi and Steam, and need the internet. To find a work, Core
searches those sites for the title it reads from the folder's name. Everything already downloaded stays available
without a connection. Descriptions are translated only if you set up a translation service yourself.
Once a day Core asks GitHub whether there is a newer version, which you can turn off. Your status and
ratings leave your computer only if you connect an account.
