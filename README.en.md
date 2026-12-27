# Galroon

**Keeps the visual novels on your NAS in order, and finds them the moment you want to play.**

[繁體中文](README.md) · **English** · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

[Download for Windows](https://github.com/llpgf/galroon/releases/latest) · [Getting started](#getting-started) · [How to](#how-to) · [Let an AI install it](#let-an-ai-agent-install-it) · [Full user guide](docs/user/USER_GUIDE.md)

![Home: what arrived last, what is waiting for you, and your play board](docs/images/en/home.jpg)

Galroon works out which title each folder belongs to, keeps the game, bonuses, soundtrack, saves and patches together, and finds the one you want to play. It manages files; it does not launch games. Your collection stays on your own machines.

<sub>The titles, people and studios in the pictures are made up. Waiting is cut from the animations.</sub>

## Features

### Press `Ctrl K` and there it is

![Typing the romanized title and opening the work](docs/images/en/search.gif)

A part of it is enough: the title, the original, romanized or translated one, a studio, a tag, a character or a voice. A typo or two does no harm. Then open its folder, or copy it to your PC.

For what is not in your collection, press `Shift Enter` to search VNDB, Bangumi and Steam.

### It recognises your folders

![To match: a folder, the candidate and the reasons](docs/images/en/match.jpg)

Folders are scanned and matched to VNDB, with covers, descriptions, characters and staff from DLsite, Bangumi and Steam as well. When Galroon is not sure it does not guess. It shows the candidates and its reasons, and you choose.

### See every move first, and take it back later

![Matching a folder, filing it, and undoing that](docs/images/en/organize.gif)

Before anything is filed, each item shows where it will go. Contents are checked on the way, nothing is ever replaced, and a whole batch can go back where it was.

![To file: each title's files and where they go](docs/images/en/file.jpg)

### Wander through your collection

![From a filter to a work, and on to everything its voice actor did](docs/images/en/browse.gif)

| | |
| --- | --- |
| ![The collection with its filters](docs/images/en/library.jpg) | ![The page of a work](docs/images/en/work.jpg) |
| **Collection**: filter by status, tag, studio, year and language | **A work**: files, progress, description, characters, voices and related titles |
| ![The page of a voice actor](docs/images/en/voice.jpg) | ![The release calendar](docs/images/en/calendar.jpg) |
| **Voices**: every role together, whichever name was credited | **Release calendar**: what each month brought, and which you have |
| ![The rules of a smart list](docs/images/en/smart-list.jpg) | ![Favourites](docs/images/en/favourites.jpg) |
| **Lists**: in your own order, or kept up by rules | **Favourites**: the characters, people and studios you love, on one page |

### It remembers where you were

| | |
| --- | --- |
| ![Statistics](docs/images/en/stats.jpg) | ![Account sync](docs/images/en/sync.jpg) |
| **Statistics**: how much you finished, what you have, what you like | **Account sync**: status stays in step with VNDB and Bangumi, ratings with VNDB |

### One collection on all your devices

| | |
| --- | --- |
| ![Devices and access](docs/images/en/devices.jpg) | ![Backup and restore](docs/images/en/backup.jpg) |
| **Devices**: the Core that holds the collection runs on a Windows PC or a NAS. Pair other computers, browsers and AI assistants with a code | **Backups**: details, lists, ratings and artwork, on a schedule. You see what is inside before restoring |

There is also [translation of descriptions](#translating-descriptions) with your own AI service or Ollama, a [quarantine](#setting-duplicates-aside), unpacking of ZIP, 7z, RAR and ISO, and an [AI assistant](#an-ai-assistant-that-helps-matching) that can suggest matches.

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

### A wrong match, or two cards for one title

- Wrong match: change it from the file's menu on the work's page, or under **Organize → All files**.
- Two cards: open one and choose **Merge into another work** from its menu.
- Fields you changed are marked as yours and survive every refresh.

### Setting duplicates aside

Duplicates you set aside go to **Quarantine**. They are not deleted, and come back whenever you want.

### Translating descriptions

Under **Settings → Translation**, enter a service that speaks the OpenAI, Gemini or Claude format, or Ollama. Nothing is sent until you do, and the original text is always kept.

### On a NAS

Core runs in Docker on an x86-64 NAS or Linux server. The steps are in [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#2b-install-core-on-a-nas-or-linux-server), for you or for an AI agent. The [NAS guide](docs/development/NAS.md) (Traditional Chinese) has the details.

Then create a code under **Settings → Devices & access → Pair a device**, and use **Add a Core** in Galroon on another PC. In a browser, open `https://ADDRESS-OF-THE-NAS:14830`.

### An AI assistant that helps matching

Galroon comes with an MCP server, so Claude, Codex and others can look through your collection and suggest what an unrecognised folder is. The permission starts at **Suggest**: you confirm each one. Set it up as in [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#5-let-an-assistant-help-optional).

### Shortcuts

| Key | What it does |
| --- | --- |
| `Ctrl K` or `/` | Open the search |
| `↑` `↓` `Enter` | Choose and open |
| `Ctrl Enter` | Open the folder straight from the search |
| `Shift Enter` | Search VNDB, Bangumi and Steam for the same words |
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

**Does anything leave my computer?** The collection stays with you. To match a folder, Core searches VNDB, DLsite, Bangumi and Steam for the title in its name. Status and ratings are sent only after you connect an account, and descriptions only after you set up a translation service.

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
