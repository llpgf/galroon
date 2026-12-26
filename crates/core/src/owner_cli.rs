//! Unix entry arguments and owner operations. Passwords only enter through stdin.
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    ffi::OsString,
    io::{BufRead, Read},
    path::PathBuf,
};
type R<T> = Result<T, String>;
#[derive(Serialize, Deserialize)]
#[serde(tag = "command", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum OwnerCommand {
    Setup {
        password: String,
    },
    ChangePassword {
        password: String,
    },
    Pair {
        name: String,
        role: String,
    },
    Devices,
    Revoke {
        id: String,
    },
    PairingCodes,
    RevokePairingCode {
        id: String,
    },
    NetworkShow,
    NetworkSet {
        settings: crate::network::NetworkEdit,
    },
    RemoteShow,
    RemoteSet {
        hostname: String,
        via: crate::remote::Via,
        port: u16,
        enabled: Option<bool>,
    },
    RemoteOff,
    SecondFactorStart,
    SecondFactorConfirm {
        code: String,
    },
    Restore {
        from: String,
        #[serde(default)]
        confirm_original_offline: bool,
    },
    Session,
}
pub enum Command {
    Serve { dir: PathBuf, device_dir: PathBuf, control_dir: PathBuf, port: u16 },
    Owner { dir: PathBuf, control_dir: PathBuf, action: OwnerAction },
    Restore { from: PathBuf, to: PathBuf, full: bool, device_dir: Option<PathBuf> },
}
pub struct OwnerAction(OwnerCommand);
const USAGE:&str="Usage: galroon-core serve --data-dir <dir> [--device-dir <dir>] [--control-dir <dir> (default <data-dir>/control)] [--loopback-port <1-65535>] | galroon-core restore --from <backup> --to <new-dir> [--full] [--device-dir <dir>] | galroon-core owner <setup|change-password|pair --name <name> [--role desktop|web]|pairing-codes [revoke <id>]|network show|network set --address <IP> [--port 14830] [--hostname <name>]... [--enable|--disable]|remote show|remote set --hostname <name> [--via tailscale|cloudflare|proxy] [--port 14840] [--enable|--disable]|remote off|second-factor start|second-factor confirm <code>|devices|revoke <id>|restore --from <backup> [--confirm-original-offline]|session> [--data-dir <dir> (default /data)] [--control-dir <dir> (default <data-dir>/control)]";
pub fn parse(args: impl IntoIterator<Item = OsString>) -> R<Command> {
    let mut args = args.into_iter();
    let mode = args.next().ok_or(USAGE)?;
    let mut rest: Vec<OsString> = args.collect();
    let mut dir = None;
    let mut device_dir = None;
    let mut control_dir = None;
    let mut port = None;
    let mut name = None;
    let mut role = None;
    let mut address = None;
    let mut network_port = None;
    let mut via = None;
    let mut hostnames = Vec::new();
    let mut enabled = None;
    let mut from = None;
    let mut to = None;
    let mut full = None;
    let mut confirm_offline = None;
    let mut positional = Vec::new();
    let mut i = 0;
    while i < rest.len() {
        if mode == "owner" {
            match rest[i].to_str() {
                Some("--hostname") => {
                    i += 1;
                    hostnames.push(rest.get(i).and_then(|v| v.to_str()).ok_or(USAGE)?.to_owned());
                    i += 1;
                    continue;
                }
                Some(flag @ ("--enable" | "--disable")) => {
                    if enabled.replace(flag == "--enable").is_some() {
                        return Err(USAGE.into());
                    }
                    i += 1;
                    continue;
                }
                Some("--confirm-original-offline") => {
                    if confirm_offline.replace(true).is_some() {
                        return Err(USAGE.into());
                    }
                    i += 1;
                    continue;
                }
                _ => {}
            }
        }
        if mode == "restore" && rest[i].to_str() == Some("--full") {
            if full.replace(true).is_some() {
                return Err(USAGE.into());
            }
            i += 1;
            continue;
        }
        let slot = match rest[i].to_str() {
            Some("--data-dir") if mode != "restore" => Some(&mut dir),
            Some("--control-dir") if mode != "restore" => Some(&mut control_dir),
            Some("--device-dir") if mode == "serve" || mode == "restore" => Some(&mut device_dir),
            Some("--loopback-port") if mode == "serve" => Some(&mut port),
            Some("--address") if mode == "owner" => Some(&mut address),
            Some("--port") if mode == "owner" => Some(&mut network_port),
            Some("--via") if mode == "owner" => Some(&mut via),
            Some("--name") if mode == "owner" => Some(&mut name),
            Some("--role") if mode == "owner" => Some(&mut role),
            Some("--from") if mode == "owner" || mode == "restore" => Some(&mut from),
            Some("--to") if mode == "restore" => Some(&mut to),
            _ => None,
        };
        if let Some(slot) = slot {
            if slot.is_some() || i + 1 == rest.len() {
                return Err(USAGE.into());
            }
            *slot = Some(std::mem::take(&mut rest[i + 1]));
            i += 2;
        } else {
            if rest[i].to_str().is_some_and(|v| v.starts_with('-')) {
                return Err(USAGE.into());
            }
            positional.push(std::mem::take(&mut rest[i]));
            i += 1;
        }
    }
    if mode == "serve" {
        if !positional.is_empty() {
            return Err(USAGE.into());
        }
        let dir = PathBuf::from(dir.ok_or(USAGE)?);
        let device_dir = device_dir.map(PathBuf::from).unwrap_or_else(|| dir.clone());
        let port = match port {
            Some(v) => v
                .to_str()
                .and_then(|s| s.parse::<u16>().ok())
                .filter(|p| *p != 0)
                .ok_or("Loopback port must be between 1 and 65535")?,
            None => 14800,
        };
        let control_dir = control_dir.map(PathBuf::from).unwrap_or_else(|| dir.join("control"));
        return Ok(Command::Serve { dir, device_dir, control_dir, port });
    }
    if mode == "restore" {
        if !positional.is_empty() {
            return Err(USAGE.into());
        }
        let from = PathBuf::from(from.ok_or(USAGE)?);
        let to = PathBuf::from(to.ok_or(USAGE)?);
        return Ok(Command::Restore {
            from,
            to,
            full: full.unwrap_or(false),
            device_dir: device_dir.map(PathBuf::from),
        });
    }
    if mode != "owner" {
        return Err(USAGE.into());
    }
    let verb = positional.first().and_then(|v| v.to_str()).ok_or(USAGE)?;
    if verb != "pair" && (name.is_some() || role.is_some()) {
        return Err(USAGE.into());
    }
    if verb != "restore" && (from.is_some() || confirm_offline.is_some()) {
        return Err(USAGE.into());
    }
    let sets = |what: &str| verb == what && positional.get(1).is_some_and(|v| v == "set");
    if !sets("network") && address.is_some()
        || !sets("remote") && via.is_some()
        || !(sets("network") || sets("remote"))
            && (network_port.is_some() || !hostnames.is_empty() || enabled.is_some())
    {
        return Err(USAGE.into());
    }
    let listen_port = |default: u16| match &network_port {
        Some(v) => {
            v.to_str().and_then(|v| v.parse::<u16>().ok()).filter(|v| *v != 0).ok_or("Invalid network port")
        }
        None => Ok(default),
    };
    let action = match (verb, positional.len()) {
        ("setup", 1) => OwnerCommand::Setup { password: String::new() },
        ("change-password", 1) => OwnerCommand::ChangePassword { password: String::new() },
        ("devices", 1) => OwnerCommand::Devices,
        ("session", 1) => OwnerCommand::Session,
        ("revoke", 2) => {
            OwnerCommand::Revoke { id: positional[1].to_str().ok_or("Invalid device id")?.into() }
        }
        ("pair", 1) => {
            let name = name.and_then(|n| n.into_string().ok()).ok_or("Pair requires --name")?;
            let role = match role {
                Some(r) => r.into_string().map_err(|_| "Invalid role")?,
                None => "desktop".into(),
            };
            if !matches!(role.as_str(), "desktop" | "web") {
                return Err("Role must be desktop or web".into());
            }
            OwnerCommand::Pair { name, role }
        }
        ("pairing-codes", 1) => OwnerCommand::PairingCodes,
        ("pairing-codes", 3) if positional[1] == "revoke" => OwnerCommand::RevokePairingCode {
            id: positional[2].to_str().ok_or("Invalid pairing code id")?.into(),
        },
        ("network", 2) if positional[1] == "show" => OwnerCommand::NetworkShow,
        ("network", 2) if positional[1] == "set" => {
            let address = address
                .and_then(|v| v.into_string().ok())
                .ok_or("Network set requires --address")?
                .parse()
                .map_err(|_| "Invalid IP address")?;
            let port = listen_port(14830)?;
            OwnerCommand::NetworkSet {
                settings: crate::network::NetworkEdit { address, port, hostnames, enabled },
            }
        }
        ("remote", 2) if positional[1] == "show" => OwnerCommand::RemoteShow,
        ("remote", 2) if positional[1] == "off" => OwnerCommand::RemoteOff,
        ("remote", 2) if positional[1] == "set" => {
            let [hostname] = hostnames.as_slice() else {
                return Err("Remote set requires one --hostname, the name in the web address".into());
            };
            let via = match &via {
                Some(v) => v
                    .to_str()
                    .and_then(crate::remote::Via::parse)
                    .ok_or("--via must be tailscale, cloudflare or proxy")?,
                None => crate::remote::Via::Tailscale,
            };
            let port = listen_port(crate::remote::DEFAULT_PORT)?;
            OwnerCommand::RemoteSet { hostname: hostname.clone(), via, port, enabled }
        }
        ("second-factor", 2) if positional[1] == "start" => OwnerCommand::SecondFactorStart,
        ("second-factor", 3) if positional[1] == "confirm" => {
            OwnerCommand::SecondFactorConfirm { code: positional[2].to_str().ok_or("Invalid code")?.into() }
        }
        ("restore", 1) => {
            let from = from
                .and_then(|v| v.into_string().ok())
                .filter(|s| !s.is_empty())
                .ok_or("Restore requires --from")?;
            OwnerCommand::Restore { from, confirm_original_offline: confirm_offline.unwrap_or(false) }
        }
        _ => return Err(USAGE.into()),
    };
    let dir = dir.map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/data"));
    let control_dir = control_dir.map(PathBuf::from).unwrap_or_else(|| dir.join("control"));
    Ok(Command::Owner { dir, control_dir, action: OwnerAction(action) })
}
fn action_line(action: OwnerAction, input: &mut impl BufRead) -> R<String> {
    let mut command = action.0;
    if let OwnerCommand::Setup { password } | OwnerCommand::ChangePassword { password } = &mut command {
        let mut bytes = Vec::new();
        input.take(1027).read_until(b'\n', &mut bytes).map_err(|_| "Could not read password from stdin")?;
        if bytes.last() == Some(&b'\n') {
            bytes.pop();
            if bytes.last() == Some(&b'\r') {
                bytes.pop();
            }
        }
        if bytes.len() > 1024 {
            return Err("Password exceeds 1024 bytes".into());
        }
        *password = String::from_utf8(bytes).map_err(|_| "Password must be UTF-8")?;
    }
    if matches!(command, OwnerCommand::Session) {
        return Ok("session".into());
    }
    serde_json::to_string(&command).map_err(|_| "Could not encode owner command".into())
}
pub async fn run(command: Command) -> R<i32> {
    match command {
        Command::Serve { dir, device_dir, control_dir, port } => {
            match crate::unix_core::run(dir, device_dir, control_dir, port).await? {
                crate::unix_core::ExitAction::Normal => Ok(0),
                crate::unix_core::ExitAction::UpdateRestart => Ok(crate::updates::UPDATE_EXIT_CODE),
            }
        }
        Command::Restore { from, to, full, device_dir } => {
            let value = tokio::task::spawn_blocking(move || {
                crate::backup::restore_offline(&from, &to, full, device_dir.as_deref())
            })
            .await
            .map_err(|_| "Offline restore failed")??;
            println!("{value}");
            Ok(0)
        }
        Command::Owner { control_dir, action, .. } => {
            let is_restore = matches!(action.0, OwnerCommand::Restore { .. });
            let is_new_phone = matches!(action.0, OwnerCommand::SecondFactorStart);
            let line = action_line(action, &mut std::io::stdin().lock())?;
            let value = crate::unix_core::request_with_timeout(
                &control_dir,
                &line,
                std::time::Duration::from_secs(if is_restore { 600 } else { 5 }),
            )
            .await?;
            if let (true, Some(key), Some(address)) =
                (is_new_phone, value["key"].as_str(), value["address"].as_str())
            {
                println!("{}", crate::second_factor::terminal_picture(address)?);
                println!("Scan this with an authenticator app, or type the key into it: {key}");
                println!("Then: owner second-factor confirm <the 6 digits it shows>");
                return Ok(0);
            }
            // Owner results (including session tokens and pairing codes) go only to stdout.
            println!("{value}");
            Ok(0)
        }
    }
}
pub(crate) async fn execute(app: &crate::App, command: OwnerCommand) -> R<Value> {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::AUTHORIZATION,
        format!("Bearer {}", app.token).parse().map_err(|_| "Invalid owner identity")?,
    );
    // Reuse the existing owner handlers, without sending secrets through HTTP or diagnostics.
    match command {
        OwnerCommand::Setup { password } => {
            let db = app.db.clone();
            tokio::task::spawn_blocking(move || crate::access::setup(&db, &password, false))
                .await
                .map_err(|_| "Owner setup failed")??;
            Ok(json!({"configured":true}))
        }
        OwnerCommand::ChangePassword { password } => {
            let db = app.db.clone();
            tokio::task::spawn_blocking(move || crate::access::setup(&db, &password, true))
                .await
                .map_err(|_| "Owner password change failed")??;
            Ok(json!({"changed":true,"sessions_revoked":true}))
        }
        OwnerCommand::Pair { name, role } => {
            if !matches!(role.as_str(), "desktop" | "web") {
                return Err("Role must be desktop or web".into());
            }
            crate::access::pairing(State(app.clone()), headers, Json(json!({"name":name,"role":role})))
                .await
                .map(|Json(v)| v)
                .map_err(|e| e.0)
        }
        OwnerCommand::Devices => {
            crate::access::devices(State(app.clone()), headers).await.map(|Json(v)| v).map_err(|e| e.0)
        }
        OwnerCommand::Revoke { id } => crate::access::revoke(State(app.clone()), headers, Path(id))
            .await
            .map(|Json(v)| v)
            .map_err(|e| e.0),
        OwnerCommand::PairingCodes => {
            crate::access::pairing_codes(State(app.clone()), headers).await.map(|Json(v)| v).map_err(|e| e.0)
        }
        OwnerCommand::RevokePairingCode { id } => {
            crate::access::revoke_pairing_code(State(app.clone()), headers, Path(id))
                .await
                .map(|Json(v)| v)
                .map_err(|e| e.0)
        }
        OwnerCommand::NetworkShow => {
            crate::access::network_show(State(app.clone()), headers).await.map(|Json(v)| v).map_err(|e| e.0)
        }
        OwnerCommand::NetworkSet { settings } => {
            crate::access::network_set(State(app.clone()), headers, Json(settings))
                .await
                .map(|Json(v)| v)
                .map_err(|e| e.0)
        }
        OwnerCommand::RemoteShow => remote_state(app),
        OwnerCommand::RemoteSet { hostname, via, port, enabled } => {
            let before = app.remote.settings();
            let enabled = enabled.unwrap_or_else(|| before.is_some_and(|s| s.enabled()));
            if enabled && !crate::second_factor::configured(&app.db.read())? {
                return Err(crate::say::SECOND_FACTOR_NEEDED.into());
            }
            let settings = crate::remote::Settings::new(&hostname, port, via, enabled)?;
            app.remote.save(&app.device_dir, settings)?;
            remote_state(app)
        }
        OwnerCommand::RemoteOff => {
            let closed = app.remote.close(&app.device_dir);
            app.db
                .lock()
                .map_err(|e| e.to_string())?
                .execute("UPDATE sessions SET revoked=1 WHERE role=?1", [crate::access::REMOTE_ROLE])
                .map_err(|e| e.to_string())?;
            closed?;
            remote_state(app)
        }
        OwnerCommand::SecondFactorStart => {
            let key = crate::second_factor::start(&*app.db.lock().map_err(|e| e.to_string())?)?;
            Ok(json!({"key":key,"address":crate::second_factor::address(&key)}))
        }
        OwnerCommand::SecondFactorConfirm { code } => {
            let mut c = app.db.lock().map_err(|e| e.to_string())?;
            crate::second_factor::confirm(&mut c, &code, crate::db::now())?;
            Ok(json!({"confirmed":true}))
        }
        OwnerCommand::Restore { from, confirm_original_offline } => {
            let app = app.clone();
            tokio::task::spawn_blocking(move || {
                if !crate::backup::is_fresh_core(&app.db)? {
                    return Err(crate::say::CORE_NOT_FRESH.into());
                }
                let path = std::path::Path::new(&from);
                let manifest = crate::backup::inspect(path)?;
                crate::backup::perform_first_run_restore(
                    &app,
                    path,
                    &manifest.sha256,
                    confirm_original_offline,
                )
                .map_err(|e| {
                    if e == "CORE_NOT_FRESH" {
                        crate::say::CORE_NOT_FRESH.into()
                    } else {
                        e
                    }
                })
            })
            .await
            .map_err(|_| "Owner restore failed")?
        }
        OwnerCommand::Session => Err("Use the session control command".into()),
    }
}
/// Everything the owner has to look at to know whether the collection can be reached from outside.
fn remote_state(app: &crate::App) -> R<Value> {
    let c = app.db.read();
    let mut value = app.remote.describe();
    value["second_factor"] = json!(crate::second_factor::configured(&c)?);
    value["signed_in"] = c
        .query_row(
            "SELECT count(*) FROM sessions WHERE role=?1 AND revoked=0 AND expires>?2",
            rusqlite::params![crate::access::REMOTE_ROLE, crate::db::now()],
            |r| r.get::<_, i64>(0),
        )
        .map_err(|e| e.to_string())?
        .into();
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn parsed(args: &[&str]) -> R<Command> {
        parse(args.iter().map(OsString::from))
    }
    fn line(args: &[&str], stdin: &str) -> String {
        let Command::Owner { action, .. } = parsed(args).unwrap() else { panic!("owner expected") };
        action_line(action, &mut std::io::Cursor::new(stdin)).unwrap()
    }
    #[test]
    fn serve_arguments_and_owner_scope() {
        let Command::Serve { dir, device_dir, control_dir, port } =
            parsed(&["serve", "--data-dir", "collection"]).unwrap()
        else {
            panic!()
        };
        assert_eq!(dir, PathBuf::from("collection"));
        assert_eq!(device_dir, dir);
        assert_eq!(control_dir, dir.join("control"));
        assert_eq!(port, 14800);
        let Command::Serve { device_dir, port, .. } = parsed(&[
            "serve",
            "--data-dir",
            "collection",
            "--device-dir",
            "device",
            "--loopback-port",
            "14801",
        ])
        .unwrap() else {
            panic!()
        };
        assert_eq!(device_dir, PathBuf::from("device"));
        assert_eq!(port, 14801);
        for args in [
            vec!["serve", "--data-dir", "d", "--loopback-port", "0"],
            vec!["serve", "--data-dir", "d", "--loopback-port", "65536"],
            vec!["owner", "pair", "--name", "n", "--role", "owner"],
            vec!["owner", "setup", "password-in-argv"],
            vec!["owner", "setup", "--password", "secret"],
            vec!["owner", "change-password", "password-in-argv"],
            vec!["owner", "change-password", "--password", "secret"],
            vec!["owner", "pair", "--name", "n", "--role", "web_owner"],
            vec!["owner", "session", "--name", "n"],
            vec!["restore"],
            vec!["serve"],
        ] {
            assert!(parsed(&args).is_err(), "{args:?}");
        }
        let Command::Owner { dir, control_dir, .. } = parsed(&["owner", "session"]).unwrap() else {
            panic!()
        };
        assert_eq!(dir, PathBuf::from("/data"));
        assert_eq!(control_dir, dir.join("control"));
        let Command::Owner { dir, control_dir, .. } =
            parsed(&["owner", "--data-dir", "custom", "session"]).unwrap()
        else {
            panic!()
        };
        assert_eq!(dir, PathBuf::from("custom"));
        assert_eq!(control_dir, dir.join("control"));
    }
    #[test]
    fn control_directory_arguments_for_serve_and_every_owner_command() {
        let Command::Serve { dir, control_dir, .. } =
            parsed(&["serve", "--control-dir", "runtime", "--data-dir", "collection"]).unwrap()
        else {
            panic!()
        };
        assert_eq!(dir, PathBuf::from("collection"));
        assert_eq!(control_dir, PathBuf::from("runtime"));
        for verb in [
            vec!["setup"],
            vec!["change-password"],
            vec!["pair", "--name", "desktop"],
            vec!["devices"],
            vec!["revoke", "device-id"],
            vec!["session"],
        ] {
            let mut args = vec!["owner", "--control-dir", "runtime"];
            args.extend(verb);
            args.extend(["--data-dir", "collection"]);
            let Command::Owner { dir, control_dir, .. } = parsed(&args).unwrap() else { panic!() };
            assert_eq!(dir, PathBuf::from("collection"));
            assert_eq!(control_dir, PathBuf::from("runtime"));
        }
        for args in [
            vec!["serve", "--data-dir", "d", "--control-dir"],
            vec!["owner", "session", "--control-dir"],
            vec!["serve", "--data-dir", "d", "--control-dir", "a", "--control-dir", "b"],
            vec!["owner", "session", "--control-dir", "a", "--control-dir", "b"],
        ] {
            assert!(parsed(&args).is_err(), "{args:?}");
        }
    }
    #[test]
    fn setup_reads_password_only_from_bounded_stdin() {
        let value: Value =
            serde_json::from_str(&line(&["owner", "setup"], " leading spaces stay \r\n")).unwrap();
        assert_eq!(value["password"], " leading spaces stay ");
        assert_eq!(line(&["owner", "session"], "ignored"), "session");
        let Command::Owner { action, .. } = parsed(&["owner", "setup"]).unwrap() else { panic!() };
        assert!(action_line(action, &mut std::io::Cursor::new("p".repeat(1025))).is_err());
    }
    #[test]
    fn change_password_reads_bounded_stdin() {
        let value: Value =
            serde_json::from_str(&line(&["owner", "change-password"], " replacement password \r\n")).unwrap();
        assert_eq!(value["password"], " replacement password ");
        let Command::Owner { action, .. } = parsed(&["owner", "change-password"]).unwrap() else { panic!() };
        assert!(action_line(action, &mut std::io::Cursor::new("p".repeat(1025))).is_err());
    }
    #[tokio::test]
    async fn change_password_revokes_every_session_and_new_password_works() {
        let t = tempfile::tempdir().unwrap();
        let a = crate::initialize(t.path().join("data")).unwrap();
        let old = "Original CLI owner password";
        let new = "Replacement CLI owner password";
        crate::access::setup(&a.db, old, false).unwrap();
        let login = crate::access::web_login(State(a.clone()), Json(json!({"password":old})))
            .await
            .map_err(|e| e.0)
            .unwrap();
        let cookie = login.headers()["set-cookie"].to_str().unwrap().split(';').next().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, cookie.parse().unwrap());
        assert_eq!(crate::access::authenticate(&a, &headers).unwrap().role, "web_owner");
        crate::access::paired_web(State(a.clone())).await.map_err(|e| e.0).unwrap();
        let code =
            execute(&a, OwnerCommand::Pair { name: "Desktop".into(), role: "desktop".into() }).await.unwrap();
        crate::access::pair(State(a.clone()), Json(json!({"code":code["code"]})))
            .await
            .map_err(|e| e.0)
            .unwrap();
        execute(&a, OwnerCommand::Pair { name: "Pending".into(), role: "web".into() }).await.unwrap();
        let command: OwnerCommand = serde_json::from_str(&line(&["owner", "change-password"], new)).unwrap();
        assert_eq!(execute(&a, command).await.unwrap(), json!({"changed":true,"sessions_revoked":true}));
        assert!(crate::access::authenticate(&a, &headers).is_err());
        {
            let c = a.db.lock().unwrap();
            assert_eq!(
                c.query_row("SELECT count(*) FROM sessions WHERE revoked=1", [], |r| r.get::<_, i64>(0))
                    .unwrap(),
                3
            );
            assert_eq!(
                c.query_row("SELECT count(*) FROM pairing_codes", [], |r| r.get::<_, i64>(0)).unwrap(),
                0
            );
        }
        assert!(crate::access::web_login(State(a.clone()), Json(json!({"password":old}))).await.is_err());
        let response =
            crate::access::web_login(State(a), Json(json!({"password":new}))).await.map_err(|e| e.0).unwrap();
        assert_eq!(response.status(), 200);
    }
    #[tokio::test]
    async fn setup_pair_redeem_devices_revoke_use_existing_access_logic() {
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("data")).unwrap();
        let setup: OwnerCommand =
            serde_json::from_str(&line(&["owner", "setup"], "fixture owner password\n")).unwrap();
        assert_eq!(execute(&app, setup).await.unwrap()["configured"], true);
        let pairing: OwnerCommand = serde_json::from_str(&line(
            &["owner", "pair", "--name", "Desktop fixture", "--role", "desktop"],
            "",
        ))
        .unwrap();
        let code = execute(&app, pairing).await.unwrap();
        let response = crate::access::pair(State(app.clone()), Json(json!({"code":code["code"]})))
            .await
            .map_err(|e| e.0)
            .unwrap();
        let bytes = axum::body::to_bytes(response.into_body(), 4096).await.unwrap();
        let paired: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(paired["role"], "desktop");
        assert!(crate::access::pair(State(app.clone()), Json(json!({"code":code["code"]}))).await.is_err());
        let devices = execute(&app, OwnerCommand::Devices).await.unwrap();
        assert_eq!(devices[0]["id"], paired["id"]);
        assert_eq!(devices[0]["name"], "Desktop fixture");
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {}", paired["token"].as_str().unwrap()).parse().unwrap(),
        );
        assert!(crate::access::authenticate(&app, &headers).is_ok());
        execute(&app, OwnerCommand::Revoke { id: paired["id"].as_str().unwrap().into() }).await.unwrap();
        assert!(crate::access::authenticate(&app, &headers).is_err());
    }
}

#[cfg(test)]
mod pairing_network_tests {
    use super::*;
    async fn command(app: &crate::App, args: &[&str]) -> R<Value> {
        let Command::Owner { action, .. } = parse(args.iter().map(OsString::from))? else { panic!() };
        let line = action_line(action, &mut std::io::Cursor::new(""))?;
        execute(app, serde_json::from_str(&line).unwrap()).await
    }
    #[tokio::test]
    async fn web_pair_network_settings_and_pending_code_revoke() {
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("data")).unwrap();
        crate::access::setup(&app.db, "Owner CLI fixture password", false).unwrap();
        let shown = command(&app, &["owner", "network", "show"]).await.unwrap();
        assert_eq!(shown["status"], "not configured");
        assert!(shown.get("spki_fingerprint").is_none());
        let path = app.device_dir.join("network.json");
        assert!(command(&app, &["owner", "network", "set", "--address", "8.8.8.8", "--enable"])
            .await
            .is_err());
        assert!(!path.exists());
        let result = command(
            &app,
            &[
                "owner",
                "network",
                "set",
                "--address",
                "192.168.1.20",
                "--hostname",
                "nas.local",
                "--hostname",
                "nas",
                "--enable",
            ],
        )
        .await
        .unwrap();
        assert_eq!(result["restart_required"], true);
        assert!(result["message"].as_str().unwrap().contains("Core restart"));
        assert!(app.network.is_none());
        let before = std::fs::read(&path).unwrap();
        assert!(command(&app, &["owner", "network", "set", "--address", "127.0.0.1"]).await.is_err());
        assert_eq!(std::fs::read(&path).unwrap(), before);
        // An open file continues to read the old inode after the replacement, proving rename rather than truncation.
        let mut old = std::fs::File::open(&path).unwrap();
        command(&app, &["owner", "network", "set", "--address", "192.168.1.21", "--port", "14831"])
            .await
            .unwrap();
        let mut old_bytes = Vec::new();
        old.read_to_end(&mut old_bytes).unwrap();
        assert_eq!(old_bytes, before);
        assert_ne!(std::fs::read(&path).unwrap(), before);
        assert!(!std::fs::read_dir(&app.device_dir).unwrap().any(|e| e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .ends_with(".tmp")));
        for role in ["web", "desktop"] {
            let code =
                command(&app, &["owner", "pair", "--name", "CLI fixture", "--role", role]).await.unwrap();
            assert_eq!(code["role"], role);
            let pairing =
                crate::pairing::parse_pairing_string(code["pairing_string"].as_str().unwrap()).unwrap();
            assert_eq!(pairing.host, "192.168.1.21");
            assert_eq!(pairing.port, 14831);
            let shown = command(&app, &["owner", "network", "show"]).await.unwrap();
            assert_eq!(shown["spki_fingerprint"], pairing.fingerprint);
            assert_eq!(shown["certificate_sha256"], code["certificate_sha256"]);
            assert_eq!(shown["settings"]["enabled"], true);
            let list = command(&app, &["owner", "pairing-codes"]).await.unwrap();
            assert_eq!(list[0]["id"], code["id"]);
            assert!(list[0].get("code").is_none());
            assert!(list[0].get("hash").is_none());
            command(&app, &["owner", "pairing-codes", "revoke", code["id"].as_str().unwrap()]).await.unwrap();
            assert_eq!(command(&app, &["owner", "pairing-codes"]).await.unwrap(), json!([]));
        }
        command(&app, &["owner", "network", "set", "--address", "192.168.1.21", "--disable"]).await.unwrap();
        let code =
            command(&app, &["owner", "pair", "--name", "Disabled LAN", "--role", "web"]).await.unwrap();
        assert!(code.get("pairing_string").is_none());
        assert!(code.get("certificate_sha256").is_none());
        let shown = command(&app, &["owner", "network", "show"]).await.unwrap();
        assert_eq!(shown["settings"]["enabled"], false);
        assert!(shown["spki_fingerprint"].is_string());
    }
    #[test]
    fn invalid_network_cli_shapes_are_rejected() {
        for args in [
            vec!["owner", "network", "set"],
            vec!["owner", "network", "set", "--address", "not-ip"],
            vec!["owner", "network", "set", "--address", "192.168.1.1", "--enable", "--disable"],
            vec!["owner", "network", "show", "--enable"],
            vec!["owner", "pairing-codes", "revoke"],
            vec!["owner", "pairing-codes", "--hostname", "nas"],
        ] {
            assert!(parse(args.iter().map(OsString::from)).is_err(), "{args:?}");
        }
    }
    #[test]
    fn restore_cli_parses_online_and_offline_modes_and_rejects_bad_flags() {
        let Command::Owner { action, .. } = parse(
            ["owner", "restore", "--from", "/backups/b1", "--confirm-original-offline"]
                .iter()
                .map(OsString::from),
        )
        .unwrap() else {
            panic!()
        };
        let encoded = action_line(action, &mut std::io::Cursor::new("")).unwrap();
        let v: Value = serde_json::from_str(&encoded).unwrap();
        assert_eq!(v, json!({"command":"restore","from":"/backups/b1","confirm_original_offline":true}));
        let Command::Owner { action, .. } =
            parse(["owner", "restore", "--from", "/backups/b1"].iter().map(OsString::from)).unwrap()
        else {
            panic!()
        };
        let v: Value =
            serde_json::from_str(&action_line(action, &mut std::io::Cursor::new("")).unwrap()).unwrap();
        assert_eq!(v, json!({"command":"restore","from":"/backups/b1","confirm_original_offline":false}));
        let Command::Restore { from, to, full, device_dir } = parse(
            ["restore", "--from", "/bk", "--to", "/new", "--full", "--device-dir", "/dev"]
                .iter()
                .map(OsString::from),
        )
        .unwrap() else {
            panic!()
        };
        assert_eq!(from, PathBuf::from("/bk"));
        assert_eq!(to, PathBuf::from("/new"));
        assert!(full);
        assert_eq!(device_dir, Some(PathBuf::from("/dev")));
        let Command::Restore { full, device_dir, .. } =
            parse(["restore", "--from", "/bk", "--to", "/new"].iter().map(OsString::from)).unwrap()
        else {
            panic!()
        };
        assert!(!full);
        assert!(device_dir.is_none());
        for bad in [
            vec!["restore"],
            vec!["restore", "--from", "/bk"],
            vec!["restore", "--to", "/new"],
            vec!["restore", "--from", "/bk", "--to", "/new", "--full", "--full"],
            vec!["restore", "--from", "/bk", "--to", "/new", "--data-dir", "/d"],
            vec!["owner", "restore"],
            vec![
                "owner",
                "restore",
                "--from",
                "/bk",
                "--confirm-original-offline",
                "--confirm-original-offline",
            ],
            vec!["owner", "session", "--from", "/bk"],
            vec!["owner", "devices", "--confirm-original-offline"],
        ] {
            assert!(parse(bad.iter().map(OsString::from)).is_err(), "{bad:?}");
        }
    }
    #[tokio::test]
    async fn offline_restore_cli_runs_portable_and_full() {
        let t = tempfile::tempdir().unwrap();
        let src = crate::initialize(t.path().join("src")).unwrap();
        src.db
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO works(id,title,original_title) VALUES('w1','Offline CLI','Offline CLI')",
                [],
            )
            .unwrap();
        let bk_dir = t.path().join("bk");
        std::fs::create_dir(&bk_dir).unwrap();
        let bk = crate::backup::export_with(
            &src.db,
            &bk_dir,
            Some(&src.device_dir),
            crate::backup::Options {
                mode: crate::backup::Mode::Full,
                origin: crate::backup::Origin::Manual,
                artwork: true,
            },
        )
        .unwrap();
        let out_port = t.path().join("out-port");
        let cmd = parse([
            OsString::from("restore"),
            "--from".into(),
            bk.clone().into(),
            "--to".into(),
            out_port.clone().into(),
        ])
        .unwrap();
        run(cmd).await.unwrap();
        assert!(out_port.join("library.sqlite").exists());
        assert!(!out_port.join("device.json").exists());
        let out_full = t.path().join("out-full");
        let cmd = parse([
            OsString::from("restore"),
            "--from".into(),
            bk.into(),
            "--to".into(),
            out_full.clone().into(),
            "--full".into(),
        ])
        .unwrap();
        run(cmd).await.unwrap();
        assert!(out_full.join("library.sqlite").exists());
        assert_eq!(crate::context::device(&out_full).unwrap().id, src.device.id);
    }
}
