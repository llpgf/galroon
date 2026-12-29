//! One role boundary for all JSON responses, including nested messages and API errors.
use crate::App;
use axum::{
    body::{to_bytes, Body},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WebAccess {
    Deny,
    Project,
    Unchanged,
}
pub const WEB_ROUTES: &[(&str, WebAccess)] = &[
    ("/api/bangumi", WebAccess::Deny),
    ("/api/bangumi/favourites", WebAccess::Deny),
    ("/api/bangumi/vndb/{work_id}", WebAccess::Deny),
    ("/api/vndb_sync", WebAccess::Deny),
    ("/api/health", WebAccess::Unchanged),
    ("/api/context", WebAccess::Unchanged),
    ("/api/release-calendar", WebAccess::Unchanged),
    ("/api/updates", WebAccess::Unchanged),
    ("/api/updates/check", WebAccess::Deny),
    ("/api/updates/settings", WebAccess::Deny),
    ("/api/updates/apply", WebAccess::Deny),
    ("/api/term-names", WebAccess::Unchanged),
    ("/api/term-names/list", WebAccess::Deny),
    ("/api/translation/settings", WebAccess::Deny),
    ("/api/translations/batch", WebAccess::Deny),
    ("/api/translations/work/{id}", WebAccess::Unchanged),
    ("/api/translations/character/{id}", WebAccess::Unchanged),
    ("/api/access/status", WebAccess::Unchanged),
    ("/api/access/me", WebAccess::Unchanged),
    ("/api/access/pairing-codes", WebAccess::Deny),
    ("/api/access/network", WebAccess::Deny),
    ("/api/access/browsers", WebAccess::Deny),
    ("/api/access/devices", WebAccess::Deny),
    ("/api/access/assistants", WebAccess::Deny),
    ("/api/changes", WebAccess::Unchanged),
    ("/api/dashboard", WebAccess::Unchanged),
    ("/api/roots", WebAccess::Project),
    ("/api/roots/{id}/watch", WebAccess::Project),
    ("/api/metadata/defaults", WebAccess::Deny),
    ("/api/files/missing", WebAccess::Deny),
    ("/api/files/skipped", WebAccess::Deny),
    ("/api/jobs", WebAccess::Project),
    ("/api/jobs/{id}", WebAccess::Project),
    ("/api/timeline", WebAccess::Deny),
    ("/api/issues/{id}/task", WebAccess::Deny),
    ("/api/resources/page", WebAccess::Project),
    ("/api/resources", WebAccess::Project),
    ("/api/suggestions", WebAccess::Project),
    ("/api/resources/{id}/suggestions", WebAccess::Project),
    ("/api/works", WebAccess::Unchanged),
    ("/api/works/lookup", WebAccess::Unchanged),
    ("/api/works/removed", WebAccess::Deny),
    ("/api/works/{id}/assets", WebAccess::Project),
    ("/api/collection", WebAccess::Unchanged),
    ("/api/statistics", WebAccess::Unchanged),
    ("/api/search", WebAccess::Unchanged),
    ("/api/search/online", WebAccess::Unchanged),
    ("/api/issues", WebAccess::Deny),
    ("/api/diagnostics", WebAccess::Deny),
    ("/api/vns/{id}/relationship-decisions", WebAccess::Deny),
    ("/api/vns/{id}/relationship-history", WebAccess::Deny),
    ("/api/vns/{id}/relationship-corrections", WebAccess::Deny),
    ("/api/vns/{id}/relationship-corrections/history", WebAccess::Deny),
    ("/api/relationship-candidates/{id}", WebAccess::Deny),
    ("/api/favourites", WebAccess::Unchanged),
    ("/api/favourites/{id}", WebAccess::Unchanged),
    ("/api/entities/{id}/manual-works", WebAccess::Unchanged),
    ("/api/entities/{id}/field-decisions", WebAccess::Deny),
    ("/api/entities/{id}/field-history", WebAccess::Deny),
    ("/api/works/{id}", WebAccess::Unchanged),
    ("/api/works/{id}/edition-options", WebAccess::Unchanged),
    ("/api/releases/labels", WebAccess::Unchanged),
    ("/api/releases", WebAccess::Unchanged),
    ("/api/releases/{id}", WebAccess::Unchanged),
    ("/api/releases/{id}/membership", WebAccess::Unchanged),
    ("/api/resources/{id}/members", WebAccess::Project),
    ("/api/resource-kinds/suggestions", WebAccess::Deny),
    ("/api/plans/organize/batch", WebAccess::Deny),
    ("/api/tree", WebAccess::Deny),
    ("/api/tree/summary", WebAccess::Deny),
    ("/api/filing", WebAccess::Deny),
    ("/api/resources/{id}/members/page", WebAccess::Project),
    ("/api/resources/{id}/matching-history", WebAccess::Deny),
    ("/api/matching", WebAccess::Project),
    ("/api/works/{id}/metadata", WebAccess::Unchanged),
    ("/api/works/{id}/metadata/fetch-source", WebAccess::Deny),
    ("/api/works/{id}/cover", WebAccess::Deny),
    ("/api/works/{id}/exploration", WebAccess::Unchanged),
    ("/api/people/{id}", WebAccess::Unchanged),
    ("/api/people/{id}/portrait", WebAccess::Unchanged),
    ("/api/characters/{id}", WebAccess::Unchanged),
    ("/api/companies/{id}", WebAccess::Unchanged),
    ("/api/discover", WebAccess::Unchanged),
    ("/api/discover/manual", WebAccess::Unchanged),
    ("/api/artwork", WebAccess::Unchanged),
    ("/api/artwork/cache", WebAccess::Deny),
    ("/api/artwork/offline", WebAccess::Deny),
    ("/api/vns/{id}/exploration", WebAccess::Unchanged),
    ("/api/vns/{id}/steam", WebAccess::Unchanged),
    ("/api/lists", WebAccess::Unchanged),
    ("/api/lists/{id}", WebAccess::Unchanged),
    ("/api/list-shelf", WebAccess::Unchanged),
    ("/api/vns/{id}/related-tags", WebAccess::Unchanged),
    ("/api/works/{id}/related-tags", WebAccess::Unchanged),
    ("/api/entity-tags/{id}", WebAccess::Unchanged),
    ("/api/custom-tags", WebAccess::Unchanged),
    ("/api/custom-tags/{id}/membership", WebAccess::Deny),
    ("/api/custom-tags/{id}/entities", WebAccess::Unchanged),
    ("/api/smart-lists/options", WebAccess::Unchanged),
    ("/api/smart-lists/{id}/results", WebAccess::Project),
    ("/api/smart-lists", WebAccess::Unchanged),
    ("/api/smart-lists/{id}", WebAccess::Unchanged),
    ("/api/works/{id}/split-preview", WebAccess::Deny),
    ("/api/backups", WebAccess::Deny),
    ("/api/backups/schedule", WebAccess::Deny),
    ("/api/setup/restore/candidates", WebAccess::Deny),
    ("/api/setup/restore/inspect", WebAccess::Deny),
    ("/api/setup/restore", WebAccess::Deny),
    ("/api/plans", WebAccess::Deny),
    ("/api/plans/{id}", WebAccess::Deny),
    ("/api/duplicate-checks/{id}", WebAccess::Deny),
    ("/api/quarantine", WebAccess::Deny),
    ("/api/resources/{id}/acquire-preview", WebAccess::Deny),
    ("/api/archive/capabilities", WebAccess::Unchanged),
];
pub fn access(route: &str) -> WebAccess {
    WEB_ROUTES.iter().find(|(path, _)| *path == route).map(|(_, access)| *access).unwrap_or(WebAccess::Deny)
}
pub fn denied() -> Response {
    crate::say::respond(crate::say::DESKTOP_ONLY.text)
}
// Unknown absolute paths (including Windows paths on a Unix Core) fail closed. Redacting the
// entire string avoids leaking the tail of a filename containing spaces through an error message.
fn absolute(value: &str) -> bool {
    value.starts_with('/')
        || value.to_ascii_lowercase().contains("file://")
        || crate::re!(r#"(?:(?:^|[^A-Za-z0-9])[A-Za-z]:[\\/]|\\\\|(?:^|[\s\"'(:=])/(?:[^/]|$))"#)
            .is_match(value)
}
const REDACTED: &str = "[redacted path]";
fn scrub(value: &mut Value, roots: &[String]) {
    match value {
        Value::String(text) => {
            if roots.iter().any(|root| !root.is_empty() && text.contains(root)) || absolute(text) {
                *text = REDACTED.into();
            }
        }
        Value::Array(rows) => {
            for row in rows {
                scrub(row, roots);
            }
        }
        Value::Object(row) => {
            row.retain(|key, _| {
                !absolute(key) && !roots.iter().any(|root| !root.is_empty() && key.contains(root))
            });
            for value in row.values_mut() {
                scrub(value, roots);
            }
            // The parts of a sentence that was withheld could still give away the end of a file name.
            for (text, parts) in [
                ("error", "params"),
                ("error", "error_params"),
                ("message", "message_params"),
                ("reason", "reason_params"),
            ] {
                if row.get(text).is_some_and(|v| v == REDACTED) {
                    row.remove(parts);
                }
            }
        }
        _ => {}
    }
}
fn project(value: &mut Value, route: &str) {
    match value {
        Value::Array(rows) => {
            for row in rows {
                project(row, route);
            }
        }
        Value::Object(row) => {
            row.remove("root_path");
            row.remove("current_path");
            if route == "/api/roots" {
                row.retain(|key, _| {
                    matches!(key.as_str(), "id" | "label" | "role" | "online" | "missing" | "unverified")
                });
            }
            if route == "/api/resources/{id}/members" && row.contains_key("path") {
                if let Some(relative) = row.get("relative").cloned() {
                    row.insert("path".into(), relative);
                } else {
                    row.remove("path");
                }
            }
            if route == "/api/roots/{id}/watch" {
                row.remove("path");
            }
            for value in row.values_mut() {
                project(value, route);
            }
        }
        _ => {}
    }
}
pub async fn response(a: &App, route: &str, response: Response) -> Response {
    let is_json = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("application/json"));
    // Artwork is the only authenticated binary API; never interpret image bytes as text.
    if !is_json && response.status().is_success() && route == "/api/artwork" {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let Ok(bytes) = to_bytes(body, 32 * 1024 * 1024).await else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({"error":"Browser response unavailable"})))
            .into_response();
    };
    if bytes.is_empty() {
        return Response::from_parts(parts, Body::empty());
    }
    let Ok(mut value) = serde_json::from_slice::<Value>(&bytes) else {
        return (parts.status, Json(json!({"error":"Browser response unavailable"}))).into_response();
    };
    let roots = (|| -> rusqlite::Result<Vec<String>> {
        let c = a.db.read();
        let mut q = c.prepare("SELECT path FROM roots")?;
        let rows = q.query_map([], |r| r.get(0))?.collect();
        rows
    })();
    let Ok(roots) = roots else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({"error":"Browser response unavailable"})))
            .into_response();
    };
    if access(route) == WebAccess::Project {
        project(&mut value, route);
    }
    scrub(&mut value, &roots);
    parts.headers.remove(header::CONTENT_LENGTH);
    parts.headers.insert(header::CONTENT_TYPE, header::HeaderValue::from_static("application/json"));
    Response::from_parts(parts, Body::from(value.to_string()))
}
#[cfg(test)]
pub(crate) mod tests;
