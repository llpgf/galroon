# What is in this repository

| Folder | Contents |
| --- | --- |
| `src/` | The interface, with its tests beside the code |
| `crates/core/`, `crates/mcp/` | Core and the assistant server |
| `apps/desktop/src-tauri/` | The Windows app and its installer |
| `docker/`, `scripts/nas/` | Core on a NAS |
| `tests/ui/` | Pictures and flows of every screen, with a fictional collection |
| `tests/windows/` | The test version beside the released one, on a real Windows |
| `tests/e2e/` | Acceptance stories against a private set of files, run by hand |
| `docs/` | Guides, how things work, plans and release notes |
| `scripts/` | Notices, repository checks, Windows helpers |
| `third-party/`, `tools/7zip/` | Licences, their sources, and the bundled 7-Zip |

Build output, catalogs, sessions, keys and downloaded installers are ignored by Git. Game files and real collections
never belong here, and neither do pictures of them: use the fictional collection.

`python scripts/check_repository.py` looks for secrets, private paths, broken links between documents and missing
installer resources. Keep both lockfiles. After changing dependencies, run `python scripts/generate_notices.py`.

Releases are made by pushing a version tag, which only the owner does. The version is in `package.json`, the crate
manifests and `apps/desktop/src-tauri/tauri.conf.json`. The old `v0.5.0` tag belongs to a prototype, so releases went
from 0.4.0 to 0.6.0.
