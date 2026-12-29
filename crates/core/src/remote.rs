//! The way in from outside the home: its own listener, its own rules, off until the owner opens it.
//!
//! Something that already has a certificate (Tailscale, a Cloudflare tunnel, a reverse proxy) takes the visitor's
//! HTTPS and hands the request to `127.0.0.1:<port>`. Core cannot tell that from a person sitting at the computer, so
//! the request must never reach the ordinary loopback listener: this one treats every caller as a stranger. It takes
//! no bearer credential at all, asks for the owner password together with a code from the owner's phone, and lets the
//! browser that signed in read and edit the collection but not move files or change Core ([`allowed`]).
//!
//! Settings live beside `network.json` in a file of their own, so an older Core, a restored backup or a copied
//! catalog simply has this way in closed. They are changed over the control socket only, never over HTTP.
use crate::LockExt;
use axum::http::{header, HeaderMap, Method};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    net::{IpAddr, Ipv4Addr},
    path::Path,
    sync::atomic::{AtomicU16, Ordering},
};
type R<T> = Result<T, String>;
const FILE: &str = "remote.json";
pub const DEFAULT_PORT: u16 = 14840;
/// Longer than an evening out, shorter than the 30 days a browser at home gets.
pub const LIFETIME: i64 = 14 * 24 * 60 * 60;
/// Where a visitor whose address is not known is counted; never the address of this computer.
const UNKNOWN: IpAddr = IpAddr::V4(Ipv4Addr::UNSPECIFIED);

/// What stands in front of Core. It decides only which header names the visitor, for slowing down guesses.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Via {
    Tailscale,
    Cloudflare,
    Proxy,
}
impl Via {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "tailscale" => Some(Self::Tailscale),
            "cloudflare" => Some(Self::Cloudflare),
            "proxy" => Some(Self::Proxy),
            _ => None,
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    version: u32,
    enabled: bool,
    hostname: String,
    port: u16,
    via: Via,
}
impl Settings {
    pub fn new(hostname: &str, port: u16, via: Via, enabled: bool) -> R<Self> {
        let settings = Self { version: 1, enabled, hostname: hostname.to_ascii_lowercase(), port, via };
        settings.validate()?;
        Ok(settings)
    }
    fn validate(&self) -> R<()> {
        if self.version != 1 {
            return Err("remote.json: unsupported version (expected 1)".into());
        }
        if self.port == 0 {
            return Err("remote.json: port must be between 1 and 65535".into());
        }
        let host = &self.hostname;
        let public = crate::network::is_dns_name(host)
            && host.contains('.')
            && !host.ends_with(".localhost")
            && !host.ends_with(".local");
        if !public {
            return Err(format!(
                "Use the full name from the web address, such as nas.example.com, not {host:?}"
            ));
        }
        Ok(())
    }
    pub fn enabled(&self) -> bool {
        self.enabled
    }
    fn load(device_dir: &Path) -> R<Option<Self>> {
        let path = device_dir.join(FILE);
        crate::plans::validate_chain(&path)?;
        if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err("remote.json must not be a symbolic link".into());
        }
        let bytes = match fs::read(&path) {
            Ok(v) => v,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("Cannot read remote.json: {e}")),
        };
        let settings: Self =
            serde_json::from_slice(&bytes).map_err(|e| format!("Invalid remote.json: {e}"))?;
        settings.validate()?;
        Ok(Some(settings))
    }
    fn allows_host(&self, value: &str) -> bool {
        let Ok(host) = value.parse::<axum::http::uri::Authority>() else { return false };
        let suffix = &value[host.host().len().min(value.len())..];
        !value.contains('@')
            && host.host().eq_ignore_ascii_case(&self.hostname)
            && (suffix.is_empty()
                || suffix.strip_prefix(':').is_some_and(|p| p.parse::<u16>().is_ok_and(|p| p != 0)))
    }
}
/// The settings in force. Closing works at once, on every request; opening needs the listener, so a restart.
#[derive(Default)]
pub struct Remote {
    settings: std::sync::Mutex<Option<Settings>>,
    /// The port being listened on, 0 while nothing is.
    listening: AtomicU16,
    /// Sign-ins from outside wait for each other here and never hold up one at home.
    pub(crate) gate: Gate,
}
pub(crate) struct Gate(pub std::sync::Arc<tokio::sync::Semaphore>);
impl Default for Gate {
    fn default() -> Self {
        Self(std::sync::Arc::new(tokio::sync::Semaphore::new(1)))
    }
}
impl Remote {
    /// A file that cannot be read leaves this way in closed; the collection still opens at home.
    pub fn load(device_dir: &Path) -> Self {
        let settings = Settings::load(device_dir).unwrap_or_else(|error| {
            crate::diagnostics::record("error", "remote.settings", &error, None);
            None
        });
        Self { settings: std::sync::Mutex::new(settings), ..Self::default() }
    }
    pub fn settings(&self) -> Option<Settings> {
        self.settings.lock_or_recover().clone()
    }
    fn open(&self) -> Option<Settings> {
        self.settings().filter(|s| s.enabled)
    }
    pub(crate) fn save(&self, device_dir: &Path, settings: Settings) -> R<()> {
        settings.validate()?;
        crate::network::write_device_json(device_dir, FILE, &settings)?;
        *self.settings.lock_or_recover() = Some(settings);
        Ok(())
    }
    /// Closes the door first, so nothing gets in even if the file cannot be written.
    pub(crate) fn close(&self, device_dir: &Path) -> R<()> {
        let closed = {
            let mut now = self.settings.lock_or_recover();
            if let Some(settings) = now.as_mut() {
                settings.enabled = false;
            }
            now.clone()
        };
        match closed {
            Some(settings) => crate::network::write_device_json(device_dir, FILE, &settings),
            None => Ok(()),
        }
    }
    pub(crate) fn describe(&self) -> serde_json::Value {
        let settings = self.settings();
        let listening = self.listening.load(Ordering::Relaxed);
        let open = settings.as_ref().is_some_and(|s| s.enabled);
        serde_json::json!({
            "state": match (open, settings.as_ref().is_some_and(|s| s.port == listening)) {
                (false, _) => "closed",
                (true, true) => "open",
                (true, false) => "restart_needed",
            },
            "address": settings.as_ref().map(|s| format!("https://{}/", s.hostname)),
            "forward_to": settings.as_ref().map(|s| format!("http://127.0.0.1:{}", s.port)),
            "settings": settings,
        })
    }
    /// Another program on the port must not keep the collection from opening at home.
    pub(crate) async fn listen(&self) -> Option<tokio::net::TcpListener> {
        let port = self.open()?.port;
        match tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await {
            Ok(listener) => {
                self.listening.store(port, Ordering::Relaxed);
                Some(listener)
            }
            Err(e) => {
                let message = format!("Cannot listen on 127.0.0.1:{port} for access from outside: {e}");
                crate::diagnostics::record("error", "remote.listen", &message, None);
                eprintln!("{message}");
                None
            }
        }
    }
    pub(crate) fn allows_host(&self, host: &str) -> bool {
        self.open().is_some_and(|s| s.allows_host(host))
    }
    /// The visitor's address as told by the program in front. Anything can be written in it by someone who reaches
    /// the port directly, so it only ever slows guesses down; the limit for everyone together does not depend on it.
    pub(crate) fn source(&self, headers: &HeaderMap) -> IpAddr {
        let named = match self.settings().map(|s| s.via) {
            Some(Via::Cloudflare) => headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok()),
            // Each program adds the address it saw at the end; what comes before was sent by the visitor.
            Some(Via::Tailscale | Via::Proxy) => headers
                .get_all("x-forwarded-for")
                .iter()
                .next_back()
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.rsplit(',').next()),
            None => None,
        };
        named
            .and_then(|v| v.trim().parse::<IpAddr>().ok())
            .filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
            .unwrap_or(UNKNOWN)
    }
    #[cfg(test)]
    pub(crate) fn for_test(hostname: &str, via: Via) -> Self {
        let settings = Settings::new(hostname, DEFAULT_PORT, via, true).unwrap();
        Self { settings: std::sync::Mutex::new(Some(settings)), ..Self::default() }
    }
}
/// Only a program that passes requests on writes these. On the ordinary loopback listener they mean that somebody put
/// a tunnel in front of the owner's own way in, which would hand out the rights of a person at the computer.
pub(crate) fn passed_on(headers: &HeaderMap) -> bool {
    ["x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded", "cf-connecting-ip", "cf-ray"]
        .iter()
        .any(|name| headers.contains_key(*name))
}
pub(crate) fn plain_http(headers: &HeaderMap) -> bool {
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.trim().eq_ignore_ascii_case("http"))
}
pub(crate) fn has_bearer(headers: &HeaderMap) -> bool {
    headers
        .get_all(header::AUTHORIZATION)
        .iter()
        .any(|v| v.as_bytes().get(..7).is_some_and(|v| v.eq_ignore_ascii_case(b"bearer ")))
}

/// What a browser that signed in from outside may change. A route that is not here is refused, so a new one stays at
/// home until somebody decides otherwise. Left out on purpose: moving, copying, isolating or restoring files, choosing
/// folders, backups, updates, accounts and services with their keys, and who has access.
const CHANGES: &[&str] = &[
    "/api/access/logout",
    "/api/access/browsers/{id}/revoke",
    "/api/bangumi/apply",
    "/api/bangumi/favourites/check",
    "/api/bangumi/favourites/confirm",
    "/api/bangumi/favourites/link",
    "/api/bangumi/favourites/skip",
    "/api/bangumi/hide",
    "/api/bangumi/link",
    "/api/bangumi/preview",
    "/api/bangumi/vndb",
    "/api/collection/selection",
    "/api/context",
    "/api/custom-tags",
    "/api/custom-tags/assignments",
    "/api/custom-tags/batch",
    "/api/custom-tags/batch/undo",
    "/api/custom-tags/{id}",
    "/api/entities/{id}/field-decisions",
    "/api/entity-tags/{id}",
    "/api/favourites/{id}",
    "/api/issues/{id}",
    "/api/issues/{id}/retry",
    "/api/issues/{id}/scan",
    "/api/issues/{id}/scan-preview",
    "/api/jobs/{id}/{action}",
    "/api/list-covers",
    "/api/list-folders/{id}",
    "/api/list-shelf/{id}",
    "/api/lists/{id}",
    "/api/matching/refresh",
    "/api/matching/start",
    "/api/releases",
    "/api/releases/{id}",
    "/api/releases/{id}/membership",
    "/api/resource-kinds/apply",
    "/api/resources/{id}/bind",
    "/api/resources/{id}/references",
    "/api/resources/{id}/regroup",
    "/api/resources/{id}/regroup/preview",
    "/api/resources/{id}/regroup/preview/page",
    "/api/resources/{id}/suggestions",
    "/api/scans",
    "/api/smart-lists/preview",
    "/api/smart-lists/{id}",
    "/api/smart-lists/{id}/compute",
    "/api/smart-lists/{id}/to-manual",
    "/api/suggestions/batch-confirm",
    "/api/suggestions/{id}/confirm",
    "/api/suggestions/{id}/dismiss",
    "/api/term-names",
    "/api/term-names/fill",
    "/api/translations/batch",
    "/api/translations/batch/cancel",
    "/api/translations/character/{id}",
    "/api/translations/work/{id}",
    "/api/vndb/search",
    "/api/vndb_sync/apply",
    "/api/vndb_sync/hide",
    "/api/vndb_sync/link",
    "/api/vndb_sync/preview",
    "/api/vndb_sync/rating",
    "/api/vns/{id}/relationship-corrections",
    "/api/vns/{id}/relationship-corrections/preview",
    "/api/vns/{id}/relationship-decisions",
    "/api/works",
    "/api/works/progress",
    "/api/works/progress/undo",
    "/api/works/removed",
    "/api/works/removed/forget",
    "/api/works/removed/restore",
    "/api/works/{id}",
    "/api/works/{id}/cover",
    "/api/works/{id}/merge",
    "/api/works/{id}/metadata",
    "/api/works/{id}/metadata/fetch-source",
    "/api/works/{id}/preferred-edition",
    "/api/works/{id}/refresh",
    "/api/works/{id}/split",
];
/// Reads that serve only what is left out above.
const HIDDEN: &[&str] = &[
    "/api/tree",
    "/api/tree/summary",
    "/api/access/assistants",
    "/api/backups",
    "/api/backups/schedule",
    "/api/resources/{id}/acquire-preview",
    "/api/setup/restore/candidates",
];
pub fn allowed(method: &Method, route: &str) -> bool {
    if matches!(*method, Method::GET | Method::HEAD) {
        !HIDDEN.contains(&route)
    } else {
        CHANGES.contains(&route)
    }
}

#[cfg(test)]
#[path = "remote_tests.rs"]
mod tests;
