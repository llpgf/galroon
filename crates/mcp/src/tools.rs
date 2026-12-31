//! MCP tools over the Core API. Reads, revision-checked catalog edits and organize previews only:
//! nothing here approves or executes a file plan, quarantines, merges/splits works or manages access.
use crate::client::{Core, UNREACHABLE};
use crate::config::{self, R};
use galroon_core::collection_query::normalized;
use serde_json::{json, Map, Value};
use std::sync::Arc;

const MAX_OUTPUT: usize = 100_000;
const MAX_ITEMS: usize = 80;
const STATUSES: [&str; 6] = ["none", "backlog", "playing", "completed", "on_hold", "dropped"];
const KINDS: [&str; 7] = ["main", "patch", "extra", "soundtrack", "drama", "save", "unknown"];

pub struct Tools {
    options: config::Options,
    fixed: bool,
    core: tokio::sync::Mutex<Option<Arc<Core>>>,
}

impl Tools {
    /// Discovers the Core lazily and again after it restarts on a new port.
    pub fn new(url: Option<String>) -> Self {
        Self::with_options(config::Options { url, ..Default::default() })
    }

    pub fn with_options(options: config::Options) -> Self {
        Self { options, fixed: false, core: Default::default() }
    }

    pub fn fixed(core: Core) -> Self {
        Self {
            options: config::Options::default(),
            fixed: true,
            core: tokio::sync::Mutex::new(Some(Arc::new(core))),
        }
    }

    async fn core(&self) -> R<Arc<Core>> {
        let mut slot = self.core.lock().await;
        if let Some(core) = slot.as_ref() {
            return Ok(core.clone());
        }
        let credential = config::load_credential_with(&self.options)?;
        let endpoint = config::resolve_endpoint(&self.options, Some(&credential)).await?;
        if let Some(found) = &endpoint.library_id {
            if !credential.library_id.is_empty() && *found != credential.library_id {
                return Err("Galroon has a different collection open than the one this MCP server was paired with. Switch collections in Galroon or pair again.".into());
            }
        }
        let library_id = Some(credential.library_id);
        let device_id = credential.device_id;
        let core = match endpoint.fingerprint {
            Some(fp) => Core::new_lan(endpoint.url, &fp, credential.token, library_id, device_id)?,
            None => Core::new_with_device(endpoint.url, credential.token, library_id, device_id)?,
        };
        let core = Arc::new(core);
        *slot = Some(core.clone());
        Ok(core)
    }

    pub async fn call(&self, name: &str, args: &Value) -> R<Value> {
        let core = self.core().await?;
        match dispatch(&core, name, args).await {
            // A refused connection never reached Core, so one retry against a rediscovered port is safe.
            Err(error) if error.starts_with(UNREACHABLE) && !self.fixed => {
                *self.core.lock().await = None;
                let core = self.core().await?;
                dispatch(&core, name, args).await
            }
            result => result,
        }
    }
}

fn tool(
    name: &str,
    title: &str,
    description: &str,
    read_only: bool,
    properties: Value,
    required: &[&str],
) -> Value {
    json!({
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": {"type": "object", "properties": properties, "required": required, "additionalProperties": false},
        "annotations": {"title": title, "readOnlyHint": read_only, "destructiveHint": false, "idempotentHint": read_only, "openWorldHint": matches!(name, "search_vndb" | "suggest_match")},
    })
}

pub fn definitions() -> Vec<Value> {
    let cursor = json!({"type": "string", "description": "Opaque `next` value from the previous page"});
    let revision = |what: &str| json!({"type": "integer", "description": format!("Current {what} revision, read just before editing")});
    vec![
        tool("galroon_overview", "Collection overview", "Collection name, counts (works, resources, unassigned resources, files), open issue count and what the owner allows this connection to change (`allowed`). Start here.", true, json!({}), &[]),
        tool("search_collection", "Search collection", "Search and filter works in the collection. Returns up to 60 works per page. Each has a 12-tag preview and tag_count. Use get_work to read all tags.", true, json!({
            "query": {"type": "string", "description": "Fuzzy title/alias/studio search"},
            "status": {"type": "string", "enum": ["all", "favorite", "none", "backlog", "playing", "completed", "on_hold", "dropped"], "description": "none = no play status yet"},
            "sort": {"type": "string", "enum": ["added", "title", "newest", "oldest", "status_changed", "released", "rating"], "description": "newest/oldest go by release year, rating by the user's own score"},
            "tags": {"type": "array", "items": {"type": "string"}, "description": "Match works with any of these tags (names). Personal tags use the key from list_tags (custom:<id>)."},
            "all_tags": {"type": "boolean", "description": "Require every tag instead of any"},
            "exclude_tags": {"type": "array", "items": {"type": "string"}},
            "studio": {"type": "string"}, "year": {"type": "string"}, "language": {"type": "string", "description": "Language code of an edition, e.g. ja"},
            "availability": {"type": "string", "enum": ["available", "missing", "unverified", "offline", "unknown", "no_resources"]},
            "cursor": cursor,
        }), &[]),
        tool("get_work", "Get work", "Read work details, resources and editions. Long fields are compacted. Read tags in pages of 80 using next_tag_offset until null.", true, json!({
            "work_id": {"type": "string"},
            "tag_offset": {"type": "integer", "minimum": 0, "description": "next_tag_offset from the previous response for this work"}
        }), &["work_id"]),
        tool("list_resources", "List resources", "Scanned folders/files. Use status=unmatched to find resources not yet matched to a work.", true, json!({
            "status": {"type": "string", "enum": ["matched", "unmatched"]},
            "query": {"type": "string", "description": "Search by path/title"},
            "root_id": {"type": "string", "description": "Limit to one source folder (id from list_sources)"},
            "cursor": cursor,
        }), &[]),
        tool("list_resource_files", "List resource files", "File names, sizes and availability inside one resource (relative to its source folder), 60 per page. Use the names, brands, dates and IDs in them to identify the work before search_vndb.", true, json!({
            "resource_id": {"type": "string"},
            "query": {"type": "string", "description": "Filter by file name"},
            "cursor": cursor,
        }), &["resource_id"]),
        tool("list_issues", "List issues", "Matching and source issues that need attention (unmatched, offline sources, unscanned folders...).", true, json!({
            "state": {"type": "string", "enum": ["open", "deferred", "resolved"]},
            "cursor": {"type": "integer", "description": "`next` value from the previous page"},
        }), &[]),
        tool("list_jobs", "List background jobs", "Recent scan/match/organize jobs with their state and summaries.", true, json!({}), &[]),
        tool("search_vndb", "Search VNDB", "Search VNDB for match candidates. Pass resource_id to let Galroon use that resource's file names as hints.", true, json!({
            "query": {"type": "string"}, "resource_id": {"type": "string"},
        }), &["query"]),
        tool("suggest_match", "Suggest matches for review", "Record VNDB works and evidence for a person to review. Never binds. Use this for review cases; a person confirms in Galroon.", false, json!({
            "resource_id": {"type": "string"}, "revision": revision("resource"),
            "vndb_ids": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 32, "uniqueItems": true},
            "query": {"type": "string"}, "rationale": {"type": "string"},
        }), &["resource_id", "revision", "vndb_ids", "query", "rationale"]),
        tool("match_resource", "Match resource to work", "Assign a scanned resource to a work. Give work_id for a work already in the collection, or vndb_id (e.g. v17) plus the query that found it; the work is added if needed. Reversible in Galroon.", false, json!({
            "resource_id": {"type": "string"},
            "revision": revision("resource"),
            "work_id": {"type": "string"},
            "vndb_id": {"type": "string"},
            "query": {"type": "string", "description": "The search_vndb query that returned vndb_id"},
            "edition": {"type": "string", "description": "Edition label, e.g. 'Steam' or 'Limited edition'. Defaults to 'Unclassified edition'."},
        }), &["resource_id", "revision"]),
        tool("update_work", "Update work", "Set play status, favorite or personal notes of a work. Status none clears it.", false, json!({
            "work_id": {"type": "string"},
            "revision": revision("work"),
            "status": {"type": "string", "enum": STATUSES},
            "favorite": {"type": "boolean"},
            "notes": {"type": "string"},
        }), &["work_id", "revision"]),
        tool("edit_metadata", "Edit work details", "Correct a work's title, studio, release date, description or aliases. Give only the fields to change; the user can return each to its source in Galroon.", false, json!({
            "work_id": {"type": "string"},
            "revision": revision("work"),
            "title": {"type": "string"}, "original_title": {"type": "string"},
            "developer": {"type": "string"},
            "released": {"type": "string", "description": "YYYY, YYYY-MM or YYYY-MM-DD"},
            "description": {"type": "string"},
            "aliases": {"type": "array", "items": {"type": "string"}, "description": "Replaces all aliases"},
        }), &["work_id", "revision"]),
        tool("rate_work", "Rate work", "Set or clear the user's own score of a work. Only when the user says what they think of it. With account sync on, Galroon also sends it to VNDB.", false, json!({
            "work_id": {"type": "string"},
            "revision": revision("work"),
            "rating": {"type": ["integer", "null"], "minimum": 10, "maximum": 100, "description": "10-100 (85 = 8.5), null clears it"},
        }), &["work_id", "revision", "rating"]),
        tool("list_tags", "List personal tags", "The user's own tags with their work counts. `key` is what search_collection takes.", true, json!({}), &[]),
        tool("tag_works", "Tag works", "Give works personal tags: existing ones by id, or new ones by name. Never removes a tag.", false, json!({
            "work_ids": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 500},
            "tag_ids": {"type": "array", "items": {"type": "string"}, "description": "Ids from list_tags"},
            "new_tags": {"type": "array", "items": {"type": "string"}, "description": "Names; one that exists is reused"},
        }), &["work_ids"]),
        tool("find_anything", "Find works, people, characters and companies", "Search the collection by any name, forgiving spelling. Gives the ids that set_favourite takes.", true, json!({"query": {"type": "string"}}), &["query"]),
        tool("set_favourite", "Set favourite", "Mark a character (c...), person (s...) or company (p...) as a favourite, or take the mark away. For a work use update_work. With favourites sync on, Galroon also sends it to Bangumi.", false, json!({
            "entity_id": {"type": "string", "description": "Id from find_anything"},
            "favourite": {"type": "boolean"},
        }), &["entity_id", "favourite"]),
        tool("set_resource_kind", "Set file type", "Say what a matched resource is to its work: the game itself (main), a patch, extra material, a soundtrack, a drama CD or save data.", false, json!({
            "resource_id": {"type": "string"},
            "revision": revision("resource"),
            "work_id": {"type": "string"},
            "kind": {"type": "string", "enum": KINDS},
        }), &["resource_id", "revision", "work_id", "kind"]),
        tool("update_issue", "Update issue", "Set an issue aside (defer), reopen it (open), or look for a match again (retry, matching issues only).", false, json!({
            "issue_id": {"type": "integer"},
            "revision": revision("issue"),
            "action": {"type": "string", "enum": ["defer", "open", "retry"]},
        }), &["issue_id", "revision", "action"]),
        tool("list_sources", "List source folders", "The folders Galroon reads or files into, with their id, path and role, and whether each can be reached now.", true, json!({}), &[]),
        tool("list_lists", "List curated lists", "The user's manual lists.", true, json!({"cursor": {"type": "string", "description": "`next_after` from the previous page"}}), &[]),
        tool("get_list", "Get list", "A manual list with its entries (50 per page) and revision.", true, json!({
            "list_id": {"type": "string"},
            "cursor": {"type": "integer", "description": "`next_after` from the previous page"},
            "revision": {"type": "integer", "description": "The list `revision` from the first page; required with cursor"},
        }), &["list_id"]),
        tool("create_list", "Create list", "Create a new manual list.", false, json!({"name": {"type": "string"}}), &["name"]),
        tool("add_to_list", "Add works to list", "Add collection works to a manual list. Works already in the list are skipped.", false, json!({
            "list_id": {"type": "string"},
            "revision": revision("list"),
            "work_ids": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 60},
        }), &["list_id", "revision", "work_ids"]),
        tool("list_plans", "List file plans", "Organize/quarantine plans and their states.", true, json!({}), &[]),
        tool("preview_organize", "Preview organize", "Draft a plan that would move a matched resource into a managed folder as <Work [id]>/<Edition>. Files are hashed but NOT moved: the user must review, approve and execute the plan in Galroon. Hashing large resources can take minutes. Calling it again for the same resource and destination returns the existing ready plan instead of creating a duplicate.", false, json!({
            "resource_id": {"type": "string"},
            "destination": {"type": "string", "description": "Path of an existing managed folder (list_sources, role managed)"},
        }), &["resource_id", "destination"]),
    ]
}

/// A retried preview (for example after a client timeout while Core kept hashing) must not leave a
/// second plan: reuse a ready organize plan that covers exactly this resource's files under `destination`.
async fn ready_plan(core: &Core, resource: &str, destination: &str) -> R<Option<Value>> {
    let plans = core.get("/plans", &[]).await?;
    let candidates: Vec<&Value> = plans
        .as_array()
        .map(|a| a.iter().filter(|p| p["kind"] == "organize" && p["state"] == "ready").collect())
        .unwrap_or_default();
    if candidates.is_empty() {
        return Ok(None);
    }
    let mut files = std::collections::BTreeSet::new();
    let mut cursor: Option<String> = None;
    for _ in 0..100 {
        let query: Vec<(&str, String)> = cursor.iter().map(|c| ("before", c.clone())).collect();
        let page = core.get(&format!("/resources/{resource}/members/page"), &query).await?;
        files.extend(
            page["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|f| f["id"].as_str().map(str::to_owned)),
        );
        match page["next"].as_str() {
            Some(next) => cursor = Some(next.to_owned()),
            None => break,
        }
    }
    let root = std::path::Path::new(destination);
    Ok(candidates
        .into_iter()
        .find(|plan| {
            let items = plan["items"].as_array().map(Vec::as_slice).unwrap_or_default();
            !items.is_empty()
                && items.len() == files.len()
                && items.iter().all(|i| {
                    i["file_id"].as_str().is_some_and(|id| files.contains(id))
                        && i["target"].as_str().is_some_and(|t| std::path::Path::new(t).starts_with(root))
                })
        })
        .cloned())
}

pub fn exists(name: &str) -> bool {
    definitions().iter().any(|t| t["name"] == name)
}

fn opt<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args[key].as_str().map(str::trim).filter(|s| !s.is_empty())
}

fn need<'a>(args: &'a Value, key: &str) -> R<&'a str> {
    opt(args, key).ok_or_else(|| format!("{key} is required"))
}

fn need_i64(args: &Value, key: &str) -> R<i64> {
    args[key].as_i64().ok_or_else(|| format!("{key} is required (integer)"))
}

fn segment(id: &str) -> R<&str> {
    if id.is_empty()
        || id.len() > 128
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b':')
    {
        return Err(format!("Invalid id: {id}"));
    }
    Ok(id)
}

fn strings(args: &Value, key: &str) -> Vec<String> {
    args[key]
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str()).map(str::to_owned).collect())
        .unwrap_or_default()
}

fn pick(v: &Value, keys: &[&str]) -> Value {
    let mut out = Map::new();
    for key in keys {
        if let Some(value) = v.get(*key).filter(|x| !x.is_null()) {
            out.insert((*key).to_owned(), value.clone());
        }
    }
    Value::Object(out)
}

fn tag_preview(out: &mut Value, tags: &Value, limit: usize) {
    let mut names = galroon_core::collection_query::tag_names(tags);
    out["tag_count"] = json!(names.len());
    names.truncate(limit);
    out["tags"] = json!(names);
}

fn clip(s: &str, limit: usize) -> String {
    if s.chars().count() <= limit {
        return s.to_owned();
    }
    format!("{}…", s.chars().take(limit).collect::<String>())
}

/// Bounds strings and arrays so one response cannot flood the model context.
fn bounded(v: &Value) -> Value {
    match v {
        Value::String(s) => json!(clip(s, 600)),
        Value::Array(items) => {
            let mut out: Vec<Value> = items.iter().take(MAX_ITEMS).map(bounded).collect();
            if items.len() > MAX_ITEMS {
                out.push(json!(format!("… {} more", items.len() - MAX_ITEMS)));
            }
            Value::Array(out)
        }
        Value::Object(map) => Value::Object(
            map.iter()
                .filter(|(k, _)| k.as_str() != "cover" && k.as_str() != "source_json")
                .map(|(k, v)| (k.clone(), bounded(v)))
                .collect(),
        ),
        other => other.clone(),
    }
}

fn work(v: &Value) -> Value {
    let mut out = pick(
        v,
        &[
            "id",
            "title",
            "original_title",
            "vndb_id",
            "developer",
            "released",
            "status",
            "favorite",
            "personal_rating",
            "resources",
            "revision",
        ],
    );
    tag_preview(&mut out, &v["tags"], 12);
    if let Some(notes) = v["notes"].as_str().filter(|s| !s.is_empty()) {
        out["notes"] = json!(clip(notes, 200));
    }
    out
}

fn resource(v: &Value) -> Value {
    let mut out = pick(
        v,
        &[
            "id",
            "title",
            "path",
            "kind",
            "files",
            "bytes",
            "missing",
            "work_id",
            "primary_work_title",
            "release",
            "root_id",
            "revision",
            "auto_match_reason",
        ],
    );
    if !v["suggestion"].is_null() {
        out["suggestion"] = bounded(&v["suggestion"]);
    }
    if v["bindings"].as_array().is_some_and(|b| b.len() > 1) {
        out["bindings"] = bounded(&v["bindings"]);
    }
    out
}

fn candidate(v: &Value) -> Value {
    let mut out = pick(v, &["id", "title", "alttitle", "released", "match"]);
    out["developers"] = json!(v["developers"]
        .as_array()
        .map(|d| d.iter().filter_map(|x| x["name"].as_str()).collect::<Vec<_>>())
        .unwrap_or_default());
    tag_preview(&mut out, &v["tags"], 8);
    if let Some(d) = v["description"].as_str() {
        out["description"] = json!(clip(d, 240));
    }
    out
}

fn items(v: &Value, f: fn(&Value) -> Value) -> Value {
    json!(v.as_array().map(|a| a.iter().map(f).collect::<Vec<_>>()).unwrap_or_default())
}

pub fn render(v: &Value) -> String {
    let text = serde_json::to_string(v).unwrap_or_default();
    if text.len() <= MAX_OUTPUT {
        return text;
    }
    let mut end = MAX_OUTPUT;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!(
        "{}\n[Truncated: response exceeded {MAX_OUTPUT} bytes. Narrow the query or use paging.]",
        &text[..end]
    )
}

async fn dispatch(core: &Core, name: &str, args: &Value) -> R<Value> {
    match name {
        "galroon_overview" => {
            let (context, dashboard, me, issues) = tokio::try_join!(
                core.get("/context", &[]),
                core.get("/dashboard", &[]),
                core.get("/access/me", &[]),
                core.get("/issues", &[])
            )?;
            // Full access has no list. Cores before schema 60 only name the mode.
            let allowed = match (&me["scopes"], me["permission"].as_str()) {
                (Value::Array(_), _) => me["scopes"].clone(),
                (_, Some("bypass")) => json!("everything a paired desktop can do"),
                _ => Value::Null,
            };
            Ok(json!({
                "collection": pick(&context["library"], &["id", "name"]),
                "core_version": context["core"]["version"],
                "counts": pick(&dashboard, &["works", "resources", "unassigned", "files", "bytes", "roots"]),
                "open_issues_first_page": issues["items"].as_array().map_or(0, Vec::len),
                "more_issues": !issues["next"].is_null(),
                "permission": me["permission"],
                "allowed": allowed,
            }))
        }
        "search_collection" => {
            let mut tags: Vec<String> = Vec::new();
            for tag in strings(args, "tags").iter().chain(strings(args, "exclude_tags").iter()) {
                let key = if tag.starts_with("custom:") {
                    tag.clone()
                } else {
                    format!("value:{}", normalized(tag))
                };
                if !tags.contains(&key) {
                    tags.push(key);
                }
            }
            let excluded: Vec<String> = strings(args, "exclude_tags")
                .iter()
                .map(
                    |t| if t.starts_with("custom:") { t.clone() } else { format!("value:{}", normalized(t)) },
                )
                .collect();
            let value =
                |key: &str| opt(args, key).map(|v| format!("value:{}", normalized(v))).unwrap_or_default();
            let query = json!({
                "query": opt(args, "query").unwrap_or(""),
                "status": opt(args, "status").unwrap_or("all"),
                "sort": opt(args, "sort").unwrap_or("added"),
                "filters": {"tags": tags, "excludedTags": excluded, "studio": value("studio"), "year": value("year"), "language": opt(args, "language").unwrap_or(""), "allTags": args["all_tags"] == true, "availability": opt(args, "availability").unwrap_or("")},
            });
            let mut params = vec![("query", query.to_string())];
            if let Some(cursor) = opt(args, "cursor") {
                params.push(("before", cursor.to_owned()));
            }
            let page = core.get("/collection", &params).await?;
            Ok(
                json!({"total": page["total"], "matching": page["filtered"], "status_counts": page["status_counts"], "items": items(&page["items"], work), "next": page["next"]}),
            )
        }
        "get_work" => {
            let id = segment(need(args, "work_id")?)?;
            let offset = match args.get("tag_offset") {
                None => 0,
                Some(value) => value
                    .as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .ok_or("tag_offset must be a non-negative integer")?,
            };
            let (detail_path, assets_path) = (format!("/works/{id}"), format!("/works/{id}/assets"));
            let (mut detail, assets) =
                tokio::try_join!(core.get(&detail_path, &[]), core.get(&assets_path, &[]))?;
            let mut next = None;
            if let Some(tags) = detail["tags"].as_array_mut() {
                let count = tags.len();
                let start = offset.min(count);
                let end = (start + MAX_ITEMS).min(count);
                if end < count {
                    next = Some(end);
                }
                tags.truncate(end);
                tags.drain(..start);
                detail["tag_count"] = json!(count);
            }
            Ok(json!({"work": bounded(&detail), "assets": bounded(&assets), "next_tag_offset": next}))
        }
        "list_resources" => {
            let mut params = Vec::new();
            for (arg, key) in
                [("status", "status"), ("query", "query"), ("root_id", "root_id"), ("cursor", "before")]
            {
                if let Some(v) = opt(args, arg) {
                    params.push((key, v.to_owned()));
                }
            }
            let page = core.get("/resources/page", &params).await?;
            Ok(
                json!({"total": page["total"], "items": items(&page["items"], resource), "next": page["next"]}),
            )
        }
        "list_resource_files" => {
            let id = segment(need(args, "resource_id")?)?;
            let mut params = Vec::new();
            for (arg, key) in [("query", "query"), ("cursor", "before")] {
                if let Some(v) = opt(args, arg) {
                    params.push((key, v.to_owned()));
                }
            }
            let page = core.get(&format!("/resources/{id}/members/page"), &params).await?;
            let file = |v: &Value| pick(v, &["relative", "size", "availability"]);
            Ok(
                json!({"total": page["total"], "items": bounded(&json!(page["items"].as_array().map(|a| a.iter().map(file).collect::<Vec<_>>()).unwrap_or_default())), "next": page["next"]}),
            )
        }
        "list_issues" => {
            let mut params = vec![("state", opt(args, "state").unwrap_or("open").to_owned())];
            if let Some(before) = args["cursor"].as_i64() {
                params.push(("before", before.to_string()));
            }
            let page = core.get("/issues", &params).await?;
            Ok(
                json!({"items": items(&page["items"], |i| pick(i, &["id", "category", "kind", "title", "path", "reason", "source", "resource_id", "state", "revision"])), "next": page["next"]}),
            )
        }
        "list_jobs" => {
            let jobs = core.get("/jobs", &[]).await?;
            let recent: Vec<Value> = jobs
                .as_array()
                .map(|a| {
                    a.iter()
                        .take(20)
                        .map(|j| {
                            pick(
                                j,
                                &[
                                    "id",
                                    "kind",
                                    "state",
                                    "message",
                                    "processed",
                                    "discovered",
                                    "errors",
                                    "summary",
                                    "created",
                                    "updated",
                                ],
                            )
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({"jobs": recent}))
        }
        "search_vndb" => {
            let mut body = json!({"query": need(args, "query")?});
            if let Some(rid) = opt(args, "resource_id") {
                body["resource_id"] = json!(segment(rid)?);
            }
            let found = core.post("/vndb/search", &body).await?;
            let mut out = pick(&found, &["query", "warning", "note"]);
            out["results"] = items(&found["results"], candidate);
            Ok(out)
        }
        "suggest_match" => {
            let rid = segment(need(args, "resource_id")?)?;
            let ids = args["vndb_ids"].as_array().ok_or("vndb_ids must be an array")?;
            core.post(&format!("/resources/{rid}/suggestions"), &json!({"revision": need_i64(args, "revision")?, "works": ids, "query": need(args, "query")?, "rationale": need(args, "rationale")?})).await
        }
        "match_resource" => {
            let rid = segment(need(args, "resource_id")?)?;
            let revision = need_i64(args, "revision")?;
            let work_id = match (opt(args, "work_id"), opt(args, "vndb_id")) {
                (Some(id), None) => segment(id)?.to_owned(),
                (None, Some(vndb)) => {
                    let query = need(args, "query")?;
                    let found =
                        core.post("/vndb/search", &json!({"query": query, "resource_id": rid})).await?;
                    let c = found["results"]
                        .as_array()
                        .and_then(|r| r.iter().find(|c| c["id"] == vndb))
                        .ok_or_else(|| {
                            format!(
                                "{vndb} was not among the search_vndb results for {query:?}; search again"
                            )
                        })?;
                    let join = |key: &str| {
                        c[key]
                            .as_array()
                            .map(|a| {
                                a.iter().filter_map(|x| x["name"].as_str()).collect::<Vec<_>>().join(", ")
                            })
                            .unwrap_or_default()
                    };
                    // Same fields the desktop match dialog stores; Core reuses an existing work with this VNDB id.
                    let created = core.post("/works", &json!({
                        "title": c["title"], "original_title": c["alttitle"].as_str().filter(|s| !s.is_empty()).or(c["title"].as_str()),
                        "vndb_id": vndb, "description": c["description"].as_str().unwrap_or(""), "cover": c["image"]["url"].as_str().unwrap_or(""),
                        "developer": join("developers"), "released": c["released"].as_str().unwrap_or(""),
                        "tags": c["tags"].as_array().map(|a| a.iter().filter_map(|x| x["name"].as_str()).collect::<Vec<_>>()).unwrap_or_default(),
                    })).await?;
                    created["id"].as_str().ok_or("Core did not return the work id")?.to_owned()
                }
                _ => return Err("Give exactly one of work_id or vndb_id".into()),
            };
            let release = opt(args, "edition").unwrap_or("Unclassified edition");
            let result = core
                .post(
                    &format!("/resources/{rid}/bind"),
                    &json!({"work_id": work_id, "release": release, "revision": revision}),
                )
                .await?;
            Ok(
                json!({"matched": true, "resource_id": rid, "work_id": work_id, "edition": release, "result": bounded(&result)}),
            )
        }
        "update_work" => {
            let id = segment(need(args, "work_id")?)?;
            // Core merges the whole body into the work's overrides, so send only these fields.
            let mut body = json!({"revision": need_i64(args, "revision")?});
            if let Some(status) = opt(args, "status") {
                if !STATUSES.contains(&status) {
                    return Err(format!("status must be one of {STATUSES:?}"));
                }
                body["status"] = json!(status);
            }
            if let Some(favorite) = args["favorite"].as_bool() {
                body["favorite"] = json!(favorite);
            }
            if let Some(notes) = args["notes"].as_str() {
                body["notes"] = json!(notes);
            }
            if body.as_object().is_some_and(|b| b.len() == 1) {
                return Err("Nothing to change: give status, favorite or notes".into());
            }
            core.post(&format!("/works/{id}"), &body).await
        }
        "edit_metadata" => {
            let id = segment(need(args, "work_id")?)?;
            let patch =
                pick(args, &["title", "original_title", "developer", "released", "description", "aliases"]);
            if patch.as_object().is_some_and(Map::is_empty) {
                return Err("Nothing to change: give at least one field".into());
            }
            core.post(
                &format!("/works/{id}/metadata"),
                &json!({"revision": need_i64(args, "revision")?, "patch": patch}),
            )
            .await
        }
        "rate_work" => {
            let id = segment(need(args, "work_id")?)?;
            let rating = &args["rating"];
            if args.get("rating").is_none()
                || !(rating.is_null() || rating.as_i64().is_some_and(|r| (10..=100).contains(&r)))
            {
                return Err("rating must be 10 to 100, or null to clear it".into());
            }
            core.post(
                "/vndb_sync/rating",
                &json!({"work_id": id, "revision": need_i64(args, "revision")?, "rating": rating}),
            )
            .await
        }
        "list_tags" => {
            let tags = core.get("/custom-tags", &[("summary", "true".into())]).await?;
            let tags: Vec<Value> = tags
                .as_array()
                .into_iter()
                .flatten()
                .map(|t| {
                    let mut out = pick(t, &["id", "name", "work_count", "revision"]);
                    out["key"] = json!(format!("custom:{}", t["id"].as_str().unwrap_or("")));
                    out
                })
                .collect();
            Ok(json!({"tags": tags}))
        }
        "tag_works" => {
            let (works, add, create) =
                (strings(args, "work_ids"), strings(args, "tag_ids"), strings(args, "new_tags"));
            if works.is_empty() || works.len() > 500 {
                return Err("work_ids must contain 1 to 500 ids".into());
            }
            if add.is_empty() && create.is_empty() {
                return Err("Give tag_ids or new_tags".into());
            }
            // Either form of the id that list_tags shows.
            let add: Vec<&str> = add.iter().map(|id| id.strip_prefix("custom:").unwrap_or(id)).collect();
            core.post("/custom-tags/batch", &json!({"request_id": uuid::Uuid::new_v4().to_string(), "work_ids": works, "add": add, "create": create})).await
        }
        "find_anything" => {
            let found = core.get("/search", &[("q", need(args, "query")?.to_owned())]).await?;
            let groups: Vec<Value> = found["groups"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|g| {
                    let show = if g["kind"] == "work" {
                        |i: &Value| work(&i["work"])
                    } else {
                        |i: &Value| pick(i, &["id", "name", "original", "matched", "roles", "works"])
                    };
                    json!({"kind": g["kind"], "total": g["total"], "items": items(&g["items"], show)})
                })
                .collect();
            Ok(json!({"groups": groups, "names_still_loading": found["pending"]}))
        }
        "set_favourite" => {
            let id = segment(need(args, "entity_id")?)?;
            let favourite = args["favourite"].as_bool().ok_or("favourite must be true or false")?;
            core.post(&format!("/favourites/{id}"), &json!({"favourite": favourite})).await
        }
        "set_resource_kind" => {
            let kind = need(args, "kind")?;
            if !KINDS.contains(&kind) {
                return Err(format!("kind must be one of {KINDS:?}"));
            }
            let item = json!({"resource_id": segment(need(args, "resource_id")?)?, "work_id": segment(need(args, "work_id")?)?, "revision": need_i64(args, "revision")?, "role": kind});
            core.post("/resource-kinds/apply", &json!({"items": [item]})).await
        }
        "update_issue" => {
            let (id, revision) = (need_i64(args, "issue_id")?, need_i64(args, "revision")?);
            match need(args, "action")? {
                "retry" => core.post(&format!("/issues/{id}/retry"), &json!({"revision": revision})).await,
                action @ ("defer" | "open") => {
                    let state = if action == "defer" { "deferred" } else { "open" };
                    core.post(&format!("/issues/{id}"), &json!({"revision": revision, "state": state})).await
                }
                _ => Err("action must be defer, open or retry".into()),
            }
        }
        "list_sources" => {
            let roots = core.get("/roots", &[]).await?;
            Ok(
                json!({"sources": items(&roots, |r| pick(r, &["id", "label", "path", "role", "online", "missing", "unverified"]))}),
            )
        }
        "list_lists" => {
            let params: Vec<_> = opt(args, "cursor").map(|c| ("after", c.to_owned())).into_iter().collect();
            core.get("/lists", &params).await.map(|v| bounded(&v))
        }
        "get_list" => {
            let id = segment(need(args, "list_id")?)?;
            // Core pins continuation pages to the first page's revision.
            let mut params = Vec::new();
            if let Some(after) = args["cursor"].as_i64() {
                params.push(("after", after.to_string()));
                params.push((
                    "revision",
                    need_i64(args, "revision")
                        .map_err(|_| "revision from the first page is required with cursor".to_string())?
                        .to_string(),
                ));
            }
            core.get(&format!("/lists/{id}"), &params).await.map(|v| bounded(&v))
        }
        "create_list" => {
            let id = uuid::Uuid::new_v4().to_string();
            let edit = json!({"request_id": uuid::Uuid::new_v4().to_string(), "revision": 0, "edit": {"action": "create", "name": need(args, "name")?}});
            let result = core.post(&format!("/lists/{id}"), &edit).await?;
            Ok(json!({"list_id": id, "result": result}))
        }
        "add_to_list" => {
            let id = segment(need(args, "list_id")?)?;
            let ids = strings(args, "work_ids");
            if ids.is_empty() || ids.len() > 60 {
                return Err("work_ids must contain 1 to 60 ids".into());
            }
            let found = core
                .get("/works/lookup", &[("ids", json!(ids).to_string()), ("local", "true".into())])
                .await?;
            if found["missing"].as_array().is_some_and(|m| !m.is_empty()) {
                return Err(format!("Unknown or merged work ids: {}", found["missing"]));
            }
            let members: Vec<Value> = found["works"].as_array().or(found["items"].as_array()).ok_or("Unexpected lookup response")?.iter().map(|w| json!({"work_key": format!("local:{}", w["id"].as_str().unwrap_or("")), "title": w["title"]})).collect();
            let edit = json!({"request_id": uuid::Uuid::new_v4().to_string(), "revision": need_i64(args, "revision")?, "edit": {"action": "add", "members": members}});
            core.post(&format!("/lists/{id}"), &edit).await
        }
        "list_plans" => {
            let plans = core.get("/plans", &[]).await?;
            Ok(
                json!({"plans": plans.as_array().map(|a| a.iter().take(30).map(|p| pick(p, &["id", "kind", "state", "created"])).collect::<Vec<_>>()).unwrap_or_default()}),
            )
        }
        "preview_organize" => {
            let (resource, destination) = (segment(need(args, "resource_id")?)?, need(args, "destination")?);
            let plan = match ready_plan(core, resource, destination).await? {
                Some(plan) => plan,
                None => {
                    core.post_long(
                        "/plans/organize",
                        &json!({"resource_id": resource, "destination": destination}),
                    )
                    .await?
                }
            };
            let moves = items(&plan["items"], |i| pick(i, &["source", "target", "size"]));
            Ok(json!({
                "plan": {"id": plan["id"], "kind": plan["kind"], "state": plan["state"], "file_count": plan["items"].as_array().map_or(0, Vec::len), "moves": bounded(&moves)},
                "next_step": "Nothing has moved. Ask the user to review and approve this plan in Galroon > Organize/Plans.",
            }))
        }
        _ => Err(format!("Unknown tool: {name}")),
    }
}
