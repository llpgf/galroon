# Galroon

**把 NAS 上的 galgame 整理好，想玩时马上找到。**

[繁體中文](README.md) · [English](README.en.md) · [日本語](README.ja.md) · **简体中文**

[下载 Windows 版](https://github.com/llpgf/galroon/releases/latest) · [开始使用](#开始使用) · [操作指南](#操作指南) · [交给 AI 安装](#交给-ai-agent-安装) · [完整使用说明](docs/user/USER_GUIDE.zh-CN.md)

![首页：最近加入的作品、等你处理的事和游玩看板](docs/images/zh-TW/home.jpg)

Galroon 认出每个文件夹是哪部作品，把本体、特典、原声带、存档和补丁归在一起，再帮你马上找到想玩的那一部。它管理文件，不是游戏启动器。收藏数据都留在你自己的机器上。

<sub>软件界面有简体中文、繁体中文、日语和英语。本页的图是繁体中文界面。[演示收藏](tests/ui/demo/known.ts)的简介为演示撰写，评分和进度是虚构的。数据来自 [VNDB](https://vndb.org/)、[Bangumi](https://bgm.tv/) 和 [Steam](https://store.steampowered.com/)。封面、角色图及照片的权利属于各权利人，和 Galroon 没有关系。动画剪掉了等待的时间。</sub>

## 功能

### 按 `Ctrl K`，马上找到

![输入中文译名，找到日文标题的作品并打开](docs/images/zh-TW/search.gif)

记得一部分就够了。标题、原文、罗马字、中文译名、品牌、标签、角色和声优都能找，繁简日汉字互通，打错一两个字也没关系。找到后直接打开文件夹，或复制到这台电脑。

收藏里没有的，按 `Shift Enter` 到 VNDB、Bangumi 和 Steam 的美国及日本商店找。未登录 Bangumi 时只能看到公开搜索结果。

![上网搜索：VNDB、Bangumi 和 Steam 的结果](docs/images/zh-TW/online.jpg)

### 自动认出作品

![待匹配：文件夹、候选作品和理由](docs/images/zh-TW/match.jpg)

扫描文件夹后自动匹配 VNDB，并从 DLsite、Bangumi 和 Steam 补上封面、介绍、角色和制作人员。没有把握的不会乱猜，会列出候选和理由，等你决定。

### 先看再移动，随时撤销

![匹配一个文件夹，归档，再撤销](docs/images/zh-TW/organize.gif)

归档前，每一项都写着会移动到哪里。移动时核对每个文件，不覆盖任何文件，也可以整批移回原处。

![待归档：每部作品的文件和目的地](docs/images/zh-TW/file.jpg)

### 慢慢逛自己的收藏

![从筛选到作品页，再到声优的其他作品](docs/images/zh-TW/browse.gif)

| | |
| --- | --- |
| ![收藏页与筛选](docs/images/zh-TW/library.jpg) | ![作品页](docs/images/zh-TW/work.jpg) |
| **收藏**：按状态、标签、品牌、年份和语言筛选 | **作品**：文件、进度、介绍、角色、声优和相关作品 |
| ![声优页](docs/images/zh-TW/voice.jpg) | ![发售日历](docs/images/zh-TW/calendar.jpg) |
| **声优**：不管用哪个名义，配过的角色都在一起 | **发售日历** 标出 VNDB 当月的日文 Windows 正式完整版和你已有的作品 |

### 用标签和列表整理

![选取几部作品，一次贴上标签，再打开标签的页面](docs/images/zh-TW/tags.gif)

在封面上点右键、长按或按 `X`，就能选取好几部作品，一次贴标签或加入列表。贴错了，按 `Ctrl Z` 撤销。

| | |
| --- | --- |
| ![列表页](docs/images/zh-TW/list.jpg) | ![标签页](docs/images/zh-TW/tag.jpg) |
| **列表**：都在侧边栏，用行或封面显示，可以放进文件夹、换封面、导出 CSV | **标签**：每个标签有自己的页面，作品、角色和品牌都能贴 |
| ![智能列表的规则](docs/images/zh-TW/smart-list.jpg) | ![最爱](docs/images/zh-TW/favourites.jpg) |
| **智能列表**：定好规则，符合的作品自动加入 | **最爱**：喜欢的游戏、角色、人物和品牌，都在同一页 |

### 记得你的进度

| | |
| --- | --- |
| ![统计](docs/images/zh-TW/stats.jpg) | ![账号同步](docs/images/zh-TW/sync.jpg) |
| **统计** 比较每一部和 VNDB 或 Bangumi 共同评分的作品。查看偏好趋势，也可以展开全部分布，核对次数和作品 | **账号同步**：状态可以和 VNDB、Bangumi 双向同步，评分可以和 VNDB 同步 |

在 **设置 → 外观** 可以分别隐藏所有图片、按来源分级收起图片，或收起指定特征和喜好分析。这些选择只影响这台设备的显示。

### 收藏越来越大，也不会乱

| | |
| --- | --- |
| ![收藏库维护](docs/images/zh-TW/care.jpg) | ![数据来源偏好](docs/images/zh-TW/sources.jpg) |
| **收藏库维护**：清理丢失文件的记录，看扫描略过了什么。只动记录，不删文件 | **数据来源偏好**：标题、封面和简介各选一个优先的网站，应用前先看会改变什么 |

### 一份收藏，每台设备都能用

| | |
| --- | --- |
| ![设备与访问](docs/images/zh-TW/devices.jpg) | ![备份与还原](docs/images/zh-TW/backup.jpg) |
| **设备**：核心（Core）放在 Windows 电脑或 NAS，用配对码连上其他电脑或浏览器 | **备份**：定时备份作品数据、列表、评分和图片。还原前先给你看内容 |

出门在外，也能用手机或电脑的浏览器打开 NAS 上的收藏。这个功能默认关闭，见[在外面使用](#在外面使用)。

还有：用自己的 AI 服务或 Ollama [翻译介绍](#翻译介绍)、[隔离区](#隔离重复的文件)、ZIP／7z／RAR／ISO 解压，以及让 [AI 助手](#让-ai-助手帮忙匹配)提出匹配建议。搜索会记得最近五次的内容，桌面版可以调整文字大小，也能把其他浏览器登出。

## 开始使用

### 1. 安装

需要 **Windows 11（x64）**。Windows 10 还没有测试过，需要先安装 [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。

1. 到 [Releases](https://github.com/llpgf/galroon/releases/latest) 下载 `Galroon_…_x64-setup.exe`。
2. 运行它。安装包没有数字签名，Windows 会先询问。可以用同一页的 `SHA256SUMS.txt` 核对下载的文件。

想把 Core 放在 NAS，让它一直开着？看[放在 NAS 上](#放在-nas-上)。

### 2. 第一次打开

![第一次打开：建立收藏、加入文件夹，作品自动出现](docs/images/zh-TW/start.gif)

1. 选 **建立新收藏**。有旧备份的话，选 **从备份还原**。
2. 设置 **所有者密码**，之后可以从浏览器打开收藏。只在这台电脑用，可以 **先跳过**。
3. 选放游戏的文件夹，按 **加入并扫描**。

Galroon 只会读取这个文件夹。没有你的同意，不会移动、改名或删除任何文件。

### 3. 接下来

- [ ] 看看 **整理 → 待匹配**，处理认不出来的文件夹。
- [ ] 到 **来源** 开启 **自动留意新文件**，之后放进去的会自己出现。
- [ ] 到 **设置 → 备份与还原** 开启 **自动备份**。
- [ ] 想同步进度，到 **设置 → 账号同步** 连接 VNDB 或 Bangumi。

## 操作指南

### 每个月有新作时

1. 照平常的方式，把新作放进来源文件夹。
2. **整理 → 待匹配**：左边选文件夹，右边看候选。对了就按 **就是这部**，都不对就自己搜索，或 **稍后再说**。
3. **整理 → 待归档**：确认目的地，取消勾选不想移动的，按 **归档**。
4. 后悔了，按 **撤销上一批**。更早的在 **活动 → 记录**。

第一次归档要选一个目标文件夹。它必须和来源在同一个磁盘或共享文件夹，因为归档是移动，不是复制。

### 想玩的时候

按 `Ctrl K` 输入标题，打开作品，按 **打开文件夹**。游戏在 NAS 上时，可以 **复制到这台电脑**，压缩包会帮你解开。

### 一次整理很多部

1. 在 **收藏** 的封面上点右键、长按或按 `X`，再点其他作品。按住 `Shift` 会选取中间的全部。
2. 按 `T` 贴标签，按 `L` 加入列表，按 `Esc` 离开。
3. 想让列表自己更新，先筛选，再按 **存成智能列表**。

### 匹配错了，或有两张卡片

- 匹配错：在作品页的文件菜单改，或到 **整理 → 全部文件** 处理。
- 同一部作品有两张卡片：用“更多”菜单里的合并。
- 自己改过的字段会标示出来，更新数据时不会被覆盖。

### 清理来源和记录

- 加错来源：在 **来源** 打开菜单，选 **移除来源…**。会先列出哪些记录会移除、哪些会保留。
- 文件不见了，或游戏一直没出现：到 **设置 → 收藏库维护**。
- 不想自动匹配，或想优先用 Bangumi 的中文标题：也在同一页。

这些只会改 Galroon 的记录，不会移动或删除磁盘上的文件。

### 隔离重复的文件

挑出来的重复文件会放进 **隔离区**，不会删除，随时可以还原。

### 翻译介绍

到 **设置 → 翻译** 填入 OpenAI、Gemini、Claude 兼容的服务或 Ollama，可以译成简体中文、繁体中文、日语或英语，每部作品也能另外选。没有设置时不会发送任何内容，原文也一律保留。

### 放在 NAS 上

Core 可以在 x86-64 的 NAS 或 Linux 服务器上用 Docker 运行。步骤在 [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#2b-install-core-on-a-nas-or-linux-server)（英文，可以自己照着做，也可以交给 AI），部署细节在 [NAS 指南](docs/development/NAS.md)（繁体）。

装好以后，到 **设置 → 设备与访问 → 配对设备** 建立配对码，在另一台电脑的 Galroon 用 **新增 Core** 连上。浏览器直接打开 `https://NAS的地址:14830`。

### 在外面使用

Core 放在 NAS 时，可以开一个给浏览器用的外网入口，只限自己的设备，或用公开网址。登录需要所有者密码，加上验证器 App 的 6 位数字。在外面可以浏览、搜索和编辑；移动文件、备份和账号设置要回家才能操作。照[开通步骤](docs/user/OUTSIDE.zh-TW.md)（繁体）设置，不要直接把端口开到互联网。

### 让 AI 助手帮忙匹配

Galroon 附有 MCP 服务器，Claude、Codex 等助手可以查询收藏，并为认不出来的文件夹提出建议。在 **设置 → AI 助手（MCP）** 配对，并逐项勾选它能做什么。默认权限是 **建议**，每一项都由你确认。设置方式见 [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#5-let-an-assistant-help-optional)。

### 快捷键

| 按键 | 作用 |
| --- | --- |
| `Ctrl K` 或 `/` | 打开搜索 |
| `↑` `↓` `Enter` | 选择并打开 |
| `Ctrl Enter` | 在搜索中直接打开文件夹 |
| `Shift Enter` | 用同样的字搜索 VNDB、Bangumi 和 Steam |
| 收藏：`X`、`Shift X` | 选取作品、选取一整段 |
| 收藏：`T`、`L` | 给选取的作品贴标签、加入列表 |
| `Ctrl Z` | 撤销刚贴的标签 |
| 待匹配：`↑` `↓` | 上一个、下一个文件夹 |
| 待匹配：`Enter`、`L`、`/` | 就是这部、稍后再说、自己搜索 |

## 交给 AI agent 安装

把这段贴给 Claude Code、Codex 或其他能运行命令的 agent：

```text
请读 https://raw.githubusercontent.com/llpgf/galroon/master/docs/user/AGENT_INSTALL.md
照着帮我安装 Galroon。需要知道什么先问我。
```

[AGENT_INSTALL](docs/user/AGENT_INSTALL.md) 写了 Windows 和 NAS 的安装、核对、连接与汇报方式，也规定 agent 不能代填密码、不能碰你的游戏文件。

## 常见问题

**会动到我的游戏吗？** 扫描只读取。移动前一定先给你看，目的地有同名文件时不会覆盖。

**数据会传出去吗？** 收藏留在你的机器上。为了匹配，Core 会用文件夹名称里的标题搜索 VNDB、DLsite、Bangumi 和 Steam。统计页需要的评分、游玩时长和标签，也会定期向 VNDB 查询。连接账号后才会同步状态和评分，设置翻译服务后才会发送介绍，按 `Shift Enter` 才会用你打的字上网搜索。

**NAS 离线怎么办？** 作品和文件记录都会保留，连上后再扫描即可。

**有 Mac 版吗？** 没有。把 Core 放在 NAS，用 Chrome 或 Edge 打开。

**关掉窗口后还在运行？** 对，Core 会继续做完任务。到 **设置 → Core 主机 → 停止 Core** 才会完全停止。

更多在[使用说明](docs/user/USER_GUIDE.zh-CN.md)和[支持范围](docs/user/SUPPORT.md)（英文）。遇到问题请到 [Issues](https://github.com/llpgf/galroon/issues)，错误记录在 **设置 → 关于**，分享前请先看过，里面可能有文件夹名称。

## 开发

需要 Node.js 22、Rust（MSVC）、Visual Studio C++ Build Tools 和 Python 3.11 以上。

```powershell
npm ci
npm run dev            # 界面，在一个终端
npm run desktop        # 桌面程序和 Core，在另一个
npm run desktop:build  # 安装包，在 target/release/bundle/nsis
```

检查方式和在 macOS、Linux 上开发见 [CONTRIBUTING](CONTRIBUTING.md)。[架构](docs/development/ARCHITECTURE.md)、[界面设计](docs/development/DESIGN.md)和 [API](docs/development/API_CONTRACT.md) 都在[文档目录](docs/README.md)。

## 许可

[GPL-3.0-only](LICENSE)。[COPYRIGHT](COPYRIGHT) 是项目声明，[third-party](third-party/README.md) 列出所有附带组件的许可和来源。
