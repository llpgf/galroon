# Contributing

[README](README.md) has what to install. Run everything from the repository root.

## Checks

```bash
npm run format:check
npm run build && npm test
cargo test -p galroon-core -p galroon-mcp --lib --bins --tests
python scripts/check_repository.py
```

CI runs the same on Windows and Linux. Keep tests beside what they test: interface code is in `src/`, Core in
`crates/core/src/`, Windows integration in `apps/desktop/src-tauri/src/`. Never test on a real collection.

`npm run format` formats Rust, TypeScript, CSS and JSON. Run
`git config blame.ignoreRevsFile .git-blame-ignore-revs` once so blame skips the one-time reformat.

## Without Windows

Core and the interface run on macOS and Linux; only the desktop window and the installer need Windows. Start a Core
with a throwaway folder, then let Vite use its session:

```bash
cargo run --release -p galroon-core --example ui_core -- /tmp/galroon-state 14800 > /tmp/galroon-session.json
GALROON_DEV_SESSION=/tmp/galroon-session.json npm run dev
```

To try a branch on a real Windows, [make a test version](docs/development/TEST_VERSION.md).

## Collection data and display

People choose what they see in their collections. For a change that omits entries, changes wording or limits an
action, name the user choice or source constraint, what it affects and how to undo it. Keep original names, IDs and
local edits when changing the display. If a tool or provider returns only part of the data, show what is missing
and test the incomplete response separately from a complete, empty result.

## Seeing the interface

`tests/ui` holds a fictional collection (invented works, drawn covers, an offline stand-in for VNDB) and photographs
every screen of it:

```bash
cargo build --release -p galroon-core --example ui_core
npx vite build && npx playwright test -c playwright.ui.config.ts
```

Pictures land in `test-output/ui`. The `UI` workflow does the same for every pull request and keeps them as the
`screens` artifact; pushes to a `lab/*` branch also keep them on `shots/*`. Add a new screen or state to
`tests/ui/screens.ts` when you add one to the app. [Interface design](docs/development/DESIGN.md) says what to look for.

The pictures and GIFs in the READMEs use the demo works and short descriptions in `tests/ui/demo/known.ts`.
The first run asks VNDB, Bangumi and Steam about them and caches the answers in `/tmp/galroon-ui/known`, outside the
repository. Choose the example and the cover in the fixture. Keep aliases, pictures, categories and associations
intact so searches and statistics work the same way in the guide and in the app. Take the pictures again when what they
show changes, all of them or only the ones you name (GIFs need ffmpeg), and look at each before you commit it. Without
kept answers, matching is slow and shows as still running, so take them twice:

```bash
node tests/ui/guide-pictures.ts
node tests/ui/guide-pictures.ts zh-TW home search.gif
```

The README is written in four languages. Change all of them together: `README.md`, `README.en.md`, `README.ja.md` and
`README.zh-CN.md`.

## Upgrades from released versions

`crates/core/fixtures/catalog-0.6.0` is a small fictional collection made by the released 0.6.0 Core itself, with that
Core's answers on the main read routes. `upgrade_tests.rs` opens it as an old installation: every stored row must
survive, every screen must answer the same, and an upgrade that fails or crashes part-way must leave the old catalog
usable. A schema change needs no new test; if a start is meant to change a stored row, add that change to `INTENDED`.
After a release, run `crates/core/fixtures/make_catalog.py` (its header says how) and point `fixture()` at the new folder.

## Words

Everything a person reads exists in English, Traditional Chinese, Simplified Chinese and Japanese (`src/i18n/`). A new
sentence goes into `i18n.ts` and into each of `locales/`; the type check names the ones that are missing, and a test
finds lost `{{parts}}`, text left in English and characters of another way of writing. Sentences from Core have a code
in `crates/core/src/say.rs` and their translations in `locales/core.*.ts`. Keep them short and say what to do.

Write what a player of visual novels there would say instead of converting one kind of Chinese into the other. These
words stay the same everywhere, also in the README and the user guide:

| English | 繁體中文 | 简体中文 | 日本語 |
| --- | --- | --- | --- |
| collection, work | 收藏、作品 | 收藏、作品 | コレクション、作品 |
| edition, studio | 版本、品牌 | 版本、品牌 | エディション、ブランド |
| match (files to a work) | 配對 | 匹配 | 照合 |
| pair (a device) | 配對 | 配对 | ペアリング |
| file (into the folder of a work) | 歸檔 | 归档 | 整理 |
| file plan | 檔案計畫 | 移动计划 | 移動プラン |
| source, scan | 來源、掃描 | 来源、扫描 | ソース、スキャン |
| quarantine | 隔離區 | 隔离区 | 隔離 |
| list, smart list, tag | 清單、智慧清單、標籤 | 列表、智能列表、标签 | リスト、スマートリスト、タグ |
| patch, extra | 修正檔、特典 | 补丁、特典 | パッチ、特典 |
| soundtrack, save data | 原聲帶、存檔 | 原声带、存档 | サウンドトラック、セーブデータ |
| undo, restore a backup | 復原、還原 | 撤销、还原 | 元に戻す、復元 |
| owner, sign in | 擁有者、登入 | 所有者、登录 | 所有者、サインイン |
| Play status | 想玩、遊玩中、已完成、暫緩、已放棄 | 想玩、在玩、玩过、搁置、抛弃 | プレイしたい、プレイ中、クリア済み、中断中、断念 |
