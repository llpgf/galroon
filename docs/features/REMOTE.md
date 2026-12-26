# Use outside the home

Core can be opened from outside the home through an entrance of its own. It is off until the owner opens it, and it can
be closed again at once. Steps for a NAS: [繁體中文](../user/OUTSIDE.zh-TW.md) · [English](../user/OUTSIDE.md).

## How it is reached

Core does not face the internet itself. It listens on `127.0.0.1:14840` for a program on the same computer that already
has a certificate and brings the visitor in: Tailscale (`serve` for the owner's own devices, `funnel` for a public
address), a Cloudflare tunnel, or a reverse proxy. No port of the router is opened for the first two.

Such a program makes every visitor look like somebody at the computer, which is why it must never be pointed at the
ordinary loopback address. The remote entrance is a transport of its own (`Transport::Remote`), set by the listener and
never read from a header, and it trusts nobody. As a second guard, the ordinary loopback address refuses requests that
carry a proxy's headers.

## What holds there

| | At home | Outside |
| --- | --- | --- |
| Signing in | Password, or a pairing code | Password and a code from the owner's phone, always both |
| Stays signed in | 30 days | 14 days |
| Owner credential, paired desktops, AI assistants | Work as before | Refused, so a copied credential is worth nothing |
| Reading and editing the collection | Yes | Yes |
| Moving, copying, isolating files, choosing folders | Yes | No |
| Backups, updates, accounts, keys, passwords, devices, library care | Yes, by role | No |

A session belongs to the side it was made on. One from home does not open the entrance outside, and the other way round.
Changes allowed outside are listed one by one in `crates/core/src/remote.rs`. A new route is refused there until somebody
adds it, and a test fails until it is on that list or on the one of things kept at home.

## Threat review (2026-12-26)

| Threat | Answer |
| --- | --- |
| Somebody points a tunnel at the owner's loopback address | It already refused foreign host names; now it also refuses a proxy's headers |
| Guessing the password | A code is needed too, and a wrong password, a missing code and a wrong code get the same answer. 10 tries a minute per visitor and 100 for everyone, counted apart from home |
| A stolen password | Five wrong codes lock the codes for 15 minutes, then for twice as long each time, up to a day. Only someone who has the password gets that far, so a stranger cannot lock the owner out this way |
| A code read over the shoulder | Each code works once |
| A stolen or copied session | It cannot touch files, backups, updates, keys or passwords, and ends after 14 days. Any browser signed in with the password can sign it out |
| Another website using a signed-in browser | `SameSite=Strict`, exact `Origin`, exact host name, no cross-origin access |
| A visitor who forges the address headers | They only decide whose tries are counted. The limit for everyone does not depend on them |
| Reading without encryption | A visitor who arrives by plain HTTP is sent to HTTPS or refused; the cookie is `Secure` |
| Learning about the collection or the version without signing in | Strangers get the sign-in page and "Galroon". Search engines are told to stay away |
| A restored or copied collection | Backups leave the phone's key out and the settings are not part of a backup, so it comes back closed |
| Filling the entrance with requests | Only limited by the program in front. Someone with many addresses can use up the tries of a minute and so keep the owner from signing in for as long as they go on; browsers already signed in, and home, are not affected |

What is left to the owner: the password (a long one that is used nowhere else), the phone, the account with Tailscale or
Cloudflare, and keeping Core up to date. A browser that is signed in sees the paths of files on the NAS, as at home.
Tailscale hands requests over without being able to read them; Cloudflare ends the encryption on its own servers.

## Settings

Kept in `remote.json` in the device directory, and changed only on the Core computer through the control socket:
`owner remote show`, `owner remote set`, `owner remote off`, `owner second-factor start`, `owner second-factor confirm`.
Opening needs a restart of Core, as the listener starts with it. Closing works on the next request and signs out every
browser outside. A file that cannot be read, or a port that is taken, leaves the entrance closed and Core running.
An older Core ignores the file and refuses the sessions, so going back a version closes the entrance too.

The code is TOTP (RFC 6238: SHA-1, six digits, thirty seconds). Its key is in the collection database beside the
password. The control commands exist where Core runs without a window, so the entrance cannot be opened on Windows yet.
