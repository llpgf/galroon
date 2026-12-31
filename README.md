# Galroon

**把 NAS 上的 galgame 整理好，想玩時馬上找到。**

**繁體中文** · [English](README.en.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

[下載 Windows 版](https://github.com/llpgf/galroon/releases/latest) · [開始使用](#開始使用) · [操作指南](#操作指南) · [交給 AI 安裝](#交給-ai-agent-安裝) · [完整使用說明](docs/user/USER_GUIDE.zh-TW.md)

![首頁：最近加入的作品、等你處理的事和遊玩看板](docs/images/zh-TW/home.jpg)

Galroon 認出每個資料夾是哪部作品，把本體、特典、原聲帶、存檔和修正檔歸在一起，再幫你馬上找到想玩的那一部。它管理檔案，不是遊戲啟動器。收藏資料都留在你自己的機器上。

<sub>介面有繁體中文、簡體中文、英文和日文。圖中是[示範收藏](tests/ui/demo/known.ts)，簡介為示範撰寫，評分和進度是虛構的。資料來自 [VNDB](https://vndb.org/)、[Bangumi](https://bgm.tv/) 和 [Steam](https://store.steampowered.com/)。封面、角色圖及照片的權利屬於各權利人，和 Galroon 沒有關係。動畫剪掉了等待的時間。</sub>

## 功能

### 按 `Ctrl K`，馬上找到

![輸入中文譯名，找到日文標題的作品並打開](docs/images/zh-TW/search.gif)

記得一部分就夠了。標題、原文、羅馬字、中文譯名、品牌、標籤、角色和聲優都能找，繁簡日漢字互通，打錯一兩個字也沒關係。找到後直接開啟資料夾，或複製到這台電腦。

收藏裡沒有的，按 `Shift Enter` 到 VNDB、Bangumi 和 Steam 的美國及日本商店找。未登入 Bangumi 時只能看到公開搜尋結果。

![上網搜尋：VNDB、Bangumi 和 Steam 的結果](docs/images/zh-TW/online.jpg)

### 自動認出作品

![待配對：資料夾、候選作品和理由](docs/images/zh-TW/match.jpg)

掃描資料夾後自動配對 VNDB，並從 DLsite、Bangumi 和 Steam 補上封面、介紹、角色和製作人員。沒有把握的不會亂猜，會列出候選和理由，等你決定。

### 先看再搬，隨時復原

![配對一個資料夾，歸檔，再復原](docs/images/zh-TW/organize.gif)

歸檔前，每一項都寫著會搬到哪裡。搬移時核對每個檔案，不覆寫任何檔案，也可以整批搬回原處。

![待歸檔：每部作品的檔案和目的地](docs/images/zh-TW/file.jpg)

### 慢慢逛自己的收藏

![從篩選到作品頁，再到聲優的其他作品](docs/images/zh-TW/browse.gif)

| | |
| --- | --- |
| ![收藏頁與篩選](docs/images/zh-TW/library.jpg) | ![作品頁](docs/images/zh-TW/work.jpg) |
| **收藏**：依狀態、標籤、品牌、年份和語言篩選 | **作品**：檔案、進度、介紹、角色、聲優和相關作品 |
| ![聲優頁](docs/images/zh-TW/voice.jpg) | ![發售日曆](docs/images/zh-TW/calendar.jpg) |
| **聲優**：不管用哪個名義，配過的角色都在一起 | **發售日曆** 標出 VNDB 當月的日文 Windows 正式完整版和你已有的作品 |

### 用標籤和清單整理

![選取幾部作品，一次貼上標籤，再打開標籤的頁面](docs/images/zh-TW/tags.gif)

在封面按右鍵、長按或按 `X`，就能選取好幾部作品，一次貼標籤或加入清單。貼錯了，按 `Ctrl Z` 復原。

| | |
| --- | --- |
| ![清單頁](docs/images/zh-TW/list.jpg) | ![標籤頁](docs/images/zh-TW/tag.jpg) |
| **清單**：都在側邊欄，用列表或封面顯示，可以放進資料夾、換封面、匯出 CSV | **標籤**：每個標籤有自己的頁面，作品、角色和品牌都能貼 |
| ![智慧清單的規則](docs/images/zh-TW/smart-list.jpg) | ![最愛](docs/images/zh-TW/favourites.jpg) |
| **智慧清單**：訂好規則，符合的作品自動加入 | **最愛**：喜歡的遊戲、角色、人物和品牌，都在同一頁 |

### 記得你的進度

| | |
| --- | --- |
| ![統計](docs/images/zh-TW/stats.jpg) | ![帳號同步](docs/images/zh-TW/sync.jpg) |
| **統計** 比較每一部和 VNDB 或 Bangumi 共同評分的作品。看偏好趨勢，也可以展開全部分布，核對次數和作品 | **帳號同步**：狀態可以和 VNDB、Bangumi 雙向同步，評分可以和 VNDB 同步 |

在 **設定 → 外觀** 可以分別隱藏所有圖片、按來源分級收起圖片，或收起指定特徵和喜愛分析。這些選擇只影響這台裝置的顯示。

### 收藏庫越來越大，也不會亂

| | |
| --- | --- |
| ![收藏庫維護](docs/images/zh-TW/care.jpg) | ![資料來源偏好](docs/images/zh-TW/sources.jpg) |
| **收藏庫維護**：清理遺失檔案的紀錄，看掃描略過了什麼。只動紀錄，不刪檔案 | **資料來源偏好**：標題、封面和簡介各選一個優先的網站，套用前先看會改變什麼 |

### 一份收藏，每台裝置都能用

| | |
| --- | --- |
| ![裝置與存取](docs/images/zh-TW/devices.jpg) | ![備份與還原](docs/images/zh-TW/backup.jpg) |
| **裝置**：核心（Core）放在 Windows 電腦或 NAS，用配對碼連上其他電腦或瀏覽器 | **備份**：定時備份作品資料、清單、評分和圖片。還原前先給你看內容 |

出門在外，也能用手機或電腦的瀏覽器打開 NAS 上的收藏。這個功能預設關閉，見[在外面使用](#在外面使用)。

還有：用自己的 AI 服務或 Ollama [翻譯介紹](#翻譯介紹)、[隔離區](#隔離重複的檔案)、ZIP／7z／RAR／ISO 解壓縮，以及讓 [AI 助手](#讓-ai-助手幫忙配對)提出配對建議。搜尋會記得最近五次的內容，桌面版可以調整文字大小，也能把其他瀏覽器登出。

## 開始使用

### 1. 安裝

需要 **Windows 11（x64）**。Windows 10 還沒有測過，需要先安裝 [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。

1. 到 [Releases](https://github.com/llpgf/galroon/releases/latest) 下載 `Galroon_…_x64-setup.exe`。
2. 執行它。安裝檔沒有數位簽章，Windows 會先詢問。可以用同一頁的 `SHA256SUMS.txt` 核對下載的檔案。

想把 Core 放在 NAS，讓它一直開著？看[放在 NAS 上](#放在-nas-上)。

### 2. 第一次開啟

![第一次開啟：建立收藏、加入資料夾，作品自動出現](docs/images/zh-TW/start.gif)

1. 選 **建立新收藏**。有舊備份的話，選 **從備份還原**。
2. 設定 **擁有者密碼**，之後可以從瀏覽器開啟收藏。只在這台電腦用，可以 **先跳過**。
3. 選放遊戲的資料夾，按 **加入並掃描**。

Galroon 只會讀取這個資料夾。沒有你的同意，不會搬移、改名或刪除任何檔案。

### 3. 接下來

- [ ] 看看 **整理 → 待配對**，處理認不出來的資料夾。
- [ ] 到 **來源** 開啟 **自動留意新檔案**，之後放進去的會自己出現。
- [ ] 到 **設定 → 備份與還原** 開啟 **自動備份**。
- [ ] 想同步進度，到 **設定 → 帳號同步** 連接 VNDB 或 Bangumi。

## 操作指南

### 每個月有新作時

1. 照平常的方式，把新作放進來源資料夾。
2. **整理 → 待配對**：左邊選資料夾，右邊看候選。對了就按 **就是這部**，都不對就自己搜尋，或 **稍後再說**。
3. **整理 → 待歸檔**：確認目的地，取消勾選不想搬的，按 **歸檔**。
4. 後悔了，按 **復原上一批**。更早的在 **活動 → 紀錄**。

第一次歸檔要選一個目的資料夾。它必須和來源在同一個磁碟或共用資料夾，因為歸檔是搬移，不是複製。

### 想玩的時候

按 `Ctrl K` 輸入標題，打開作品，按 **開啟資料夾**。遊戲在 NAS 上時，可以 **複製到這台電腦**，壓縮檔會幫你解開。

### 一次整理很多部

1. 在 **收藏** 的封面按右鍵、長按或按 `X`，再點其他作品。按住 `Shift` 會選取中間的全部。
2. 按 `T` 貼標籤，按 `L` 加入清單，按 `Esc` 離開。
3. 想讓清單自己更新，先篩選，再按 **存成智慧清單**。

### 配錯了，或有兩張卡片

- 配錯：在作品頁的檔案選單改配，或到 **整理 → 全部檔案** 處理。
- 同一部作品有兩張卡片：用「更多」選單裡的合併。
- 自己改過的欄位會標示出來，更新資料時不會被蓋掉。

### 清理來源和紀錄

- 加錯來源：在 **來源** 打開選單，選 **移除來源…**。會先列出哪些紀錄會移除、哪些會保留。
- 檔案不見了，或遊戲一直沒出現：到 **設定 → 收藏庫維護**。
- 不想自動配對，或想優先用 Bangumi 的中文標題：也在同一頁。

這些只會改 Galroon 的紀錄，不會移動或刪除磁碟上的檔案。

### 隔離重複的檔案

挑出來的重複檔案會放進 **隔離區**，不會刪除，隨時可以還原。

### 翻譯介紹

到 **設定 → 翻譯** 填入 OpenAI、Gemini、Claude 相容的服務或 Ollama。可以譯成繁體中文、簡體中文、日文或英文，每部作品也能另外選。沒有設定時不會送出任何內容，原文也一律保留。

### 放在 NAS 上

Core 可以在 x86-64 的 NAS 或 Linux 伺服器上用 Docker 執行。步驟在 [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#2b-install-core-on-a-nas-or-linux-server)（英文，可以自己照著做，也可以交給 AI），部署細節在 [NAS 指南](docs/development/NAS.md)。

裝好以後，到 **設定 → 裝置與存取 → 配對裝置** 建立配對碼，在另一台電腦的 Galroon 用 **新增 Core** 連上。瀏覽器直接開 `https://NAS的位址:14830`。

### 在外面使用

Core 放在 NAS 時，可以開一個給瀏覽器用的外網入口，只限自己的裝置，或用公開網址。登入需要擁有者密碼，加上驗證器 App 的 6 位數字。在外面可以瀏覽、搜尋和編輯；搬移檔案、備份和帳號設定要回家才能操作。照[開通步驟](docs/user/OUTSIDE.zh-TW.md)設定，不要直接把連接埠開到網際網路。

### 讓 AI 助手幫忙配對

Galroon 附有 MCP 伺服器，Claude、Codex 等助手可以查詢收藏，並替認不出來的資料夾提出建議。在 **設定 → AI 助手（MCP）** 配對，並逐項勾選它能做什麼。預設權限是 **建議**，每一項都由你確認。設定方式見 [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#5-let-an-assistant-help-optional)。

### 快速鍵

| 按鍵 | 作用 |
| --- | --- |
| `Ctrl K` 或 `/` | 開啟搜尋 |
| `↑` `↓` `Enter` | 選擇並打開 |
| `Ctrl Enter` | 在搜尋中直接開啟資料夾 |
| `Shift Enter` | 用同樣的字搜尋 VNDB、Bangumi 和 Steam |
| 收藏：`X`、`Shift X` | 選取作品、選取一整段 |
| 收藏：`T`、`L` | 替選取的作品貼標籤、加入清單 |
| `Ctrl Z` | 復原剛貼的標籤 |
| 待配對：`↑` `↓` | 上一個、下一個資料夾 |
| 待配對：`Enter`、`L`、`/` | 就是這部、稍後再說、自己搜尋 |

## 交給 AI agent 安裝

把這段貼給 Claude Code、Codex 或其他能執行指令的 agent：

```text
請讀 https://raw.githubusercontent.com/llpgf/galroon/master/docs/user/AGENT_INSTALL.md
照著幫我安裝 Galroon。需要知道什麼先問我。
```

[AGENT_INSTALL](docs/user/AGENT_INSTALL.md) 寫了 Windows 和 NAS 的安裝、核對、連線與回報方式，也規定 agent 不能代填密碼、不能碰你的遊戲檔案。

## 常見問題

**會動到我的遊戲嗎？** 掃描只讀取。搬移前一定先給你看，目的地有同名檔案時不會覆寫。

**資料會傳出去嗎？** 收藏留在你的機器上。為了配對，Core 會用資料夾名稱裡的標題搜尋 VNDB、DLsite、Bangumi 和 Steam。統計頁需要的評分、遊玩時長和標籤，也會定期向 VNDB 查詢。連接帳號後才會同步狀態和評分，設定翻譯服務後才會送出介紹，按 `Shift Enter` 才會用你打的字上網搜尋。

**NAS 離線怎麼辦？** 作品和檔案紀錄都會保留，連上後再掃描即可。

**有 Mac 版嗎？** 沒有。把 Core 放在 NAS，用 Chrome 或 Edge 開啟。

**關掉視窗後還在執行？** 對，Core 會繼續做完任務。到 **設定 → Core 主機 → 停止 Core** 才會完全停止。

更多在[使用說明](docs/user/USER_GUIDE.zh-TW.md)和[支援範圍](docs/user/SUPPORT.md)。遇到問題請到 [Issues](https://github.com/llpgf/galroon/issues)，錯誤紀錄在 **設定 → 關於**，分享前請先看過，裡面可能有資料夾名稱。

## 開發

需要 Node.js 22、Rust（MSVC）、Visual Studio C++ Build Tools 和 Python 3.11 以上。

```powershell
npm ci
npm run dev            # 介面，在一個終端機
npm run desktop        # 桌面程式和 Core，在另一個
npm run desktop:build  # 安裝檔，在 target/release/bundle/nsis
```

檢查方式和在 macOS、Linux 上開發見 [CONTRIBUTING](CONTRIBUTING.md)。[架構](docs/development/ARCHITECTURE.md)、[介面設計](docs/development/DESIGN.md)和 [API](docs/development/API_CONTRACT.md) 都在[文件目錄](docs/README.md)。

## 授權

[GPL-3.0-only](LICENSE)。[COPYRIGHT](COPYRIGHT) 是專案聲明，[third-party](third-party/README.md) 列出所有附帶元件的授權和來源。
