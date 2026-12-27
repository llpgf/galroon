# Local owner and device access

Status: implemented and tested in the schema v5 Core and frontend source. The current NSIS installer predates this work; desktop pairing client credential storage and remote TLS deployment remain pending.

The local Windows owner is established by the same-SID, executable-validated named-pipe control channel. Its random bearer credential lives for that Core process and is not written to SQLite. Only this identity can initialize or replace the owner password, create pairing codes, list devices, or revoke them. Password setup is atomic and refuses replacing an existing owner through the initial setup route.

Passwords use the existing RustCrypto Argon2 0.5 dependency, with a fresh random salt and PHC verifier. Password replacement invalidates every browser/desktop session and pending pairing code. Password hashing for public sign-in is limited to one concurrent request; persistent attempt counters limit login and pairing redemption to ten requests per minute each. Archive passwords remain unrelated and memory-only.

Browser login issues a collection-specific HttpOnly, SameSite=Strict cookie valid for twelve hours. The response body contains the session ID, role and expiry, without the credential. Browser JavaScript keeps no bearer token in storage. API requests require authentication; browser sessions cannot call mutation routes, irrespective of user-agent or screen size. Logout revokes the session and expires its cookie. Authentication failure returns the browser UI to sign-in on its next poll. API responses prohibit caching.

Desktop pairing uses a random twelve-hex-character code with a five-minute expiry. Redemption is atomic and single-use, returning a random revocable device credential valid for ninety days. SQLite stores only its SHA-256 verifier. A paired desktop can manage catalog/files but cannot administer owner access. The local owner's device list identifies role, last use, expiry and revocation state. A desktop pairing/redemption screen and Windows Credential Manager persistence still need implementation; current acceptance exercises redemption through the HTTP protocol.

### Permission modes

Every desktop credential has a permission mode: `read`, `suggest`, `auto` or `bypass` (schema v55, `sessions.permission` and `pairing_codes.permission`). `bypass` is the full paired-desktop access described above and is the default for a plain desktop pairing. Settings > AI assistants (MCP) pairs assistants, starting from `suggest`. Schema 60 adds `custom`, with the ticked switches in `scopes`, and `assistant`, which marks the pairings that section lists; [MCP.md](MCP.md#permissions) has the switches. A browser signed in at home with the owner password may manage assistants, and only assistants. The access guard checks the mode after authentication and before the route runs: reads are always allowed, and each mode allows an explicit list of other routes (`crates/core/src/permissions.rs`). For list and tag edits, which share one route for every action, `auto` reads the JSON action and refuses deletions and removals. A refused request gets 403 with `{"code":"permission_mode","permission":"<mode>"}`. `GET /api/access/me` reports a desktop credential's mode, and `can_write` is true for desktops only in `bypass`. The local owner changes a device's mode with `POST /api/access/devices/{id}/permission`; it applies to the next request. The schema v55 migration gives existing credentials and pending codes `bypass`, because an assistant's credential cannot be told apart from a desktop app's; the owner can lower them per device. Browser credentials stay read-only by role and have no mode. See [MCP permission modes](MCP.md#permissions) for what each mode allows.

The Core currently binds only loopback and rejects non-loopback Host headers. Browser login, pairing redemption and cookie logout check Origin; cross-origin development access is restricted to the existing local development/Tauri origins. The production frontend is served by the Core from its adjacent `web` directory. It receives a restrictive CSP, frame-ancestor prohibition, no-referrer policy and nosniff header. Local HTTP cookies intentionally do not set Secure; enabling remote access requires TLS, Secure cookies and an explicit trusted-origin configuration. No listener or firewall was widened as part of these changes.

Schema v5 adds device session fields, hashed pairing codes and attempt counters. Export and migration snapshots purge session verifiers, owner password settings, pairing codes and attempt counters, with secure-delete/VACUUM. Restoring a backup requires setting up browser access again through the local owner. Existing game files are unaffected.

## Outside the home

Browsers outside use an entrance of their own with stricter rules, a second factor and no file operations: [REMOTE.md](REMOTE.md).

## API contract

| Route | Access | Result |
| --- | --- | --- |
| `GET /api/access/status` | Public | Owner configured flag |
| `GET /api/access/me` | Authenticated | Role, write/access-management capabilities and, for desktops, permission mode |
| `POST /api/access/setup` | Local owner | First password setup |
| `POST /api/access/password` | Local owner | Replace password and revoke sessions/codes |
| `POST /api/access/login` | Allowed Origin | Read-only browser cookie |
| `POST /api/access/logout` | Authenticated; Origin for cookies | Revoke current session |
| `POST /api/access/pairing` | Local owner | Named one-use code; optional `permission` for desktop codes |
| `POST /api/access/pair` | Allowed Origin | Desktop credential from code |
| `GET /api/access/devices` | Local owner | Session inventory without verifiers, with each desktop's permission mode |
| `POST /api/access/devices/{id}/revoke` | Local owner | Immediate revocation |
| `GET /api/access/browsers` | Local owner or password browser | Signed-in browsers, without paired programs |
| `POST /api/access/browsers/{id}/revoke` | Local owner or password browser; Origin for cookies | Signs that browser out |
| `POST /api/access/devices/{id}/permission` | Local owner | Set an active desktop credential's permission mode; anything but `bypass` makes it an assistant |
| `GET /api/access/assistants` | Local owner, or password browser at home | `{configured, assistants, codes}`: paired assistants and unused codes with `permission` and `scopes` |
| `POST /api/access/assistants/pairing` | Same; Origin for cookies | Code for an assistant: `{name, permission, scopes?}` |
| `POST /api/access/assistants/{id}/permission` | Same; Origin for cookies | `{permission}`, or `{permission:"custom", scopes:[...]}` |
| `POST /api/access/assistants/{id}/revoke` | Same; Origin for cookies | Revokes an assistant or cancels its code |

## Evidence and references

Core tests cover single-use/expiry, password replacement, backup sanitization, session restart persistence, rate counters, hostile Origin/Host rejection, cookie flags, 26 denied mutation routes, desktop permissions and immediate revocation. `test-output/ui-access/report.json` records live owner setup, paired-device revocation, production Web login/reload, direct write rejection, mobile layout and Web return to sign-in after revocation. These are local development results, not remote deployment acceptance.

Implementation references: [RustCrypto Argon2 0.5.3](https://docs.rs/argon2/0.5.3/argon2/), [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), and [OWASP CSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
