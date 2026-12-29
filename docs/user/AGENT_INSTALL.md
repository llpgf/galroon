# Installing Galroon with an AI agent

For coding agents such as Claude Code and Codex, and for anyone who wants to see what one will do. A person only has to
paste this:

```text
Read https://raw.githubusercontent.com/llpgf/galroon/master/docs/user/AGENT_INSTALL.md
and install Galroon for me. Ask me what you need to know first.
```

Everything below is written for the agent.

## Rules

1. **Passwords and pairing codes belong to the person.** Never ask for the owner password in the conversation, make one
   up, or type it. Hand over the command and let them run it in their own terminal.
2. **Do not touch the games.** Do not move, rename, delete or unpack anything in their folders. Galroon asks them before
   it moves a file, and that answer is theirs to give.
3. **Check what you download.** Take files only from the `llpgf/galroon` repository on GitHub, and stop if a
   checksum differs.
4. **Ask before you close Galroon, replace an installation, or use `sudo`.** Never delete a data folder. It holds the
   whole collection: tags, ratings, lists and history.
5. **Say what you did not check.** Finish with the [report](#6-report-back).

## 1. Ask first

| Question | Why |
| --- | --- |
| Where are the games: on this PC, or on a NAS? | Decides between A and B |
| Should other computers and browsers use the collection too? | Then the Core belongs on a machine that is always on (B) |
| Which folder holds the games? | It becomes the first source. Do not guess it |
| Is there already a Galroon, or a backup of one? | Update or restore instead of starting again |
| Do you want an AI assistant to help sort the collection? | Step 5 is only for that |

Galroon has two parts. **Core** holds the collection and reads the files. The **window** shows it. The Windows installer
has both. On a NAS only Core runs, and the window or a browser connects to it.

| | A. Windows PC | B. Core on a NAS or Linux server |
| --- | --- | --- |
| System | Windows 11, x64 | Docker with Compose, x86-64 processor |
| Not supported | ARM. Windows 10 is untried and needs [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) | ARM: the container restarts over and over |
| Where the collection may be | A local disk of that PC | A local disk of that server, never NFS or SMB |
| Where the games may be | A local disk or a shared folder | A folder the container can read |

There is no version for macOS. On a Mac, use a browser with a Core from B. If nothing in the table fits, say so and stop.

## 2A. Install on Windows

Run in PowerShell. It downloads the newest version and compares its checksum.

```powershell
$ErrorActionPreference = 'Stop'
$release = Invoke-RestMethod 'https://api.github.com/repos/llpgf/galroon/releases/latest'
$folder = Join-Path ([IO.Path]::GetTempPath()) "galroon-$($release.tag_name)"
New-Item -ItemType Directory -Force $folder | Out-Null
$setup = $release.assets | Where-Object name -like '*_x64-setup.exe'
$sums = $release.assets | Where-Object name -eq 'SHA256SUMS.txt'
foreach ($asset in $setup, $sums) {
  Invoke-WebRequest $asset.browser_download_url -OutFile (Join-Path $folder $asset.name) -UseBasicParsing
}
$installer = Join-Path $folder $setup.name
$line = Get-Content (Join-Path $folder $sums.name) | Where-Object { $_ -match [regex]::Escape($setup.name) }
$expected = ($line -split '\s+')[0]
if (-not $expected -or (Get-FileHash $installer -Algorithm SHA256).Hash -ne $expected) { throw 'Checksum differs. Do not run this file.' }
"Checked: $installer"
```

The installer is not code-signed, so Windows may ask before it runs. Tell the person, and let them answer. Do not turn off
SmartScreen or an antivirus.

If Galroon is already installed, it can update itself under **Settings → About**, which is better than installing over it.
Otherwise check that it is not running:

```powershell
Get-Process galroon-desktop, galroon-core -ErrorAction SilentlyContinue
```

If something is listed, ask the person to choose **Settings → Core → Stop Core** and close the window. Closing the window
alone leaves Core running. Then install, without questions, for this user only:

```powershell
$app = Join-Path $env:LOCALAPPDATA 'Galroon'
$run = Start-Process -FilePath $installer -ArgumentList '/S', "/D=$app" -Wait -PassThru
if ($run.ExitCode -ne 0) { throw "The installer ended with $($run.ExitCode)" }
(Get-Item (Join-Path $app 'galroon-desktop.exe')).VersionInfo.ProductVersion
```

`/D=` has to come last and takes no quotes. Leave it out only to keep the folder of an earlier installation. Start
`galroon-desktop.exe` from the person's own desktop session. A window opened over SSH is not visible to them.

Continue with [step 3](#3-first-start).

## 2B. Install Core on a NAS or Linux server

Check the machine first. The answer has to be `x86_64`:

```bash
uname -m && docker compose version
```

Set the two folders. `LIBRARY` is the person's answer from step 1, and `BASE` a new folder on a local disk. On a Synology
that is usually `/volume1/docker/galroon`. Do not run this as root: Core is meant to run as an ordinary user, and
everything it writes belongs to that user. Save this as a file and run it with `bash`. It stops at the first thing that is not right:

```bash
set -eu
BASE=/volume1/docker/galroon
LIBRARY=/volume1/Games
stop() { echo "$1" >&2; exit 1; }
[ "$(id -u)" -ne 0 ] || stop 'Run this as an ordinary user, not as root.'
[ -r "$LIBRARY" ] || stop "Cannot read $LIBRARY"
[ -z "$(ls -A "$BASE/data" 2>/dev/null)" ] || stop "$BASE/data already holds a collection. Do not install over it."
docker info >/dev/null || stop 'This user cannot use Docker.'
umask 077
mkdir -p "$BASE/data" "$BASE/core-backups" "$BASE/build"
cd "$BASE/build"

VERSION=$(curl -fsS https://api.github.com/repos/llpgf/galroon/releases/latest | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p')
FILES=https://github.com/llpgf/galroon/releases/download/$VERSION
curl -fLO "$FILES/galroon-nas-x86_64.tar.gz"
curl -fLO "$FILES/SHA256SUMS.txt"
tr -d '\r' < SHA256SUMS.txt | grep ' galroon-nas-x86_64.tar.gz$' | sha256sum -c -
tar -xzf galroon-nas-x86_64.tar.gz
sha256sum -c SHA256SUMS
for f in Dockerfile compose.yaml .dockerignore entrypoint.sh; do
  curl -fLO "https://raw.githubusercontent.com/llpgf/galroon/$VERSION/docker/$f"
done

docker build -t galroon:local .
cp compose.yaml "$BASE/compose.yaml"
cat > "$BASE/.env" <<ENV
GALROON_UID=$(id -u)
GALROON_GID=$(id -g)
GALROON_DATA='$BASE/data'
GALROON_BACKUPS='$BASE/core-backups'
GALROON_LIBRARY='$LIBRARY'
ENV
cd "$BASE" && docker compose up -d
```

Core can only read `LIBRARY` this way. If the person wants it to file games into folders, ask first, then add
`GALROON_LIBRARY_MODE=rw` to `.env` and run `docker compose up -d` again. The folder it files into has to be inside
`LIBRARY` too.

It can be run again after a failure, as long as Core has not started. If this user cannot use Docker, ask before you put
`sudo` in front of the `docker` commands, and only those. Then wait for Core:

```bash
curl --noproxy '*' --fail --retry 20 --retry-delay 3 --retry-all-errors http://127.0.0.1:14800/api/health
```

It answers with `"name":"Galroon"` and the version. If not, read `docker logs galroon`.

**The owner password.** Give the person this command to run themselves on the server. It needs at least 12 characters, and
nothing shows while they type:

```bash
printf 'Owner password: '; read -rs P; echo; printf '%s\n' "$P" | docker exec -i galroon /opt/galroon/entrypoint.sh owner setup --data-dir /data --control-dir /run/galroon/control; unset P
```

It prints `"configured":true`.

**The home network.** Core only answers on the server itself until this is set. Use the server's own address on the home
network. Never open this port to the internet. If the person also wants Galroon away from home, that is a separate
entrance: go through [Galroon outside the home](OUTSIDE.md) with them, and let them enter the codes and sign in.

```bash
docker exec -i galroon /opt/galroon/entrypoint.sh owner network set --address 192.168.1.20 --port 14830 --enable \
  --data-dir /data --control-dir /run/galroon/control
cd /volume1/docker/galroon && docker compose restart   # your BASE
docker exec -i galroon /opt/galroon/entrypoint.sh owner network show --data-dir /data --control-dir /run/galroon/control
```

Now `https://192.168.1.20:14830` opens in a browser on another computer. The certificate is Galroon's own, so the browser
warns the first time. The person can compare its SHA-256 fingerprint with `certificate_sha256` from the last command.

**Games are mounted read-only.** Browsing, matching and searching work, but filing cannot move anything. That is the safe
way to begin. If the person wants Galroon to file their games, explain that, and remove `:ro` from the library line in
`compose.yaml` only when they agree. The container's user then needs write access to that folder, and the folder they
file into has to be inside it.

Later versions install from **Settings → About**. More about this setup is in the [NAS guide](../development/NAS.md)
(Traditional Chinese).

## 3. First start

The person does this part, in the window or the browser. Tell them what comes:

1. **Start a new collection**, or **Restore from backup** if they have one.
2. **Owner password.** Lets browsers and other computers sign in. On their own PC they can choose **Skip for now**.
3. **Add your first folder.** They choose the folder with their games and press **Add and scan**. On a NAS this is the path
   of `LIBRARY`.

Galroon then lists what is in there and matches it with VNDB. That needs the internet and can take a while with a
large folder. What it could not match waits under **Organize → To match**.

## 4. Check

- **Windows:** the version printed in 2A is the one you downloaded, and the window opens.
- **Server:** the health address answers, `docker compose ps` shows `galroon` running, and the page opens from another
  computer.
- **Either:** the first folder is listed under **Sources** and its works appear in **Collection**.

## 5. Let an assistant help (optional)

`galroon-mcp` is an MCP server that lets you read the collection, suggest matches and do what else the person allows. It comes with the Windows
installation. Elsewhere, build it with `cargo build --release -p galroon-mcp`. Galroon has to be running.

1. The person opens **Settings → AI assistants (MCP) → Pair an assistant** and leaves **Start from** on **Suggest**. Do not
   ask for more. They can tick more later.
2. The code works once, for five minutes. The page shows the command, and they run it in their own terminal:

   ```powershell
   & "$env:LOCALAPPDATA\Galroon\galroon-mcp.exe" pair ABCD-1234-EF56
   ```

   For a Core on another machine, use the whole pairing string in quotes: `pair "galroon-pair:v1?…"`.
3. Check it, then register it with whichever client they use:

   ```powershell
   & "$env:LOCALAPPDATA\Galroon\galroon-mcp.exe" check
   claude mcp add galroon -- "$env:LOCALAPPDATA\Galroon\galroon-mcp.exe"
   codex mcp add galroon -- "$env:LOCALAPPDATA\Galroon\galroon-mcp.exe"
   ```

   Claude Desktop, in `claude_desktop_config.json`, with their own user name:

   ```json
   { "mcpServers": { "galroon": { "command": "C:\\Users\\NAME\\AppData\\Local\\Galroon\\galroon-mcp.exe" } } }
   ```

When you help with a folder nobody recognised, use `suggest_match` and say what you based it on. The person confirms it in
Galroon. Leave `match_resource` for when they name the title themselves. All tools and permissions are in
[MCP server](../features/MCP.md).

## 6. Report back

Tell the person:

- which version is where, and that its checksum was right
- where the collection is kept (`%LOCALAPPDATA%\app.galroon.desktop` on Windows, `BASE/data` on a server) and that this folder is what a
  backup protects
- the address to open, if there is one
- what is still theirs to do, such as the password or the first folder
- what you could not check
- that **Settings → Backup & restore** turns on automatic backups

## When it goes wrong

| What you see | What to do |
| --- | --- |
| The checksum differs | Download once more. If it still differs, stop and say so |
| The installer ends with an error | Galroon is probably still running. See 2A |
| The window stays empty | WebView2 is missing, usually on Windows 10 or Server |
| The container restarts over and over | `docker logs galroon`. Usually an ARM processor, a data folder the user cannot write to, or one on a network share |
| Another computer cannot connect | Check `owner network show`, the firewall for port 14830, and that the address is the server's |
| `curl` fails but the browser works | A proxy is in between: use `--noproxy '*'` |
| `pair` says the code is invalid | Codes last five minutes and work once. Ask for a new one |

To remove Galroon, use **Installed apps** in Windows or `docker compose down` on a server. Both leave the collection, as
long as the box about deleting application data stays unticked. Never delete its folder unless the person asks for exactly
that.
