# Galroon

**把 NAS 上的 galgame 整理好，想玩時馬上找到。**<br>
Keeps the visual novels on your NAS in order, and finds them the moment you want to play.

[下載 Windows 版 · Download](https://github.com/llpgf/galroon/releases/latest) · [使用說明](docs/user/USER_GUIDE.zh-TW.md) · [User guide](docs/user/USER_GUIDE.md) · [GPL-3.0-only](LICENSE)

![首頁 · Home](docs/images/home.jpg)

| 收藏 · Collection | 作品 · A work |
| --- | --- |
| ![收藏](docs/images/library.jpg) | ![作品頁](docs/images/work.jpg) |
| **整理 · Filing** | **搜尋 · Search** |
| ![歸檔](docs/images/file.jpg) | ![搜尋](docs/images/search.jpg) |

<sub>圖中的作品都是虛構的。The titles in these pictures are made up.</sub>

## 繁體中文

Galroon 是資源管理與聚合工具，不是遊戲啟動器。每個月把新作丟進 NAS，它會：

- **認出作品。** 掃描資料夾，自動配對 VNDB，並從 DLsite、Bangumi 和 Steam 補上資料。認不出來的留給你選。
- **歸在一起。** 本體、特典、原聲帶、存檔和修正檔歸到同一部作品的資料夾。搬移前先給你看，隨時可以復原，不會覆寫任何檔案。
- **馬上找到。** `Ctrl K` 輸入部分標題、品牌或標籤，直接開啟資料夾或複製到電腦。
- **慢慢逛。** 依標籤、品牌、年份瀏覽，查看角色、聲優和相關作品，看每個月的發售日曆。
- **記得你的進度。** 遊玩狀態、評分、筆記和清單。狀態可以和 VNDB、Bangumi 雙向同步，評分可以和 VNDB 同步。

收藏的核心可以在 Windows 電腦上執行，也可以放在 [NAS](docs/development/NAS.md)，讓其他電腦和瀏覽器一起用。收藏資料都在你自己的機器上。

### 需求

Windows 11（x64）。Windows 10 還沒有測過，需要先安裝 WebView2。安裝檔沒有數位簽章，第一次執行時 Windows 會先詢問。詳見[支援範圍](docs/user/SUPPORT.md)。

## English

Galroon manages and gathers; it does not launch games. Drop the month's new titles on the NAS, and it will:

- **Recognise them.** It scans the folders, matches them to VNDB, and fills in details from DLsite, Bangumi and Steam. What it cannot tell is left for you to choose.
- **Keep things together.** The game, bonuses, soundtrack, saves and patches go into one folder per title. You see every move first, can take it back later, and nothing is ever replaced.
- **Find them at once.** Press `Ctrl K` and type part of a title, a studio or a tag, then open the folder or copy it to your PC.
- **Let you wander.** Browse by tag, studio and year, look up characters, voices and related titles, and see each month's releases.
- **Remember where you were.** Status, ratings, notes and lists. Status can stay in step with VNDB and Bangumi, and ratings with VNDB.

The Core that holds the collection runs on a Windows PC or on a [NAS](docs/development/NAS.md), shared with your other computers and browsers. Your collection stays on your own machines.

### Requirements

Windows 11 (x64). Windows 10 has not been tested and needs WebView2 first. The installer is not code-signed, so Windows asks before the first run. See [support and limits](docs/user/SUPPORT.md).

## 開發 · Development

Node.js 22, Rust (MSVC), Visual Studio C++ Build Tools and Python 3.11 or later.

```powershell
npm ci
npm run dev            # the interface, in one terminal
npm run desktop        # the app and its Core, in another
npm run desktop:build  # the installer, in target/release/bundle/nsis
```

[CONTRIBUTING](CONTRIBUTING.md) has the checks and how to work on macOS or Linux. [Architecture](docs/development/ARCHITECTURE.md), [interface design](docs/development/DESIGN.md) and the [API](docs/development/API_CONTRACT.md) are in the [documentation](docs/README.md).

## 授權 · Licence

[GPL-3.0-only](LICENSE). [COPYRIGHT](COPYRIGHT) has the project notice, and [third-party](third-party/README.md) the licences and sources of everything bundled.
