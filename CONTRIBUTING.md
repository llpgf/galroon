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

The pictures and GIFs of the READMEs come from a demo collection of well-known works, listed in `tests/ui/demo/known.ts`.
The first run asks VNDB, Bangumi and Steam about them and keeps the answers in `/tmp/galroon-ui/known`, never in the
repository. Works and pictures for adults and photographs of people are left out. Take the pictures again when what they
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

Everything a person reads exists in English and Traditional Chinese (`src/i18n/`). Sentences from Core have a code in
`crates/core/src/say.rs`, and a test asks for the translation. Keep them short and say what to do.
