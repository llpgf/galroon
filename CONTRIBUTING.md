# Development notes

Run commands from the repository root on Windows. Setup and build commands are in [README](README.md). Preserve the lockfiles and review any changes to third-party notices when changing dependencies.

## Focused checks

```powershell
npm run build
npm test -- --run
cargo test -p galroon-core --lib <test_name_filter>
```

Choose checks for the affected behavior. The Core examples under `crates/core/examples/` include fixture generation, API diagnostics and filesystem workflows; inspect their arguments before running them. Generated files belong under ignored `test-output/`. Never use a personal game collection as a disposable test fixture.

Frontend code lives under `src/`, Core logic under `crates/core/src/`, and native Windows integration under `apps/desktop/src-tauri/src/`. Keep related tests near their implementation. [Architecture](docs/development/ARCHITECTURE.md) describes the boundaries.

## Formatting

`npm run format` formats everything: Rust with rustfmt (`rustfmt.toml`), TypeScript, CSS and JSON with Biome (`biome.json`). CI rejects unformatted files. The one-time reformat is listed in `.git-blame-ignore-revs`; run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once so blame skips it.

## Upgrades from released versions

`crates/core/fixtures/catalog-0.6.0` is a small fictional collection made by the released 0.6.0 Core itself, with that Core's answers on the main read routes. `upgrade_tests.rs` opens it as an old installation: every stored row must survive, every screen must answer the same, and an upgrade that fails or crashes part-way must leave the old catalog usable. A schema change needs no new test; if a start is meant to change a stored row, add that change to `INTENDED`. After a release, run `crates/core/fixtures/make_catalog.py` (its header says how) and point `fixture()` at the new folder.

## Preparing changes

Run `python scripts/check_repository.py` to check the upload candidate, local document links and Tauri resource paths. Review `git status --short` and the actual staged diff before committing. The checker uses tracked and non-ignored paths; it does not stage files, publish anything or guarantee that every possible secret can be detected.

No remote, release publication or license selection is performed by the local preparation scripts. Do not commit databases, game files, sessions, `.env` values, installers or local acceptance archives.

## Seeing the interface

`tests/ui` holds a fictional collection (invented works, drawn covers, an offline stand-in for VNDB) and photographs every screen of it:

```bash
cargo build --release -p galroon-core --example ui_core
npx vite build && npx playwright test -c playwright.ui.config.ts
```

Pictures land in `test-output/ui`. The `UI` workflow does the same for every pull request and keeps them as the `screens` artifact; pushes to a `lab/*` branch also keep them on `shots/*`. Add a new screen or state to `tests/ui/screens.ts` when you add one to the app.
