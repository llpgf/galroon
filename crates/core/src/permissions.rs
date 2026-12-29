//! Permission modes for paired desktop credentials, mainly AI assistants connected through galroon-mcp.
//!
//! Core enforces them in the access guard, so a client cannot widen its own by calling the HTTP API
//! directly. `bypass` keeps full paired-desktop rights. Every other mode is a set of scopes, each an
//! explicit list of routes: `read`, `suggest` and `auto` are ready-made sets, and `custom` is the one the
//! owner ticked. Anything no scope names (file operations, deletes, access and device management, updates,
//! backups, connected accounts) needs `bypass`.
use axum::http::Method;
use serde_json::Value;

/// One thing the owner can allow by itself. The order is the order of `NAMES`, which is what gets stored.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    /// Match suggestions the owner confirms.
    Suggest,
    /// Organize plans the owner approves; files are read, not moved.
    Plans,
    /// Assign files to a work, adding the work if needed.
    Match,
    /// Play status, heart and notes.
    Progress,
    /// Titles, dates and the other facts about a work.
    Metadata,
    Lists,
    Tags,
    /// The owner's own score, which account sync may send to VNDB.
    Ratings,
    /// Favourite characters, people and companies, which account sync may send to Bangumi.
    Favourites,
    /// What a file is: the game, a patch, a soundtrack...
    Kinds,
    /// Set an issue aside, reopen it or look for a match again.
    Issues,
}
const ALL: [(Scope, &str); 11] = [
    (Scope::Suggest, "suggest"),
    (Scope::Plans, "plans"),
    (Scope::Match, "match"),
    (Scope::Progress, "progress"),
    (Scope::Metadata, "metadata"),
    (Scope::Lists, "lists"),
    (Scope::Tags, "tags"),
    (Scope::Ratings, "ratings"),
    (Scope::Favourites, "favourites"),
    (Scope::Kinds, "kinds"),
    (Scope::Issues, "issues"),
];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Scopes(u16);
impl Scopes {
    const fn of(scopes: &[Scope]) -> Self {
        let (mut bits, mut at) = (0, 0);
        while at < scopes.len() {
            bits |= 1 << scopes[at] as u16;
            at += 1;
        }
        Self(bits)
    }
    fn has(self, scope: Scope) -> bool {
        self.0 & (1 << scope as u16) != 0
    }
    pub fn names(self) -> Vec<&'static str> {
        ALL.iter().filter(|(scope, _)| self.has(*scope)).map(|(_, name)| *name).collect()
    }
    /// A name nobody knows is an error, so a typo never looks like a permission that was granted.
    pub fn parse<'a>(names: impl IntoIterator<Item = &'a str>) -> Option<Self> {
        names.into_iter().try_fold(Self::default(), |found, wanted| {
            let (scope, _) = ALL.iter().find(|(_, name)| *name == wanted)?;
            Some(Self(found.0 | Self::of(&[*scope]).0))
        })
    }
}

const SUGGEST: Scopes = Scopes::of(&[Scope::Suggest, Scope::Plans]);
const AUTO: Scopes = Scopes::of(&[
    Scope::Suggest,
    Scope::Plans,
    Scope::Match,
    Scope::Progress,
    Scope::Metadata,
    Scope::Lists,
    Scope::Tags,
]);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Read,
    Suggest,
    Auto,
    Bypass,
    /// What the owner ticked one by one.
    Custom(Scopes),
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
    /// Ticked scopes. A set that one of the modes already stands for is that mode.
    pub fn custom(scopes: Scopes) -> Self {
        match scopes {
            Scopes(0) => Self::Read,
            SUGGEST => Self::Suggest,
            AUTO => Self::Auto,
            other => Self::Custom(other),
        }
    }
    /// As stored: a custom set keeps `read` in the mode column, which is all that is left of it if the set
    /// cannot be understood.
    pub fn stored(mode: &str, scopes: Option<&str>) -> Self {
        let mode = Self::parse(mode).unwrap_or(Self::Read);
        let Some(scopes) = scopes else { return mode };
        Scopes::parse(scopes.split(',').filter(|name| !name.is_empty())).map_or(Self::Read, Self::custom)
    }
    /// The two columns `stored` reads.
    pub fn columns(self) -> (&'static str, Option<String>) {
        match self {
            Self::Custom(scopes) => ("read", Some(scopes.names().join(","))),
            mode => (mode.as_str(), None),
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Suggest => "suggest",
            Self::Auto => "auto",
            Self::Bypass => "bypass",
            Self::Custom(_) => "custom",
        }
    }
    /// What it may do besides reading. None for `bypass`, which no list of scopes describes.
    pub fn scopes(self) -> Option<Scopes> {
        match self {
            Self::Read => Some(Scopes::default()),
            Self::Suggest => Some(SUGGEST),
            Self::Auto => Some(AUTO),
            Self::Custom(scopes) => Some(scopes),
            Self::Bypass => None,
        }
    }
}

/// What the guard needs to decide a request: allowed, denied, or allowed if the JSON body is.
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
    TagBatch,
    /// Only play status, heart and notes of a work.
    WorkProgress,
    /// Anything of a work except those.
    WorkFacts,
}

/// Requests that only read, whatever their method. They change nothing in the collection.
fn reads(method: &Method, route: &str) -> bool {
    matches!(*method, Method::GET | Method::HEAD)
        || (*method == Method::POST
            && matches!(route, "/api/vndb/search" | "/api/smart-lists/preview" | "/api/access/logout"))
}
pub fn decide(mode: Mode, method: &Method, route: &str) -> Decision {
    if reads(method, route) {
        return Decision::Allow;
    }
    let Some(scopes) = mode.scopes() else { return Decision::Allow };
    if *method != Method::POST {
        return Decision::Deny;
    }
    let (scope, allowed) = match route {
        "/api/resources/{id}/suggestions" => (Scope::Suggest, Decision::Allow),
        "/api/plans/organize" => (Scope::Plans, Decision::Allow),
        "/api/works" | "/api/resources/{id}/bind" => (Scope::Match, Decision::Allow),
        // One route saves both kinds of field.
        "/api/works/{id}" => match (scopes.has(Scope::Progress), scopes.has(Scope::Metadata)) {
            (true, false) => (Scope::Progress, Decision::Body(BodyRule::WorkProgress)),
            (false, true) => (Scope::Metadata, Decision::Body(BodyRule::WorkFacts)),
            _ => (Scope::Progress, Decision::Allow),
        },
        "/api/works/progress" | "/api/works/progress/undo" => (Scope::Progress, Decision::Allow),
        "/api/works/{id}/metadata" => (Scope::Metadata, Decision::Allow),
        "/api/lists/{id}" => (Scope::Lists, Decision::Body(BodyRule::ListEdit)),
        "/api/custom-tags" => (Scope::Tags, Decision::Allow),
        "/api/custom-tags/{id}" => (Scope::Tags, Decision::Body(BodyRule::TagEdit)),
        "/api/custom-tags/batch" => (Scope::Tags, Decision::Body(BodyRule::TagBatch)),
        "/api/vndb_sync/rating" => (Scope::Ratings, Decision::Allow),
        "/api/favourites/{id}" => (Scope::Favourites, Decision::Allow),
        "/api/resource-kinds/apply" => (Scope::Kinds, Decision::Allow),
        "/api/issues/{id}" | "/api/issues/{id}/retry" => (Scope::Issues, Decision::Allow),
        _ => return Decision::Deny,
    };
    if scopes.has(scope) {
        allowed
    } else {
        Decision::Deny
    }
}
/// Some routes serve several actions; a scope keeps the ones that belong to it and remove nothing.
pub fn body_allowed(rule: BodyRule, body: &Value) -> bool {
    let progress = |key: &String| matches!(key.as_str(), "status" | "favorite" | "notes");
    match rule {
        BodyRule::ListEdit => body["edit"]["action"].as_str().is_some_and(|a| {
            matches!(a, "create" | "duplicate" | "update" | "add" | "move" | "annotate" | "restore")
        }),
        BodyRule::TagEdit => {
            body["action"].as_str().is_some_and(|a| matches!(a, "rename" | "add" | "restore"))
        }
        BodyRule::TagBatch => {
            body.is_object()
                && (body["remove"].is_null() || body["remove"].as_array().is_some_and(Vec::is_empty))
        }
        BodyRule::WorkProgress => {
            body.as_object().is_some_and(|o| o.keys().all(|key| key == "revision" || progress(key)))
        }
        BodyRule::WorkFacts => body.as_object().is_some_and(|o| !o.keys().any(progress)),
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
    fn a_ticked_scope_opens_its_own_routes_and_no_others() {
        let routes = [
            ("suggest", "/api/resources/{id}/suggestions"),
            ("plans", "/api/plans/organize"),
            ("match", "/api/works"),
            ("match", "/api/resources/{id}/bind"),
            ("progress", "/api/works/{id}"),
            ("metadata", "/api/works/{id}"),
            ("metadata", "/api/works/{id}/metadata"),
            ("lists", "/api/lists/{id}"),
            ("tags", "/api/custom-tags"),
            ("tags", "/api/custom-tags/{id}"),
            ("tags", "/api/custom-tags/batch"),
            ("ratings", "/api/vndb_sync/rating"),
            ("favourites", "/api/favourites/{id}"),
            ("kinds", "/api/resource-kinds/apply"),
            ("issues", "/api/issues/{id}"),
            ("issues", "/api/issues/{id}/retry"),
        ];
        for (_, name) in ALL {
            assert!(routes.iter().any(|(scope, _)| *scope == name), "{name} opens nothing");
            let mode = Mode::Custom(Scopes::parse([name]).unwrap());
            for (_, route) in routes {
                let expected = routes.contains(&(name, route));
                assert_eq!(decide(mode, &Method::POST, route) != Decision::Deny, expected, "{name} {route}");
                assert_eq!(decide(mode, &Method::DELETE, route), Decision::Deny);
            }
        }
        // Everything ticked is still not full access.
        let all = Mode::custom(Scopes::parse(ALL.map(|(_, name)| name)).unwrap());
        for route in [
            "/api/plans/{id}/approve",
            "/api/plans/{id}/execute",
            "/api/plans/{id}/tidy",
            "/api/filing",
            "/api/quarantine",
            "/api/scans",
            "/api/works/{id}/merge",
            "/api/backups/run",
            "/api/vndb_sync/settings",
            "/api/bangumi/favourites/settings",
            "/api/access/assistants/pairing",
            "/api/access/assistants/{id}/permission",
        ] {
            assert_eq!(decide(all, &Method::POST, route), Decision::Deny, "{route}");
        }
        // What came after the ready-made modes is not slipped into them.
        for route in ["/api/vndb_sync/rating", "/api/favourites/{id}", "/api/resource-kinds/apply"] {
            assert_eq!(decide(Mode::Auto, &Method::POST, route), Decision::Deny, "{route}");
        }
    }
    #[test]
    fn status_and_facts_of_a_work_are_told_apart_and_batches_remove_nothing() {
        let status = json!({"revision":1,"status":"playing","notes":"n","favorite":true});
        let title = json!({"revision":1,"title":"T"});
        let both = json!({"revision":1,"title":"T","status":"playing"});
        for (rule, expected) in
            [(BodyRule::WorkProgress, [true, false, false]), (BodyRule::WorkFacts, [false, true, false])]
        {
            assert_eq!([&status, &title, &both].map(|body| body_allowed(rule, body)), expected, "{rule:?}");
            assert!(!body_allowed(rule, &json!(["title"])));
        }
        assert!(body_allowed(BodyRule::TagBatch, &json!({"add":["t"]})));
        assert!(body_allowed(BodyRule::TagBatch, &json!({"add":["t"],"remove":[]})));
        assert!(!body_allowed(BodyRule::TagBatch, &json!({"remove":["t"]})));
        assert!(!body_allowed(BodyRule::TagBatch, &json!({"remove":"t"})));
        assert!(!body_allowed(BodyRule::TagBatch, &json!(null)));
    }
    #[test]
    fn ticked_sets_are_stored_and_a_damaged_one_only_reads() {
        let set = |names: &[&str]| Mode::custom(Scopes::parse(names.iter().copied()).unwrap());
        assert_eq!(set(&[]), Mode::Read);
        assert_eq!(set(&["plans", "suggest"]), Mode::Suggest);
        assert_eq!(set(&Mode::Auto.scopes().unwrap().names()), Mode::Auto);
        let mode = set(&["tags", "ratings"]);
        assert_eq!(mode.as_str(), "custom");
        assert_eq!(mode.columns(), ("read", Some("tags,ratings".into())));
        for mode in [mode, Mode::Read, Mode::Suggest, Mode::Auto, Mode::Bypass] {
            let (name, scopes) = mode.columns();
            assert_eq!(Mode::stored(name, scopes.as_deref()), mode);
        }
        assert_eq!(Mode::stored("read", Some("tags,unheard")), Mode::Read);
        assert_eq!(Mode::stored("bypass", Some("unheard")), Mode::Read);
        assert!(Scopes::parse(["everything"]).is_none());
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
