# MCP server (AI assistants)

Status: source increment 2026-10-09. `galroon-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io/) server that lets an AI client (Claude Desktop, Claude Code or other MCP clients) read and tidy a Galroon collection through the running Core. It is a separate stdio process. Phase 3a (2026-10-12) adds suggest-only matching with Core schema 47; API1 remains unchanged.

## Setup

1. Open Galroon. In Settings > Access, set up the owner password if needed, choose **AI assistant (MCP)** as the pairing type, pick a permission mode (see [Permission modes](#permission-modes); the default is **Suggest**) and create a pairing code (for example named `AI assistant`).
2. Redeem it once from a terminal in the Galroon install folder:

   ```powershell
   .\galroon-mcp.exe pair ABCD-1234-EF56
   ```

   The resulting paired-desktop credential is written to `%LOCALAPPDATA%\galroon-mcp\credential.json` (never to stdout, the catalog or backups). `galroon-mcp check` verifies it.
3. Register the server with the MCP client. Claude Desktop (`claude_desktop_config.json`):

   ```json
   {"mcpServers": {"galroon": {"command": "C:\\path\\to\\Galroon\\galroon-mcp.exe"}}}
   ```

   Claude Code: `claude mcp add galroon -- "C:\path\to\Galroon\galroon-mcp.exe"`.

   Codex CLI: `codex mcp add galroon -- "C:\path\to\Galroon\galroon-mcp.exe"`. For a one-off run without editing `~/.codex/config.toml`, pass `-c 'mcp_servers.galroon.command="..."'` (plus `args` / `env`) to `codex exec`, and close stdin (`< /dev/null`) in scripts, or `codex exec` waits for more input.

Galroon must be running. Core listens on a new loopback port each start, so on Windows the server finds it through the existing identity-checked control pipe (same user, executable path verified against `galroon-core.exe` next to `galroon-mcp.exe`). Only the URL and library identity are kept from that exchange; the owner credential is discarded. After Core restarts, a refused connection triggers one rediscovery. `--url http://127.0.0.1:<port>` or `GALROON_URL` overrides discovery (required on non-Windows development hosts).

### Connecting to a remote LAN HTTPS Core

When Core is hosted on another machine on your LAN with HTTPS enabled (Settings > Access > Network), `galroon-mcp` connects using strict SPKI certificate pinning:

1. Pair directly with the LAN pairing string from Settings > Access:

   ```bash
   galroon-mcp pair "galroon-pair:v1?addr=192.168.50.154:14830&code=ABCD1234EF56&fp=<52-char-base32-spki>"
   ```

   Or pass the endpoint and SPKI fingerprint explicitly:

   ```bash
   galroon-mcp pair ABCD-1234-EF56 --url https://192.168.50.154:14830 --fingerprint <SPKI>
   ```

   Pairing verifies the TLS SPKI pin against `/api/health` before transmitting the pairing code, then stores the token, URL, SPKI pin, `library_id`, and `device_id` in the private `0600` credential file so subsequent `galroon-mcp check` and `galroon-mcp serve` runs work without repeating flags.

2. To run without a credential file (keeping secrets out of process argv):

   ```bash
   # Read bearer token from an environment variable:
   export MY_GALROON_TOKEN="..."
   galroon-mcp serve \
     --url https://192.168.50.154:14830 \
     --fingerprint <52-char-base32-spki> \
     --token-env MY_GALROON_TOKEN \
     --library <library-id> \
     --device <device-id>

   # Or read bearer token from the first line of stdin (before JSON-RPC input on serve, or standalone on check):
   printf '%s\n' "$MY_GALROON_TOKEN" | galroon-mcp check \
     --url https://192.168.50.154:14830 \
     --fingerprint <52-char-base32-spki> \
     --token-stdin
   ```

   Equivalent environment variables: `GALROON_URL`, `GALROON_FINGERPRINT`, `GALROON_TOKEN`, `GALROON_LIBRARY`, `GALROON_DEVICE`. Passing `--token` on the command line is refused so secrets stay out of process listings.

## Permission modes

The owner picks a mode for each AI assistant pairing, and Core enforces it on every request, so the assistant cannot get around it by calling the HTTP API directly. Change it any time under Settings > Access > Signed-in devices; it applies to the next request without pairing again.

| Mode | Allowed | Tools that work |
| --- | --- | --- |
| Read only (`read`) | Reading the collection, VNDB search | All read-only tools, `search_vndb` |
| Suggest (`suggest`, default for new assistant pairings) | Read only, plus proposals the owner confirms in Galroon: match suggestions and organize plans | adds `suggest_match`, `preview_organize` |
| Auto (`auto`) | Suggest, plus catalog edits that can be undone in the app: create and edit works and metadata, bind a resource to a work, create and edit lists and tags | adds `match_resource`, `update_work`, `create_list`, `add_to_list` |
| Full access (`bypass`) | Everything a paired desktop can do (the behaviour before permission modes) | all tools |

Even in Auto mode Core refuses file operations (plan approval and execution, quarantine, acquire, scans, source changes), merges and splits, deleting or removing list entries and tags, backups and restores, updates, connected accounts and settings, and access or device management. A refused request returns HTTP 403 with `"code":"permission_mode"`; `galroon-mcp` turns it into a message that names the mode and tells the assistant to describe the change for the user instead. `galroon_overview` reports the current mode as `permission`.

Pairings made before permission modes existed keep Full access, because Core cannot tell an AI assistant's credential from a paired desktop app's. Lower them in Settings > Access if they belong to an assistant.

## Tools

| Tool | Effect |
| --- | --- |
| `galroon_overview`, `search_collection`, `get_work`, `list_resources`, `list_resource_files`, `list_issues`, `list_jobs`, `list_lists`, `get_list`, `list_plans` | Read only. Output is compacted (≤60 items per page, long text and arrays clipped, 100 KB cap). `list_resources` includes Core's auto-match review reason for unmatched resources; `list_resource_files` lists the file names, sizes and availability inside one resource, relative to its source folder, so the assistant can identify a work from names, brands, dates and store IDs before searching VNDB. |
| `search_vndb` | Read only; queries VNDB through Core with optional resource file-name hints. |
| `suggest_match` | Records `{resource_id, revision, vndb_ids, query, rationale}` for review. Core checks the evidence and stores an open suggestion; it never creates a work or binding. Write tool, `destructiveHint: false`. |
| `match_resource` | Binds a resource to an existing work, or creates the work from a VNDB candidate exactly as the match dialog does, then binds. Resource revision required. |
| `update_work` | Status, favorite, notes. Only these fields are sent, because Core merges the body into work overrides. Work revision required. |
| `create_list`, `add_to_list` | Manual lists via the existing request-ID/revision receipts. |
| `preview_organize` | Creates an organize plan (files are hashed, nothing moves). The user approves and executes it in Galroon. |

Not exposed: plan approve/execute, quarantine/restore, undo, merge/split, regroup, root remap, backup/restore, scans, matching start, access management and arbitrary API calls. Every tool is annotated `destructiveHint: false`.

For unmatched/review cases, assistants should use **`suggest_match`, not `match_resource`**. Supply the current resource revision, one or more VNDB work IDs and a checkable explanation. A person must confirm; verification does not authorize automatic binding. `match_resource` retains its existing behavior for explicitly requested manual binding. See [AI suggestions](AI_SUGGESTIONS.md).

## Boundaries

- The credential has the paired-desktop role, limited by its [permission mode](#permission-modes); owner access administration is never allowed. Revoke it any time in Settings > Access; the next call reports that pairing is needed again.
- Every request carries `x-galroon-library` with the paired collection ID (and `x-galroon-device` when paired with a LAN Core or passed via `--device` / `GALROON_DEVICE`). If another collection or device answers, Core returns 409 and the tool reports the mismatch instead of editing the wrong catalog.
- Local connections accept only `http://127.0.0.1:<port>`. Remote LAN connections require `https://<private-ip-or-lan-host>:<port>` plus a canonical 52-character base32 SPKI SHA-256 `--fingerprint` (verified via `galroon_core::lan_client::pinned_client`); public IP literals, unpinned HTTPS, proxies, and redirects are rejected. Pairing sends a same-origin `Origin` header as Core requires.
- IDs passed to path segments are restricted to `[A-Za-z0-9_:-]`.
- The credential file is not stored in Windows Credential Manager yet (desktop pairings are). It relies on the per-user `%LOCALAPPDATA%` ACL; on Unix it is created `0600`. `GALROON_TOKEN` / `GALROON_MCP_TOKEN_FILE` override it.
- Protocol: newline-delimited JSON-RPC 2.0 on stdio, MCP versions 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05; tools capability only; no batching.

## Evidence

`cargo test -p galroon-mcp` (macOS development host) runs the built binary over stdio against a real in-process Core on an ephemeral loopback port with a generated catalog: pairing and `check`, 0600 credential, owner-only route denied (403), reused code leaves the credential intact, revocation message, protocol negotiation and errors, collection search/tag/studio filters, stale-revision rejection, match/update/list flows, organize preview with source files byte-identical and the plan left `ready`, and the 409 collection pin. The same suite passes on Windows 11 (x86_64-pc-windows-msvc, Rust 1.93.1).

Codex acceptance on macOS (2026-10-10, Codex CLI 0.162.1, release `galroon-mcp` against a `ui_core` catalog of the 31-resource / 1,547-file / 122 GB sandbox collection after scan and auto-matching):

- **Identify.** Codex used only MCP tools (`list_resources`, `list_resource_files`, `search_vndb`). It correctly classified the three unmatched resources: a folder of mixed bonus archives as not a work, and two folders, one with a vocal-CD bonus and update archives, as v59911.
- **Match.** `match_resource` created the work with the requested edition and confirmed it through `get_work`.
- **Lists and status.** It created a list and added all six works by two studios, then set a play status.
- **Organize preview.** A preview of a 4.9 GB resource first failed: the MCP client gave up after 60 s while Core kept hashing, which left an orphan plan, and the retry created a second one. Since then, `preview_organize` waits up to 30 minutes and reuses a ready plan that covers the same files and destination. A 12.1 GB preview then completed in about five minutes and created exactly one plan.

A before/after manifest of the source collection was identical, and the managed folder stayed empty.

`tests/windows_live.rs` (ignored by default; needs `GALROON_TEST_CORE`, `GALROON_TEST_SOURCE`, `GALROON_TEST_STATE`) is the native acceptance run. On 2026-10-09 it passed against a release `galroon-core.exe` and 12 real files (3.65 GB, four Japanese-named folders): scan, `pair` and `check` through control-pipe discovery with no `--url`, VNDB search using file-name hints (a folder named only by its store ID matched v57625 as `exact_title`), `match_resource` creating the work from the candidate, `update_work`, an organize preview of 2 files into a managed folder with nothing moved, a clear error while Core was stopped, and the same MCP process reconnecting after Core restarted on a new port. Source file sizes and modification times were unchanged. Installer packaging (`galroon-mcp.exe` resource) has not been rebuilt.
