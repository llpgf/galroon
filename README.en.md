# Galroon

**Keeps the visual novels on your NAS in order, and finds them the moment you want to play.**

[繁體中文](README.md) · **English** · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

[Download for Windows](https://github.com/llpgf/galroon/releases/latest) · [Getting started](#getting-started) · [How to](#how-to) · [Let an AI install it](#let-an-ai-agent-install-it) · [Full user guide](docs/user/USER_GUIDE.md)

![Home: what arrived last, what is waiting for you, and your play board](docs/images/en/home.jpg)

Galroon works out which title each folder belongs to, keeps the game, bonuses, soundtrack, saves and patches together, and finds the one you want to play. It manages files; it does not launch games. Your collection stays on your own machines.

<sub>The interface supports English, Traditional Chinese, Simplified Chinese and Japanese. The [demo collection](tests/ui/demo/known.ts) uses summaries written for the guide and fictional ratings and progress. Data comes from [VNDB](https://vndb.org/), [Bangumi](https://bgm.tv/) and [Steam](https://store.steampowered.com/). Covers, character art and photographs belong to their respective owners, who are unaffiliated with Galroon. The animations skip waiting time.</sub>

## Features

### Press `Ctrl K` and there it is

![Typing part of the English title, finding the Japanese work and opening the work](docs/images/en/search.gif)

A part of it is enough: the title, the original, romanized or translated one, a studio, a tag, a character or a voice. A typo or two does no harm. Then open its folder, or copy it to your PC.

Press `Shift Enter` to search VNDB, Bangumi and the US and Japanese Steam stores. Signed-out Bangumi searches show public results only.

![Searching online: results from VNDB, Bangumi and Steam](docs/images/en/online.jpg)

### It recognises your folders

![To match: a folder, the candidate and the reasons](docs/images/en/match.jpg)

Folders are scanned and matched to VNDB, with covers, descriptions, characters and staff from DLsite, Bangumi and Steam as well. When Galroon is not sure it does not guess. It shows the candidates and its reasons, and you choose.

### See every move first, and take it back later

![Matching a folder, filing it, and undoing that](docs/images/en/organize.gif)

Before anything is filed, each item shows where it will go. Every file is checked on the way, nothing is ever replaced, and a whole batch can go back where it was.

![To file: each title's files and where they go](docs/images/en/file.jpg)

### Wander through your collection

![From a filter to a work, and on to everything its voice actor did](docs/images/en/browse.gif)

| | |
| --- | --- |
| ![The collection with its filters](docs/images/en/library.jpg) | ![The page of a work](docs/images/en/work.jpg) |
| **Collection**: filter by status, tag, studio, year and language | **A work**: files, progress, description, characters, voices and related titles |
| ![The page of a voice actor](docs/images/en/voice.jpg) | ![The release calendar](docs/images/en/calendar.jpg) |
| **Voices**: every role together, whichever name was credited | **Release calendar** shows full, official Japanese-language Windows releases on VNDB each month and marks the works you own |

### Keep order with tags and lists

![Choosing a few works, tagging them at once and opening the page of the tag](docs/images/en/tags.gif)

Right-click a cover, hold a finger on it or press `X` to choose several works, then tag them or put them on a list in one go. `Ctrl Z` takes the tags back.

| | |
| --- | --- |
| ![A list](docs/images/en/list.jpg) | ![The page of a tag](docs/images/en/tag.jpg) |
| **Lists**: always in the sidebar, as rows or covers. Put them in folders, give them a cover, export them as CSV | **Tags**: each has a page of its own, for works, characters and studios alike |
| ![The rules of a smart list](docs/images/en/smart-list.jpg) | ![Favourites](docs/images/en/favourites.jpg) |
| **Smart lists**: set the rules, and works join by themselves | **Favourites**: the games, characters, people and studios you love, on one page |

### It remembers where you were

| | |
| --- | --- |
| ![Statistics](docs/images/en/stats.jpg) | ![Account sync](docs/images/en/sync.jpg) |
| **Statistics** compares every work you and VNDB or Bangumi have rated. Explore patterns or open the full distribution to check counts and titles | **Account sync**: status stays in step with VNDB and Bangumi, ratings with VNDB |

Under **Settings → Appearance**, you can hide all artwork, hide source images by rating or collapse selected traits and taste analysis. Each choice affects this device only.

### Still tidy when it grows

| | |
| --- | --- |
| ![Library care](docs/images/en/care.jpg) | ![Preferred sources](docs/images/en/sources.jpg) |
| **Library care**: clear the records of missing files and see what scans skipped. Only records change, never files | **Preferred sources**: choose a site for titles, covers and descriptions, and see what changes before it does |

### One collection on all your devices

| | |
| --- | --- |
| ![Devices and access](docs/images/en/devices.jpg) | ![Backup and restore](docs/images/en/backup.jpg) |
| **Devices**: the Core that holds the collection runs on a Windows PC or a NAS. Pair other computers and browsers with a code | **Backups**: details, lists, ratings and artwork, on a schedule. You see what is inside before restoring |

Away from home, open the collection on your NAS in the browser of a phone or computer. This is off until you turn it on: see [Away from home](#away-from-home).

There is also [translation of descriptions](#translating-descriptions) with your own AI service or Ollama, a [quarantine](#setting-duplicates-aside), unpacking of ZIP, 7z, RAR and ISO, and an [AI assistant](#an-ai-assistant-that-helps-matching) that can suggest matches. Search remembers your last five searches, the text size of the desktop app can be changed, and a browser can sign out the others.

## Getting started

### 1. Install

You need **Windows 11 (x64)**. Windows 10 has not been tested and needs [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) first.

1. Download `Galroon_…_x64-setup.exe` from [Releases](https://github.com/llpgf/galroon/releases/latest).
2. Run it. The installer is not code-signed, so Windows asks first. `SHA256SUMS.txt` on the same page lets you check the download.

To keep the Core running on a NAS instead, see [On a NAS](#on-a-nas).

### 2. The first start

![First start: a new collection, the first folder, and the works appear](docs/images/en/start.gif)

1. Choose **Start a new collection**, or **Restore from backup** if you have one.
2. Set an **owner password** to open the collection from browsers later. If you only use this PC, choose **Skip for now**.
3. Choose the folder with your games and press **Add and scan**.

Galroon only reads that folder. Nothing is moved, renamed or deleted without your say.

### 3. After that

- [ ] Look at **Organize → To match** for folders it did not recognise.
- [ ] Turn on **Look for new files automatically** under **Sources**, and new ones appear by themselves.
- [ ] Turn on **Automatic backups** under **Settings → Backup & restore**.
- [ ] To sync your progress, connect VNDB or Bangumi under **Settings → Account sync**.

## How to

### When this month's titles arrive

1. Put them in a source folder the way you always have.
2. **Organize → To match**: pick a folder on the left and look at the candidate on the right. Press **This is it**, search yourself, or choose **Later**.
3. **Organize → To file**: check where things go, untick what should stay, and press **File**.
4. Changed your mind? **Undo last batch**. Older moves are under **Activity → History**.

The first time, you choose the folder everything is filed into. It has to be on the same disk or share as the source, because filing moves files instead of copying them.

### When you want to play

Press `Ctrl K`, type the title, open it and choose **Open folder**. For a game on the NAS, **Copy to this PC** brings it over and unpacks archives.

### Many works at once

1. In the **Collection**, right-click a cover, hold a finger on it or press `X`, then click the others. `Shift` takes everything in between.
2. Press `T` to tag them, `L` to put them on a list, and `Esc` to leave.
3. For a list that keeps itself up to date, filter first and choose **Save as smart list**.

### A wrong match, or two cards for one title

- Wrong match: change it from the file's menu on the work's page, or under **Organize → All files**.
- Two cards: open one and choose **Merge into another work** from its menu.
- Fields you changed are marked as yours and survive every refresh.

### Cleaning up sources and records

- A source added by mistake: open its menu under **Sources** and choose **Remove source…**. It first lists what is forgotten and what stays.
- Files that are gone, or a game that never shows up: **Settings → Library care**.
- No automatic matching, or titles from Bangumi first: on the same page.

This changes only Galroon's records. No file on the disk is moved or deleted.

### Setting duplicates aside

Duplicates you set aside go to **Quarantine**. They are not deleted, and come back whenever you want.

### Translating descriptions

Under **Settings → Translation**, enter a service that speaks the OpenAI, Gemini or Claude format, or Ollama. It translates into English, Traditional or Simplified Chinese, or Japanese, and each work can use another one. Nothing is sent until you do, and the original text is always kept.

### On a NAS

Core runs in Docker on an x86-64 NAS or Linux server. The steps are in [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#2b-install-core-on-a-nas-or-linux-server), for you or for an AI agent. The [NAS guide](docs/development/NAS.md) (Traditional Chinese) has the details.

Then create a code under **Settings → Devices & access → Pair a device**, and use **Add a Core** in Galroon on another PC. In a browser, open `https://ADDRESS-OF-THE-NAS:14830`.

### Away from home

With the Core on a NAS, you can open an entrance for browsers outside, for your own devices only or at a public address. Signing in takes the owner password and 6 digits from an authenticator app. Outside you can look through, search and edit; moving files, backups and account settings stay at home. Follow [these steps](docs/user/OUTSIDE.md), and never open the port to the internet directly.

### An AI assistant that helps matching

Galroon comes with an MCP server, so Claude, Codex and others can look through your collection and suggest what an unrecognised folder is. Pair it under **Settings → AI assistants (MCP)** and tick what it may do. It starts at **Suggest**: you confirm each one. Set it up as in [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#5-let-an-assistant-help-optional).

### Shortcuts

| Key | What it does |
| --- | --- |
| `Ctrl K` or `/` | Open the search |
| `↑` `↓` `Enter` | Choose and open |
| `Ctrl Enter` | Open the folder straight from the search |
| `Shift Enter` | Search VNDB, Bangumi and Steam for the same words |
| Collection: `X`, `Shift X` | Choose a work, or everything in between |
| Collection: `T`, `L` | Tag the chosen works, or put them on a list |
| `Ctrl Z` | Take back the tags just added |
| To match: `↑` `↓` | Previous or next folder |
| To match: `Enter`, `L`, `/` | This is it, later, search yourself |

## Let an AI agent install it

Paste this to Claude Code, Codex or another agent that can run commands:

```text
Read https://raw.githubusercontent.com/llpgf/galroon/master/docs/user/AGENT_INSTALL.md
and install Galroon for me. Ask me what you need to know first.
```

[AGENT_INSTALL](docs/user/AGENT_INSTALL.md) covers installing on Windows and on a NAS, checking the result, connecting and reporting back. It also tells the agent to leave your passwords and your game files alone.

## Questions

**Will it touch my games?** Scanning only reads. You see every move before it happens, and a file already at the destination is never replaced.

**Does anything leave my computer?** The collection stays with you. To match a folder, Core searches VNDB, DLsite, Bangumi and Steam for the title in its name. For the statistics it also asks VNDB for scores, play time and tags now and then. Status and ratings are sent only after you connect an account, descriptions only after you set up a translation service, and the words you type only when you press `Shift Enter`.

**What if the NAS is offline?** Works and their files stay on record. Scan again once it is back.

**Is there a Mac version?** No. Put the Core on a NAS and use Chrome or Edge.

**Is it still running after I close the window?** Yes, Core finishes its tasks. **Settings → Core → Stop Core** stops it entirely.

There is more in the [user guide](docs/user/USER_GUIDE.md) and [support and limits](docs/user/SUPPORT.md). Report problems under [Issues](https://github.com/llpgf/galroon/issues). The error log is under **Settings → About**. Read it before you share it, since it can contain folder names.

## Development

Node.js 22, Rust (MSVC), Visual Studio C++ Build Tools and Python 3.11 or later.

```powershell
npm ci
npm run dev            # the interface, in one terminal
npm run desktop        # the app and its Core, in another
npm run desktop:build  # the installer, in target/release/bundle/nsis
```

[CONTRIBUTING](CONTRIBUTING.md) has the checks and how to work on macOS or Linux. [Architecture](docs/development/ARCHITECTURE.md), [interface design](docs/development/DESIGN.md) and the [API](docs/development/API_CONTRACT.md) are in the [documentation](docs/README.md).

## Licence

[GPL-3.0-only](LICENSE). [COPYRIGHT](COPYRIGHT) has the project notice, and [third-party](third-party/README.md) the licences and sources of everything bundled.
