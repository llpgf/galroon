//! Permission modes for paired desktop credentials, mainly AI assistants connected through galroon-mcp.
//!
//! Core enforces the mode in the access guard, so a client cannot widen it by calling the HTTP API
//! directly. `bypass` keeps full paired-desktop rights; the other modes allow an explicit list of
//! routes. Anything not listed (file operations, deletes, access and device management, updates,
//! backups, connected accounts) needs `bypass`.
use axum::http::Method;
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Mode {
    Read,
    Suggest,
    Auto,
    Bypass,
}

pub const MODES: [&str; 4] = ["read", "suggest", "auto", "bypass"];
/// Default for an AI assistant pairing: it can read and propose matches, the owner confirms them.
pub const ASSISTANT_DEFAULT: &str = "suggest";

impl Mode {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "read" => Some(Self::Read),
            "suggest" => Some(Self::Suggest),
            "auto" => Some(Self::Auto),
            "bypass" => Some(Self::Bypass),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Suggest => "suggest",
            Self::Auto => "auto",
            Self::Bypass => "bypass",
        }
    }
}

/// What the guard needs to decide a request: allowed, denied, or allowed if the JSON body's action is.
#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Deny,
    Body(BodyRule),
}
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum BodyRule {
    ListEdit,
    TagEdit,
}

/// Requests that only read, whatever their method. They change nothing in the collection.
fn reads(method: &Method, route: &str) -> bool {
    matches!(*method, Method::GET | Method::HEAD)
        || (*method == Method::POST
            && matches!(route, "/api/vndb/search" | "/api/smart-lists/preview" | "/api/access/logout"))
}
/// Proposals the owner still has to confirm in the app (match suggestions, file plans awaiting approval).
fn suggests(method: &Method, route: &str) -> bool {
    *method == Method::POST && matches!(route, "/api/resources/{id}/suggestions" | "/api/plans/organize")
}
/// Catalog edits that can be undone in the app and touch no files, devices or accounts.
fn edits(method: &Method, route: &str) -> Decision {
    if *method != Method::POST {
        return Decision::Deny;
    }
    match route {
        "/api/works"
        | "/api/works/{id}"
        | "/api/works/{id}/metadata"
        | "/api/resources/{id}/bind"
        | "/api/custom-tags" => Decision::Allow,
        "/api/lists/{id}" => Decision::Body(BodyRule::ListEdit),
        "/api/custom-tags/{id}" => Decision::Body(BodyRule::TagEdit),
        _ => Decision::Deny,
    }
}
pub fn decide(mode: Mode, method: &Method, route: &str) -> Decision {
    if mode == Mode::Bypass || reads(method, route) {
        return Decision::Allow;
    }
    if mode >= Mode::Suggest && suggests(method, route) {
        return Decision::Allow;
    }
    if mode >= Mode::Auto {
        return edits(method, route);
    }
    Decision::Deny
}
/// List and tag edits share one route for every action; `auto` keeps the ones that remove nothing.
pub fn body_allowed(rule: BodyRule, body: &Value) -> bool {
    match rule {
        BodyRule::ListEdit => body["edit"]["action"].as_str().is_some_and(|a| {
            matches!(a, "create" | "duplicate" | "update" | "add" | "move" | "annotate" | "restore")
        }),
        BodyRule::TagEdit => {
            body["action"].as_str().is_some_and(|a| matches!(a, "rename" | "add" | "restore"))
        }
    }
}
pub fn denied_message(mode: Mode) -> String {
    crate::say::PERMISSION_MODE.with(&[("mode", &mode.as_str())])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const GET: Method = Method::GET;
    #[test]
    fn modes_widen_in_order_and_bypass_allows_everything() {
        let post = Method::POST;
        let delete = Method::DELETE;
        for mode in [Mode::Read, Mode::Suggest, Mode::Auto, Mode::Bypass] {
            assert_eq!(decide(mode, &GET, "/api/works/{id}"), Decision::Allow);
            assert_eq!(decide(mode, &post, "/api/vndb/search"), Decision::Allow);
            assert_eq!(decide(mode, &post, "/api/access/logout"), Decision::Allow);
        }
        assert_eq!(decide(Mode::Read, &post, "/api/resources/{id}/suggestions"), Decision::Deny);
        assert_eq!(decide(Mode::Suggest, &post, "/api/resources/{id}/suggestions"), Decision::Allow);
        assert_eq!(decide(Mode::Suggest, &post, "/api/plans/organize"), Decision::Allow);
        assert_eq!(decide(Mode::Suggest, &post, "/api/works/{id}"), Decision::Deny);
        assert_eq!(decide(Mode::Auto, &post, "/api/works/{id}"), Decision::Allow);
        assert_eq!(decide(Mode::Auto, &post, "/api/resources/{id}/bind"), Decision::Allow);
        assert_eq!(decide(Mode::Auto, &post, "/api/lists/{id}"), Decision::Body(BodyRule::ListEdit));
        for route in [
            "/api/plans/{id}/approve",
            "/api/plans/{id}/execute",
            "/api/quarantine",
            "/api/acquire",
            "/api/roots",
            "/api/roots/{id}/remove",
            "/api/files/missing/clear",
            "/api/metadata/defaults",
            "/api/matching",
            "/api/context/device",
            "/api/scans",
            "/api/works/{id}/merge",
            "/api/works/{id}/split",
            "/api/works/{id}/cover",
            "/api/list-shelf/{id}",
            "/api/list-folders/{id}",
            "/api/list-covers",
            "/api/backups",
            "/api/backups/run",
            "/api/updates/apply",
            "/api/access/pairing",
            "/api/access/devices/{id}/revoke",
            "/api/access/devices/{id}/permission",
            "/api/suggestions/{id}/confirm",
            "/api/suggestions/batch-confirm",
            "/api/vndb_sync/apply",
            "/api/translation/settings",
        ] {
            assert_eq!(decide(Mode::Auto, &post, route), Decision::Deny, "{route}");
            assert_eq!(decide(Mode::Bypass, &post, route), Decision::Allow, "{route}");
        }
        assert_eq!(decide(Mode::Auto, &delete, "/api/backups/{id}"), Decision::Deny);
        assert_eq!(decide(Mode::Auto, &delete, "/api/translations/work/{id}"), Decision::Deny);
        assert_eq!(decide(Mode::Auto, &post, ""), Decision::Deny);
    }
    #[test]
    fn auto_body_actions_never_delete_or_remove() {
        for action in ["create", "add", "move", "annotate", "update", "duplicate", "restore"] {
            assert!(body_allowed(BodyRule::ListEdit, &json!({"edit":{"action":action}})), "{action}");
        }
        for action in ["delete", "remove", "remove_many", "transfer", "unknown"] {
            assert!(!body_allowed(BodyRule::ListEdit, &json!({"edit":{"action":action}})), "{action}");
        }
        assert!(!body_allowed(BodyRule::ListEdit, &json!({"action":"add"})));
        for action in ["rename", "add", "restore"] {
            assert!(body_allowed(BodyRule::TagEdit, &json!({"action":action})), "{action}");
        }
        for action in ["delete", "remove", "merge", "undo"] {
            assert!(!body_allowed(BodyRule::TagEdit, &json!({"action":action})), "{action}");
        }
        assert!(!body_allowed(BodyRule::TagEdit, &json!(null)));
    }
    #[test]
    fn names_round_trip() {
        for name in MODES {
            assert_eq!(Mode::parse(name).unwrap().as_str(), name);
        }
        assert!(Mode::parse("full").is_none());
        assert_eq!(Mode::parse(ASSISTANT_DEFAULT), Some(Mode::Suggest));
    }
}
