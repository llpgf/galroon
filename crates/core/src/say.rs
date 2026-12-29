//! Every sentence Core says to a person when something fails or finishes, with the code programs know it by.
//!
//! To add one, write a line in [`messages!`] below and return the constant: `Err(say::TAG_EXISTS.into())`, or
//! `say::DISK_FULL.with(&[("needed", &n)])` when it has parts in braces. The compiler catches a misspelt name, and
//! the tests below ask for a translation. Texts may be reworded; codes are a promise to other programs and stay.
//!
//! Functions here pass errors on as text, and the catalog stores texts of finished tasks, some written by older
//! releases. So the code is looked up from the text where it leaves Core ([`find`]), not carried beside it.
use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};
use std::{collections::HashMap, fmt::Display, sync::OnceLock};

/// What went wrong in general, which decides the HTTP status.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// What was sent cannot be used as it is.
    Invalid,
    SignIn,
    Denied,
    Missing,
    /// It does not fit the current state: something changed, exists already or has to happen first.
    Conflict,
    /// Something else is using it right now; the same request can work in a moment.
    Busy,
    /// Too many tries.
    Slow,
    /// VNDB, Bangumi, a shop or a translation service did not do its part.
    Provider,
    /// A disk is full.
    Full,
    /// Core could not do it, and the request was not at fault.
    Internal,
    /// Not a failure: a reason or an outcome kept in the catalog.
    Notice,
}
impl Kind {
    pub fn status(self) -> StatusCode {
        match self {
            Kind::Invalid | Kind::Notice => StatusCode::BAD_REQUEST,
            Kind::SignIn => StatusCode::UNAUTHORIZED,
            Kind::Denied => StatusCode::FORBIDDEN,
            Kind::Missing => StatusCode::NOT_FOUND,
            Kind::Conflict => StatusCode::CONFLICT,
            Kind::Busy => StatusCode::SERVICE_UNAVAILABLE,
            Kind::Slow => StatusCode::TOO_MANY_REQUESTS,
            Kind::Provider => StatusCode::BAD_GATEWAY,
            Kind::Full => StatusCode::INSUFFICIENT_STORAGE,
            Kind::Internal => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}
#[derive(Clone, Copy, Debug)]
pub struct Message {
    pub code: &'static str,
    pub kind: Kind,
    /// English, for people, the log and AI assistants. `{name}` marks a part filled in by [`Message::with`].
    pub text: &'static str,
}
impl Message {
    /// The sentence with every part filled in.
    pub fn with(self, parts: &[(&str, &dyn Display)]) -> String {
        let mut out = self.text.to_owned();
        for (name, value) in parts {
            let mark = format!("{{{name}}}");
            debug_assert!(out.contains(&mark), "{} has no part called {name}", self.code);
            out = out.replacen(&mark, &value.to_string(), 1);
        }
        out
    }
}
/// The answer for a failed request: `error` for people, and `code` with `params` when it is one of these sentences.
pub fn respond(text: &str) -> Response {
    let text = from_sqlite(text).map_or(text, |m| m.text);
    let status = find(text).map_or(StatusCode::BAD_REQUEST, |found| found.message.kind.status());
    (status, Json(body(text))).into_response()
}
/// What went wrong, for an answer that tells of it beside what did work.
pub fn body(text: &str) -> Value {
    let Some(found) = find(text) else { return json!({"error":text}) };
    let mut body = json!({"error":text,"code":found.message.code});
    if !found.params.is_empty() {
        body["params"] = found.params();
    }
    body
}
/// Why a file could not be read or moved, in words that say what to do about it when the reason is a common one.
pub fn file_error(path: &std::path::Path, error: &std::io::Error) -> String {
    file_reason(path, error).unwrap_or_else(|| error.to_string())
}
pub fn file_reason(path: &std::path::Path, error: &std::io::Error) -> Option<String> {
    let name = path.file_name().unwrap_or(path.as_os_str()).to_string_lossy();
    let reason = match (error.kind(), error.raw_os_error()) {
        #[cfg(windows)]
        (_, Some(32 | 33)) => FILE_IN_USE,
        #[cfg(windows)]
        // Drive not ready, network path or name gone, connection lost, device removed.
        (_, Some(21 | 53 | 55 | 59 | 64 | 67 | 121 | 1117 | 1167 | 1222 | 1231 | 1232 | 1236)) => {
            FILE_UNREACHABLE
        }
        #[cfg(unix)]
        (_, Some(libc::EBUSY | libc::ETXTBSY)) => FILE_IN_USE,
        #[cfg(unix)]
        (_, Some(libc::EIO | libc::ESTALE | libc::ENOTCONN | libc::EHOSTDOWN | libc::ETIMEDOUT)) => {
            FILE_UNREACHABLE
        }
        (std::io::ErrorKind::PermissionDenied, _) => FILE_NOT_ALLOWED,
        (std::io::ErrorKind::NotFound, _) => return Some(SOURCE_GONE.into()),
        _ => return None,
    };
    Some(reason.with(&[("name", &name)]))
}
impl Display for Message {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(self.text)
    }
}
impl From<Message> for String {
    fn from(m: Message) -> Self {
        m.text.into()
    }
}
impl From<Message> for crate::ApiError {
    fn from(m: Message) -> Self {
        Self(m.text.into())
    }
}
impl From<Message> for Box<dyn std::error::Error + Send + Sync> {
    fn from(m: Message) -> Self {
        m.text.into()
    }
}
macro_rules! messages {
    ($($kind:ident { $($code:literal { $($name:ident = $text:literal,)+ })+ })+) => {
        $($($(pub const $name: Message = Message { code: $code, kind: Kind::$kind, text: $text };)+)+)+
        pub const ALL: &[Message] = &[$($($($name,)+)+)+];
    };
}
messages! {
    SignIn {
        "sign_in_required" {
            SIGN_IN_REQUIRED = "Authentication required",
        }
        "credential_invalid" {
            CREDENTIAL_INVALID = "Credential is no longer valid. Pair again.",
        }
    }
    Denied {
        "owner_only" {
            OWNER_ONLY = "Local owner access required",
            OWNER_ONLY_FULL_BACKUP = "Owner access required for full backups",
        }
        "desktop_only" {
            DESKTOP_ONLY = "Desktop access required",
        }
        "trial_files" {
            TRIAL_FILES = "The test version only changes files in its sample collection. Nothing was changed.",
        }
        "trial_account" {
            TRIAL_ACCOUNT = "The test version never changes your VNDB or Bangumi list.",
        }
        "trial_backups" {
            TRIAL_BACKUPS = "Scheduled backups are off in the test version.",
        }
        "trial_pairing" {
            TRIAL_PAIRING = "The test version only opens its own collections. It does not connect to another Core.",
        }
        "browser_read_only" {
            BROWSER_READ_ONLY = "This browser session is read-only",
        }
        "at_home_only" {
            AT_HOME_ONLY = "This can only be done at home. From outside you can read and edit the collection, but not move files or change Core.",
        }
        "permission_mode" {
            PERMISSION_MODE = "This device's permission mode ({mode}) does not allow this change. The owner can change it in Settings > AI assistants.",
        }
    }
    Conflict {
        "suggestion_changed" {
            SUGGESTION_CHANGED = "Conflict: resource or suggestion changed. Reload before confirming.",
        }
        "core_not_fresh" {
            CORE_NOT_FRESH = "First-run restore is only available on a fresh Core with no owner, roots, works or sessions",
        }
    }
    Slow {
        "too_many_attempts" {
            TOO_MANY_ATTEMPTS = "Too many attempts. Wait one minute and try again.",
            TOO_MANY_SOURCES = "Too many attempt sources. Wait one minute and try again.",
        }
        "too_many_codes" {
            TOO_MANY_CODES = "Too many wrong codes. Wait at least 15 minutes, or set up the phone again on the Core computer.",
        }
    }
    Invalid {
        "sign_in_failed" {
            SIGN_IN_FAILED = "Unable to sign in",
        }
        "remote_sign_in_failed" {
            REMOTE_SIGN_IN_FAILED = "The password or the code is not right. Each code works once.",
        }
        "second_factor_needed" {
            SECOND_FACTOR_NEEDED = "Set up a phone for sign-in codes on the Core computer first",
        }
        "owner_not_set_up" {
            OWNER_NOT_SET_UP = "Set up the owner in the local Windows app first",
            OWNER_NEEDED_TO_PAIR = "Set up the owner before pairing a device",
        }
        "owner_changed" {
            OWNER_CHANGED = "Owner settings changed. Sign in again.",
        }
        "password_length" {
            PASSWORD_LENGTH = "Use a password of at least 12 characters and at most 1024 bytes",
        }
        "device_name_length" {
            DEVICE_NAME_LENGTH = "Choose a device name between 1 and 80 characters",
        }
        "assistant_gone" {
            ASSISTANT_GONE = "This AI assistant is no longer paired. Reload the list.",
        }
        "pairing_code_invalid" {
            PAIRING_CODE_INVALID = "Pairing code is invalid or expired",
        }
        "collection_name_length" {
            COLLECTION_NAME_LENGTH = "Choose a name between 1 and 80 characters",
        }
    }
    Conflict {
        "owner_exists" {
            OWNER_EXISTS = "An owner is already configured",
        }
        "too_many_pairing_codes" {
            TOO_MANY_PAIRING_CODES = "Five pairing codes are already active. Wait for one to expire.",
        }
    }
    Busy {
        "sign_in_busy" {
            SIGN_IN_BUSY = "A sign-in is already being checked. Try again shortly.",
        }
        "another_change_running" {
            ANOTHER_CHANGE_RUNNING = "Another change is in progress. Retry in a moment.",
        }
        "backup_running" {
            BACKUP_RUNNING = "A backup is already running. Retry in a moment.",
        }
        "results_busy" {
            PREVIEWS_BUSY = "Other previews are running. Retry in a moment.",
            COMPUTATIONS_BUSY = "Other computations are running. Retry in a moment.",
            LIST_COMPUTING = "This smart list is already computing. Retry when it finishes.",
        }
        "queries_busy" {
            COLLECTION_QUERIES_BUSY = "Other collection queries are running. Retry in a moment.",
            WORK_QUERIES_BUSY = "Other work queries are running. Retry in a moment.",
        }
        "vndb_search_busy" {
            VNDB_SEARCH_BUSY = "Another VNDB search is running. Try again shortly.",
        }
        "tasks_running" {
            TASKS_RUNNING = "Pause running tasks and wait for file operations to finish first",
        }
        "update_tasks_running" {
            UPDATE_TASKS_RUNNING = "Active background tasks are running. Wait for them to finish or confirm pausing before updating.",
        }
        "artwork_busy" {
            ARTWORK_QUEUE_FULL = "Artwork queue is full; retry",
            ARTWORK_QUEUE_BUSY = "Artwork download queue is busy; retry",
        }
        "vndb_cooling_down" {
            VNDB_COOLING_DOWN = "VNDB is cooling down. Try again in a few minutes.",
        }
    }
    Conflict {
        "revision_conflict" {
            WORK_CHANGED = "This work changed. Reload before editing.",
            GROUPING_WORK_CHANGED = "A work changed. Reload the grouping preview.",
            GROUPING_THE_WORK_CHANGED = "The work changed. Reload the grouping preview.",
            GROUPING_BINDINGS_CHANGED = "Resource bindings changed. Reload the grouping preview.",
            SELECTED_WORK_CHANGED = "A selected work changed. Reload first.",
            SELECTION_CHANGED = "A selected work changed. Reload the collection and try again.",
            LIST_CHANGED = "List changed. Reload first.",
            LIST_CHANGED_PAGE = "List changed. Reload from the first page.",
            LIST_ENTRY_CHANGED = "Entry changed",
            TAG_CHANGED = "Tag changed. Reload before editing.",
            TAG_CHANGED_OR_DELETED = "Tag changed or deleted. Reload before editing.",
            TAG_IMPACT_CHANGED = "Tag impact changed. Reload and review deletion again.",
            TAG_LIST_CHANGED = "Tag or collection changed. Refresh tags before continuing.",
            EDITOR_COLLECTION_CHANGED = "Collection changed. Close and reopen the edition editor before saving.",
            EDITOR_EDITION_CHANGED = "Edition changed. Close and reopen the edition editor before saving.",
            EDITOR_MEMBERSHIP_CHANGED = "Edition membership changed. Close and reopen the editor.",
            EDITION_CHANGED = "Edition changed. Reload before saving.",
            RESOURCE_CHANGED = "Resource changed. Reload its references before saving.",
            PREFERRED_WORK_CHANGED = "Work changed. Reload before selecting a preferred edition.",
            CORRECTIONS_CHANGED = "Relationship corrections changed. Reload before editing.",
            DECISIONS_CHANGED = "Relationship decisions changed. Reload first.",
            ENTITY_CHANGED = "Entity changed. Reload before editing.",
            WATCH_CHANGED = "Watch settings changed. Reload before saving.",
            DESTINATION_CHANGED = "Destination resource changed. Reload the preview.",
            FILES_CHANGED = "File membership changed. Reload the preview.",
            SOURCE_RESOURCE_CHANGED = "Source resource changed. Reload its files.",
            PRIVATE_CHANGED = "Private classifications changed. Reload the split preview.",
            SMART_LIST_CHANGED = "Smart list changed. Reload before editing.",
            SMART_LIST_CHANGED_COMPUTE = "Smart list changed. Reload before computing.",
            COLLECTION_NAME_CHANGED = "Collection name changed. Refresh before saving.",
            ISSUE_CHANGED_RETRY = "Issue changed. Refresh before retrying.",
            ISSUE_CHANGED = "Issue changed. Refresh before trying again.",
            ISSUE_CHANGED_REVIEW = "Issue changed. Refresh before reviewing the source.",
        }
        "collection_view_changed" {
            VIEW_CHANGED = "Collection or filters changed. Reload before continuing.",
            VIEW_CHANGED_SELECT = "Collection or filters changed. Reload before selecting works.",
            COLLECTION_CHANGED_PAGE = "Collection changed. Reload before continuing.",
        }
        "results_changed" {
            RESOURCES_CHANGED = "Resources changed. Restart from the first page.",
            RESOURCE_FILES_CHANGED = "Resource files changed. Restart from the first page.",
            EDITIONS_CHANGED_SEARCH = "Edition choices changed. Restart the search.",
            EDITION_LABELS_CHANGED = "Edition labels changed. Retry before reviewing.",
            SNAPSHOT_EXPIRED = "Snapshot expired. Reload the smart list to review current results.",
            COMPUTED_WHILE_CHANGING = "Collection changed during computation. Retry to use the latest data.",
            DISCOVERY_CHANGED = "Relationship decisions changed during search. Retry.",
        }
        "preview_changed" {
            GROUPING_PREVIEW_CHANGED = "The grouping preview changed. Review it again.",
            PREVIEW_LIBRARY_CHANGED = "Preview library changed. Review again.",
            SCAN_PREVIEW_CHANGED = "Source or exclusions changed. Review the scan again.",
            SOURCE_MAPPING_CHANGED = "Source mapping changed since preview. Review it again.",
            BACKUP_CHANGED = "Backup changed since preview. Inspect it again.",
            SCOPE_CHANGED = "Result scope changed. Review the snapshot again.",
            RELATIONSHIP_PREVIEW_CHANGED = "Relationship preview changed. Review the current before and after again.",
            KINDS_CHANGED = "Resource changed. Review the suggestions again.",
            FILE_LIST_CHANGED = "The file list changed. Refresh the preview and select your files again.",
            CANDIDATE_CHANGED = "Candidate identity changed. Resolve it again.",
        }
    }
    Missing {
        "not_found" {
            NOT_FOUND = "This item no longer exists. Refresh and try again.",
        }
        "work_not_found" {
            WORK_NOT_FOUND = "Work not found",
            WORK_NOT_FOUND_OR_MERGED = "Work not found or merged",
            WORK_UNAVAILABLE = "Work is unavailable",
        }
        "resource_not_found" {
            RESOURCE_NOT_FOUND = "Resource not found",
            RESOURCE_UNAVAILABLE = "Resource is unavailable",
        }
        "list_not_found" {
            LIST_NOT_FOUND = "List not found",
            SMART_LIST_NOT_FOUND = "Smart list not found",
            LIST_FOLDER_NOT_FOUND = "List folder not found",
        }
        "vndb_not_found" {
            VNDB_WORK_NOT_FOUND = "VNDB work not found",
            VNDB_ENTRY_NOT_FOUND = "VNDB entry not found",
            VNDB_RELEASE_NOT_FOUND = "VNDB release not found",
        }
        "steam_not_found" {
            STEAM_NOT_FOUND = "Steam has no game with this app ID",
        }
        "dlsite_not_found" {
            DLSITE_NOT_FOUND = "DLsite has no record for {code}",
        }
        "bangumi_not_found" {
            BANGUMI_NOT_FOUND = "Bangumi item was not found",
        }
    }
    Invalid {
        "title_required" {
            TITLE_REQUIRED = "A title is required",
            TITLES_EMPTY = "Titles cannot be empty",
            WORK_TITLE_REQUIRED = "Work title required",
        }
        "status_unknown" {
            STATUS_UNKNOWN = "Unknown status",
        }
        "cover_not_allowed" {
            COVER_NOT_ALLOWED = "Cover URL must come from VNDB, Bangumi, DLsite, or an uploaded local image",
        }
        "image_type" {
            IMAGE_TYPE = "Only PNG, JPEG, and WebP images are supported",
        }
        "image_too_large" {
            COVER_TOO_LARGE = "Cover image exceeds 16 MiB limit",
            ARTWORK_TOO_LARGE = "Artwork exceeds size limit",
        }
        "image_empty" {
            IMAGE_EMPTY = "Image file is empty",
        }
        "source_id_required" {
            SOURCE_ID_REQUIRED = "Source identifier is required",
        }
        "vndb_id_invalid" {
            VNDB_ID_INVALID = "Invalid VNDB work identifier",
            VNDB_WORK_ID_INVALID = "Invalid VNDB work ID",
            VNDB_LIST_ID_INVALID = "Invalid VNDB work identity",
        }
        "dlsite_code_invalid" {
            DLSITE_CODE_INVALID = "Invalid DLsite product code",
        }
        "steam_id_invalid" {
            STEAM_ID_INVALID = "Enter a Steam app ID or store link",
        }
        "bangumi_subject_invalid" {
            BANGUMI_SUBJECT_INVALID = "Choose a Bangumi game subject",
        }
        "no_vndb_source" {
            NO_VNDB_SOURCE = "This work has no VNDB source",
        }
        "no_source_value" {
            NO_SOURCE_VALUE = "No source value exists for {field}",
        }
        "search_text_required" {
            SEARCH_TEXT_REQUIRED = "Search text required",
            SEARCH_TITLE_OR_ID = "Enter a title or VNDB work ID (up to 4096 bytes)",
        }
        "search_too_long" {
            COLLECTION_SEARCH_TOO_LONG = "Collection search is too long",
            EDITION_SEARCH_TOO_LONG = "Edition search is too long",
            COLLECTION_QUERY_TOO_LONG = "Collection query is too long",
        }
        "too_many_selected" {
            SELECT_UP_TO_10000 = "Select 1–10000 works; refine the filters before continuing",
            SELECT_DISTINCT_10000 = "Select 1–10000 distinct works",
            LIST_SELECT_10000 = "Select 1–10000 works",
            TAG_TOO_MANY_WORKS = "Too many selected works.",
        }
        "select_works" {
            SELECT_WORKS = "Select works first",
        }
        "list_name_required" {
            LIST_NAME_REQUIRED = "List name required",
            LIST_NAME_AND_ID_REQUIRED = "Valid name and request ID required",
        }
        "list_text_invalid" {
            LIST_TEXT_INVALID = "Invalid list text",
            ENTITY_TEXT_INVALID = "Description is too long or contains unsupported control characters",
        }
        "list_deleted" {
            LIST_DELETED = "Restore this list before editing",
            SMART_LIST_DELETED = "Restore the smart list before editing",
        }
        "list_cover_invalid" {
            LIST_COVER_INVALID = "Choose a work or an uploaded picture for this list",
        }
        "list_transfer_same" {
            LIST_TRANSFER_SAME = "Choose another list",
        }
        "list_edition_needed" {
            LIST_EDITION_NEEDED = "Save a local edition before selecting a preference",
        }
        "entity_name_length" {
            ENTITY_NAME_LENGTH = "Name must contain 1–300 characters without control characters",
        }
        "tag_name_length" {
            TAG_NAME_LENGTH = "Use a tag name of 1–80 characters without control characters.",
        }
        "tag_merge_same" {
            TAG_MERGE_SAME = "Choose another tag to merge into.",
        }
        "rule_repair" {
            RULE_REPAIR_SAVE = "Repair missing or deleted tag conditions before saving",
            RULE_REPAIR_PREVIEW = "Repair missing or deleted tag conditions before previewing",
            RULE_REPAIR_COMPUTE = "Repair tag dependencies before computing. Previous results are retained.",
        }
        "rule_too_complex" {
            RULE_TOO_MANY = "A rule can contain at most 64 conditions and groups",
            RULE_TOO_DEEP = "Use nonempty groups, at most two levels",
        }
        "rule_values" {
            RULE_VALUES = "Select 1–100 bounded values per condition",
        }
        "year_range_invalid" {
            YEAR_RANGE_INVALID = "Invalid year range",
        }
        "edition_label_length" {
            EDITION_LABEL_LENGTH = "Enter an edition label up to 300 characters",
        }
        "edition_date_invalid" {
            EDITION_DATE_INVALID = "Use YYYY, YYYY-MM or YYYY-MM-DD for the edition date",
        }
        "edition_vndb_id_invalid" {
            EDITION_VNDB_ID_INVALID = "VNDB release IDs start with r followed by digits",
        }
        "edition_platforms_invalid" {
            EDITION_PLATFORMS_INVALID = "Use up to 20 platform names of 1 to 50 bytes",
        }
        "edition_notes_too_long" {
            EDITION_NOTES_TOO_LONG = "Edition notes are limited to 10000 bytes",
        }
        "edition_needs_work" {
            EDITION_NEEDS_WORK = "Choose at least one active work for this edition",
        }
        "edition_not_of_work" {
            EDITION_NOT_OF_WORK = "The edition does not belong to this work",
            LIST_EDITION_NOT_OF_WORK = "Edition does not belong to this work",
        }
        "role_invalid" {
            ROLE_INVALID = "Invalid resource role",
        }
        "grouping_same_work" {
            GROUPING_SAME_WORK = "Choose a different destination work",
        }
        "split_incomplete" {
            SPLIT_INCOMPLETE = "Choose resources and enter a title for the new work",
        }
        "split_review_needed" {
            SPLIT_REVIEW_NEEDED = "Review tag and list inheritance before splitting",
            SPLIT_CHOICES_MISSING = "Choose inheritance for each tag and list entry",
        }
        "regroup_files_needed" {
            REGROUP_FILES_NEEDED = "Choose distinct files to regroup",
        }
        "regroup_same_resource" {
            REGROUP_SAME_RESOURCE = "Choose another resource",
        }
        "regroup_title_length" {
            REGROUP_TITLE_LENGTH = "Enter a resource title of 1 to 200 characters",
        }
        "regroup_other_source" {
            REGROUP_OTHER_SOURCE = "Resources must belong to the same source. Moving files is a separate reviewed operation.",
        }
        "source_folder_required" {
            SOURCE_FOLDER_REQUIRED = "Choose a source folder",
            SOURCE_FOLDER_EXISTING = "Choose an existing source folder",
            SOURCE_NOT_FOLDER = "Source must be a folder",
        }
        "folder_is_protected" {
            FOLDER_IS_PROTECTED = "This folder overlaps Galroon's own data, identity or control folder. Choose a folder outside it.",
        }
        "scan_scope_invalid" {
            SCAN_SCOPE_RELATIVE = "Scope must be a relative folder inside the source",
            SCAN_SCOPE_NOT_FOLDER = "Scope is not a source directory",
        }
        "scan_backup_folder" {
            SCAN_BACKUP_FOLDER = "Catalog backup folders cannot be scanned as game sources",
        }
        "destination_required" {
            DESTINATION_REQUIRED = "Choose an existing destination folder",
            DESTINATION_NAME_INVALID = "Choose a destination folder with a valid name",
        }
        "destination_in_source" {
            DESTINATION_IN_SOURCE = "Destination cannot be inside source data",
        }
        "managed_folder_required" {
            MANAGED_FOLDER_REQUIRED = "Choose an existing managed folder",
        }
        "managed_folder_in_resource" {
            MANAGED_FOLDER_IN_RESOURCE = "Managed folder must not be inside the resource",
        }
        "managed_folder_overlaps" {
            MANAGED_FOLDER_OVERLAPS = "The managed folder must be separate from source, quarantine and other managed folders.",
        }
        "managed_folder_fixed" {
            MANAGED_FOLDER_FIXED = "This collection uses one managed folder: {folder}. Select that folder. To relink it after an external move, use Change source location.",
        }
        "other_volume" {
            OTHER_VOLUME = "Cross-volume moves are not supported. Choose a folder on the source volume.",
            MANAGED_OTHER_VOLUME = "Managed folder must be on the same volume",
            QUARANTINE_OTHER_VOLUME = "Quarantine must be on the same volume",
        }
        "filing_folder_invalid" {
            FILING_FOLDER_INVALID = "This name cannot be used for a folder. Leave out \\ / : * ? \" < > | a dot at the start, and a space or dot at the end.",
        }
        "filing_language_first" {
            FILING_LANGUAGE_FIRST = "Choose the language of the folder names first",
        }
        "filing_layout_newer" {
            FILING_LAYOUT_NEWER = "A newer Galroon files this library. Update this one first.",
        }
        "folder_read_only" {
            FOLDER_READ_ONLY = "{folder} is read-only for Core, so files cannot be moved. On a NAS, give the container write access to it.",
        }
        "folder_not_writable" {
            FOLDER_NOT_WRITABLE = "Core may not write to {folder}. Give its account write access, then try again.",
        }
        "separate_mounts" {
            SEPARATE_MOUNTS = "Files cannot be moved from {from} to {to}, because Core reaches them through separate mounts. Put both folders inside one mounted folder.",
        }
        "match_first" {
            MATCH_FIRST = "Match this resource to a work first",
        }
        "nothing_to_move" {
            NOTHING_TO_MOVE = "There are no files to move",
        }
        "quarantine_folder_required" {
            QUARANTINE_FOLDER_REQUIRED = "Choose a quarantine folder",
        }
        "keep_another_copy" {
            KEEP_ANOTHER_COPY = "Choose a different copy to retain",
            KEEP_SAME_PATH = "Both entries refer to the same path",
        }
        "select_files_first" {
            SELECT_FILES_FIRST = "Review and select the files before starting a transfer",
            SELECT_FILES_TO_COPY = "Select one or more distinct files to copy",
        }
        "archive_select_volumes" {
            ARCHIVE_SELECT_VOLUMES = "Select every file in an archive volume group, or deselect the whole group.",
        }
        "archive_not_selected" {
            ARCHIVE_NOT_SELECTED = "Select a supported archive to extract, or turn off extraction.",
        }
        "archive_same_folder" {
            ARCHIVE_SAME_FOLDER = "Choose a separate destination to extract archives. Existing source files are reused without extraction.",
            ARCHIVE_IN_PLACE = "Existing files cannot be extracted in place. Choose a separate destination.",
        }
        "filing_language_unknown" {
            FILING_LANGUAGE_UNKNOWN = "Folder names are available in en, zh-TW, zh-CN and ja",
        }
        "archive_password_invalid" {
            ARCHIVE_PASSWORD_INVALID = "Archive password must be one line of at most 1024 bytes",
        }
        "sources_required" {
            SOURCES_REQUIRED = "Choose one or more distinct sources",
        }
        "backup_folder_required" {
            BACKUP_FOLDER_REQUIRED = "Choose an existing backup destination folder",
        }
        "backup_folder_unreadable" {
            BACKUP_FOLDER_UNREADABLE = "Could not access the backup destination folder: {reason}",
            BACKUP_FOLDER_NOT_WRITABLE = "Backup destination is not writable: {reason}",
        }
        "backup_folder_overlaps" {
            BACKUP_IN_DATA = "Backup destination must be outside the data directory",
            BACKUP_IN_SOURCE = "Backup destination must be outside library roots",
        }
        "backup_schedule_invalid" {
            BACKUP_SCHEDULE_INVALID = "Invalid backup schedule time, weekday or keep (1-100)",
        }
        "backup_not_deletable" {
            BACKUP_NOT_DELETABLE = "Only manual backups can be deleted",
        }
        "backup_damaged" {
            BACKUP_CONTENT_DAMAGED = "Backup content changed or is incomplete",
            BACKUP_ARTWORK_DAMAGED = "Backup artwork changed or is incomplete",
            BACKUP_INTEGRITY = "Backup database failed its integrity check",
            BACKUP_REFERENCES = "Backup database contains invalid references",
            BACKUP_IDENTITY_DAMAGED = "Backup identity changed or is incomplete",
            BACKUP_MANIFEST_MISMATCH = "Backup manifest does not match its collection",
        }
        "backup_not_galroon" {
            BACKUP_NOT_GALROON = "Not a Galroon backup folder",
            BACKUP_FORMAT = "Unsupported backup format",
            BACKUP_DATABASE_VERSION = "Unsupported backup database version",
        }
        "restore_needs_full" {
            RESTORE_NEEDS_FULL = "Full restore requires a full backup",
        }
        "restore_confirm_offline" {
            RESTORE_CONFIRM_OFFLINE = "Confirm that the original Core is offline before restoring a full backup",
        }
        "translation_url_invalid" {
            TRANSLATION_URL_INVALID = "Base URL must be a valid http:// or https:// URL",
            TRANSLATION_URL_SCHEME = "Base URL must use http:// or https://",
            TRANSLATION_URL_CREDENTIALS = "Base URL must not contain credentials, query parameters, or fragments",
        }
        "translation_key_required" {
            TRANSLATION_KEY_REQUIRED = "API key is required for this provider",
            TRANSLATION_NOT_CONFIGURED = "Configure an LLM provider and API key first",
        }
        "translation_source_empty" {
            TRANSLATION_SOURCE_EMPTY = "Source description is empty",
        }
        "term_name_invalid" {
            TERM_NAME_INVALID = "Enter a name of 1 to {limit} characters",
        }
        "translation_text_too_long" {
            TRANSLATION_SOURCE_TOO_LONG = "Source text is too long (max {limit} characters)",
            TRANSLATION_PROMPT_TOO_LONG = "System prompt exceeds {limit} characters",
        }
        "account_not_connected" {
            BANGUMI_NOT_CONNECTED = "Connect a Bangumi account first",
            VNDB_NOT_CONNECTED = "Connect a VNDB account first",
        }
        "spoilers_hidden" {
            SPOILERS_HIDDEN = "Relationship editing includes hidden credits. Enable spoilers to review them.",
        }
        "job_action_unavailable" {
            JOB_ACTION_UNAVAILABLE = "Action not available for this job state",
        }
        "kinds_empty" {
            KINDS_EMPTY = "Choose at least one resource",
        }
        "kinds_too_many" {
            KINDS_TOO_MANY = "Apply at most 1000 changes at a time",
        }
    }
    Conflict {
        "already_exists" {
            ALREADY_EXISTS = "This item already exists.",
        }
        "source_exists" {
            SOURCE_EXISTS = "This source already uses that folder",
        }
        "source_overlaps" {
            SOURCE_OVERLAPS = "The new folder overlaps another source",
        }
        "tag_exists" {
            TAG_EXISTS = "A custom tag with this name already exists.",
        }
        "list_exists" {
            LIST_EXISTS = "List already exists",
        }
        "tag_name_deleted" {
            TAG_NAME_DELETED = "A deleted tag still has this name. Restore it under Your tags, or use another name.",
        }
        "tag_undo_in_use" {
            TAG_UNDO_IN_USE = "A smart list already uses a tag made in this change. Undo is unavailable.",
        }
        "tag_undo_gone" {
            TAG_UNDO_GONE = "Tag links changed. Undo is unavailable.",
            TAG_UNDO_WORKS_CHANGED = "Work identities changed. Review tag assignments instead.",
        }
        "tag_target_gone" {
            TAG_TARGET_GONE = "The target tag is unavailable. Reload first.",
        }
        "edition_in_use_preferred" {
            EDITION_IN_USE_PREFERRED = "Clear this work preferred edition before removing the work from the edition",
        }
        "edition_in_use_resources" {
            EDITION_IN_USE_RESOURCES = "Move this work's resources out of the edition before removing the work",
        }
        "bangumi_linked_elsewhere" {
            BANGUMI_LINKED_ELSEWHERE = "This Bangumi subject is already linked to another work",
        }
        "merge_both_linked" {
            MERGE_BOTH_LINKED = "Both works have Bangumi links. Unlink one before merging.",
        }
        "vndb_already_linked" {
            VNDB_ALREADY_LINKED = "This card is already paired with VNDB",
        }
        "vndb_linked_elsewhere" {
            VNDB_LINKED_ELSEWHERE = "Another card already has this VNDB work. Use Group works to merge the two cards.",
        }
        "remote_changed" {
            BANGUMI_PREVIEW_CHANGED = "Bangumi preview changed. Preview again.",
            BANGUMI_CHANGED = "Bangumi or local state changed. Preview again.",
            BANGUMI_COLLECTION_CHANGED = "Bangumi collection changed. Preview again.",
            BANGUMI_CHANGED_PAGING = "Bangumi collection changed during paging. Preview again.",
        }
        "resource_has_plan" {
            RESOURCE_HAS_PLAN = "Finish the existing approved plan for this resource first",
            UNDO_HAS_PLAN = "Finish the existing approved file plan for this resource first.",
            REGROUP_HAS_PLAN = "Finish the approved or partially executed file plans for these resources before regrouping",
            REGROUP_UNFINISHED = "Finish restoring or moving these resource files before regrouping",
        }
        "care_source_fixed" {
            CARE_SOURCE_FIXED = "Galroon keeps organized or quarantined files in this folder, so it cannot be removed.",
        }
        "care_source_quarantine" {
            CARE_SOURCE_QUARANTINE = "Files of this source are still in quarantine. Restore them first, then remove the source.",
        }
        "care_plan_partial" {
            CARE_PLAN_PARTIAL = "A file plan for these files was only partly executed. Finish it first.",
        }
        "care_missing_changed" {
            CARE_MISSING_CHANGED = "The missing files changed since you looked. Review the list again.",
        }
        "care_all_missing" {
            CARE_ALL_MISSING = "Every file of this source is missing. Change its location, or remove the source instead.",
        }
        "care_source_offline" {
            CARE_SOURCE_OFFLINE = "This source is offline or empty, so nobody can tell which files are really gone. Reconnect it first.",
        }
        "source_plan_partial" {
            SOURCE_PLAN_PARTIAL = "A file plan for this source was only partly executed. Retry it until it completes before changing the source location.",
        }
        "plan_changed" {
            PLAN_CHANGED = "Plan has changed or is not awaiting approval",
            PLAN_MOVED = "Resource location changed during preview. Create a new plan.",
            PLAN_CONTENT_CHANGED = "File content changed since preview. Create a new plan.",
            PLAN_INTEGRITY = "Plan integrity check failed",
        }
        "plan_not_approved" {
            PLAN_NOT_APPROVED = "Preview and approve the exact plan before execution",
        }
        "files_unverified" {
            FILES_UNVERIFIED = "This resource contains missing or unverified files. Reconnect its source and scan it before continuing.",
            FILES_NONE_AVAILABLE = "Resource has no available files",
            FILES_NONE_USABLE = "Resource has no usable files",
        }
        "files_new_unscanned" {
            FILES_NEW_UNSCANNED = "{file} appeared after the last scan. Scan this source first so it moves with the resource.",
        }
        "file_in_use" {
            FILE_IN_USE = "{name} is open in another program. Close it there and try again.",
        }
        "file_not_allowed" {
            FILE_NOT_ALLOWED = "Galroon is not allowed to read or move {name}. Check the permissions of its folder.",
        }
        "file_unreachable" {
            FILE_UNREACHABLE = "{name} cannot be reached. Check that its disk or shared folder is connected.",
        }
        "destination_exists" {
            DESTINATION_EXISTS = "Destination already exists; no file was overwritten",
            DESTINATION_CONFLICT = "Destination conflict: nothing overwritten",
            DESTINATION_OCCUPIED = "Destination is occupied; no files were overwritten",
            DESTINATION_EXISTS_CHOOSE = "Destination already exists. Choose another folder.",
        }
        "destination_exists_at" {
            DESTINATION_EXISTS_AT = "Destination exists: {path}",
        }
        "original_occupied" {
            RESTORE_OCCUPIED = "Original location is occupied. Restore cannot overwrite it.",
            UNDO_RESOURCE_OCCUPIED = "Another catalog resource occupies the original location. Resolve it before undoing this move.",
            UNDO_FILE_OCCUPIED = "Another catalog file occupies an original target path.",
        }
        "original_occupied_at" {
            UNDO_OCCUPIED_AT = "Original location is occupied; undo cannot overwrite it: {path}",
        }
        "managed_folder_offline" {
            MANAGED_FOLDER_OFFLINE = "Reconnect the managed folder before organizing files.",
        }
        "source_offline" {
            HASH_SOURCE_OFFLINE = "A selected source is unavailable. Reconnect it before checking duplicates.",
            UNDO_SOURCE_OFFLINE = "Reconnect the original source folder before undoing this move.",
        }
        "source_changed" {
            SOURCE_CHANGED = "Source changed during verification",
            SOURCE_GONE = "Source disappeared before execution",
            ACQUIRE_SOURCE_CHANGED = "A selected source file changed. Scan the source and refresh the preview.",
            ACQUIRE_QUEUED_CHANGED = "Source changed since this task was queued. Scan the source and create a new task.",
            ACQUIRE_TRANSFER_CHANGED = "Source changed since the transfer was queued. Create a new task.",
            ACQUIRE_CHANGED_DURING = "Source changed during transfer",
            HASH_QUEUED_CHANGED = "Source changed since this check was queued. Scan the source and start a new duplicate check.",
            HASH_OPEN_CHANGED = "Source changed while opening the file",
            HASH_CHANGED = "Source changed during hashing",
            HASH_CATALOG_CHANGED = "Catalog changed while hashing. Scan the source and start a new check.",
            HASH_LOCATION_CHANGED = "Catalog location changed. Start a new duplicate check.",
        }
        "keep_copy_unavailable" {
            KEEP_COPY_QUARANTINED = "The copy to retain is itself in quarantine. Restore it first or choose another copy.",
            KEEP_COPY_IN_PLAN = "The copy to retain is part of another file plan. Finish that plan first, or choose another copy.",
        }
        "copies_differ" {
            COPIES_DIFFER = "Copies do not have identical content",
        }
        "undo_unavailable" {
            UNDO_NO_ORIGIN = "This older plan has no original-location snapshot and cannot be undone automatically.",
            UNDO_MAPPING_CHANGED = "The original source mapping changed. Automatic undo cannot use the old paths.",
            UNDO_CONTENT_CHANGED = "A moved file changed after the original preview. Automatic undo cannot accept changed content.",
            UNDO_MEMBERS_CHANGED = "Resource membership changed. Review its files before undoing this move.",
            UNDO_FILE_MOVED = "A selected file moved or became unavailable. Review the current source before undoing.",
            UNDO_ORIGIN_INTEGRITY = "Original plan integrity check failed",
        }
        "undo_latest_first" {
            UNDO_LATEST_FIRST = "The resource moved again. Undo its latest move first.",
        }
        "undo_not_completed" {
            UNDO_NOT_COMPLETED = "Only a completed organization plan can be undone. Finish its pending operations first.",
        }
        "undo_exists" {
            UNDO_EXISTS = "This move already has an active or completed undo plan. Open that plan instead.",
        }
        "archive_volume_missing" {
            ARCHIVE_VOLUME_MISSING = "A known archive volume is missing or unverified. Reconnect and scan its source.",
        }
        "translation_running" {
            TRANSLATION_RUNNING = "A batch translation is already running",
        }
        "backup_retry_limit" {
            BACKUP_RETRY_LIMIT = "Backup retry is limited to once per hour",
        }
    }
    Full {
        "disk_full" {
            ARCHIVE_NO_SPACE = "Insufficient destination space: need {needed} more bytes; {available} bytes are available.",
            BACKUP_NO_SPACE = "Insufficient backup space: need {needed} bytes, available {available}",
        }
        "collection_disk_full" {
            COLLECTION_DISK_FULL = "The disk that holds the collection is full. This change was not saved.",
        }
    }
    Internal {
        "internal_error" {
            INTERNAL_ERROR = "Internal error",
        }
        "collection_unwritable" {
            COLLECTION_UNWRITABLE = "The collection database cannot be written. Check the disk and its permissions. This change was not saved.",
        }
        "device_identity_invalid" {
            DEVICE_IDENTITY_INVALID = "Local device identity is invalid",
        }
        "credential_storage_unavailable" {
            CREDENTIAL_STORAGE_UNAVAILABLE = "System credential storage is unavailable",
        }
        "move_failed" {
            MOVE_FAILED = "Move {from} to {to} failed: {reason}",
        }
    }
    Busy {
        "collection_locked" {
            COLLECTION_LOCKED = "The collection database is busy. Retry in a moment.",
        }
    }
    Provider {
        "vndb_unreachable" {
            VNDB_UNREACHABLE = "VNDB could not be reached within 8 seconds. Try again later.",
        }
        "vndb_refused" {
            VNDB_REFUSED = "VNDB returned {status}. Try again later.",
            VNDB_REFUSED_METADATA = "VNDB returned {status}; try again later",
        }
        "vndb_unreadable" {
            VNDB_UNREADABLE = "VNDB returned an unreadable response",
            VNDB_NO_RESULTS = "VNDB returned no results field",
            VNDB_NO_TITLE = "VNDB response has no title",
        }
        "bangumi_unreachable" {
            BANGUMI_UNREACHABLE = "Bangumi is unavailable. Your local changes are saved; retry sync later.",
        }
        "bangumi_rejected" {
            BANGUMI_REJECTED = "Bangumi authorization failed. Reconnect with a valid personal token.",
            BANGUMI_TOKEN_GONE = "Bangumi token is unavailable. Reconnect your account.",
        }
        "bangumi_rate_limit" {
            BANGUMI_RATE_LIMIT = "Bangumi rate limit reached. Retry sync later.",
        }
        "bangumi_search_failed" {
            BANGUMI_SEARCH_FAILED = "Bangumi did not answer this search. Try again later.",
        }
        "steam_search_failed" {
            STEAM_SEARCH_FAILED = "Steam did not answer this search. Try again later.",
        }
        "bangumi_failed" {
            BANGUMI_FAILED = "Bangumi request failed ({status}). Retry sync later.",
        }
        "dlsite_failed" {
            DLSITE_FAILED = "DLsite returned HTTP {status} for {code}",
        }
        "dlsite_search_failed" {
            DLSITE_SEARCH_FAILED = "DLsite search returned HTTP {status}",
        }
        "steam_failed" {
            STEAM_FAILED = "Steam returned HTTP {status}",
        }
        "artwork_unavailable" {
            ARTWORK_UNAVAILABLE = "Artwork download unavailable",
            ARTWORK_FAILED = "Artwork download failed",
            ARTWORK_INTERRUPTED = "Artwork download interrupted",
        }
        "translation_failed" {
            TRANSLATION_FAILED = "LLM translation failed: {reason}",
        }
        "translation_test_failed" {
            TRANSLATION_TEST_FAILED = "Connection test failed: {reason}",
        }
        "translation_empty" {
            TRANSLATION_EMPTY = "LLM returned an empty translation",
            TRANSLATION_TEST_EMPTY = "Provider returned an empty reply",
        }
    }
    Invalid {
        "archive_tool_missing" {
            ARCHIVE_TOOL_MISSING = "Archive helper is unavailable",
            ARCHIVE_TOOL_MISSING_COPY = "Archive helper unavailable",
            ARCHIVE_TOOL_NEEDED = "Archive helper is required to verify multipart completeness",
        }
        "archive_unreadable" {
            ARCHIVE_UNREADABLE = "Archive cannot be read: a password, missing volume, or supported format may be required",
        }
        "archive_extract_failed" {
            ARCHIVE_EXTRACT_FAILED = "Extraction failed. Check password, volumes and available space.",
        }
        "archive_verify_failed" {
            ARCHIVE_VERIFY_FAILED = "Archive volume verification failed. Check for a missing last volume, damaged data or a required password.",
        }
        "archive_unsafe" {
            ARCHIVE_UNSAFE_PATH = "Archive has an unsafe path",
            ARCHIVE_RESERVED_NAME = "Archive uses a reserved Windows filename",
            ARCHIVE_LINKS = "Archive contains links; extraction requires manual review",
            ARCHIVE_DUPLICATE_PATHS = "Archive contains duplicate or case-conflicting paths",
            ARCHIVE_FILE_AS_FOLDER = "Archive file conflicts with a directory",
        }
        "archive_empty" {
            ARCHIVE_EMPTY = "No extractable files were found",
            ARCHIVE_NONE_FOUND = "No supported archive entry found. Files are staged; retry as copy-only.",
        }
    }
    Notice {
        "match_search_incomplete" {
            MATCH_SEARCH_INCOMPLETE = "Search incomplete. Refresh when VNDB is available.",
        }
        "match_too_many" {
            MATCH_TOO_MANY = "VNDB has too many works with this name to be sure. Choose the work manually.",
        }
        "match_no_title" {
            MATCH_NO_TITLE = "No usable work title in this resource.",
        }
        "match_dlsite_failed" {
            MATCH_DLSITE_FAILED = "DLsite lookup failed ({reason}). Choose the work manually.",
        }
        "match_no_candidate" {
            MATCH_NO_CANDIDATE = "No VNDB candidate found.",
        }
        "match_ambiguous" {
            MATCH_AMBIGUOUS = "Multiple works have equally strong evidence.",
        }
        "match_partial_title" {
            MATCH_PARTIAL_TITLE = "Only a partial title matches; the subtitle or edition needs confirmation.",
        }
        "match_number_conflict" {
            MATCH_NUMBER_CONFLICT = "The title and candidate have different sequel numbers.",
        }
        "match_weak" {
            MATCH_WEAK = "The name is too short or the candidate evidence is not exact.",
        }
        "match_missing_titles" {
            MATCH_MISSING_TITLES = "Source title evidence is missing.",
        }
        "match_unreadable_title" {
            MATCH_UNREADABLE_TITLE = "Source title cannot be interpreted.",
        }
        "match_release_conflict" {
            MATCH_RELEASE_CONFLICT = "The folder's brand and release date belong to a different work with the same name.",
        }
        "match_other_name" {
            MATCH_OTHER_NAME = "A different source name needs review: {name}",
        }
        "match_not_checked" {
            MATCH_NOT_CHECKED = "Not checked against VNDB yet.",
        }
        "match_done" {
            MATCH_DONE = "Matching complete. Uncertain resources remain Unmatched.",
        }
        "match_turned_off" {
            MATCH_TURNED_OFF = "Automatic matching was turned off",
        }
        "match_superseded" {
            MATCH_SUPERSEDED = "Superseded by newer automatic matching run",
        }
        "scan_done" {
            SCAN_DONE = "Scan complete",
        }
        "scan_done_with_errors" {
            SCAN_DONE_WITH_ERRORS = "Scan completed with errors. Some folders could not be read.",
        }
        "scan_name_skipped" {
            SCAN_NAME_SKIPPED = "File name is not valid UTF-8 and was skipped: {name}",
        }
        "job_interrupted" {
            JOB_INTERRUPTED = "Core restarted. Resume when ready.",
        }
        "download_interrupted" {
            DOWNLOAD_INTERRUPTED = "Core stopped. The download continues by itself after it starts again.",
        }
        "job_superseded" {
            JOB_SUPERSEDED = "Source mapping changed. Start a new task; previous staging is retained.",
        }
        "job_source_removed" {
            JOB_SOURCE_REMOVED = "The source was removed from the collection.",
        }
        "job_stopped" {
            JOB_STOPPED = "Task stopped at a safe checkpoint",
        }
        "job_crashed" {
            JOB_CRASHED = "Task stopped unexpectedly: {reason}",
        }
        "hash_done" {
            HASH_DONE = "Duplicate check complete. Review results in Quarantine.",
        }
        "files_missing" {
            FILES_MISSING = "{missing} files missing after enumeration; {unverified} files not yet verified. Review the source and scan before changing files.",
        }
        "watch_first_scan" {
            WATCH_FIRST_SCAN = "Scan to cover changes before watching began.",
        }
        "source_needs_scan" {
            SOURCE_NEEDS_SCAN = "This source needs a complete scan before its contents are verified.",
        }
    }
    Busy {
        "sync_busy" {
            VNDB_SYNC_BUSY = "VNDB sync is busy. Retry in a moment.",
            BANGUMI_SYNC_BUSY = "Bangumi sync is busy. Retry in a moment.",
        }
    }
    Conflict {
        "sync_preview_changed" {
            BANGUMI_PREVIEW_EXPIRED = "Bangumi preview expired. Preview again.",
            BANGUMI_STATUS_CHANGED = "Bangumi status changed after preview. Preview again.",
            BANGUMI_NOT_EQUAL = "Statuses are no longer equal",
            VNDB_PREVIEW_EXPIRED = "VNDB preview expired. Preview again.",
            VNDB_VALUE_CHANGED = "VNDB value changed after preview. Preview again.",
            VNDB_NOT_EQUAL = "Values are no longer equal",
            VNDB_PREVIEW_CHANGED = "VNDB preview changed. Preview again.",
            VNDB_STATE_CHANGED = "VNDB or local state changed. Preview again.",
            VNDB_PAGES_CHANGED = "VNDB list changed during pagination",
            FAVOURITES_CHANGED = "The favourites to sync changed. Look through them again.",
        }
        "sync_other_account" {
            BANGUMI_OTHER_ACCOUNT = "Disconnect the current Bangumi account before switching accounts",
            VNDB_OTHER_ACCOUNT = "Disconnect the current VNDB account before switching accounts",
        }
        "sync_review_first" {
            BANGUMI_REVIEW_FIRST = "Review the first sync before enabling automatic sync",
            FAVOURITES_NOT_READY = "Bangumi favourites are still being compared. Review them when that is done.",
        }
        "sync_restore_first" {
            SYNC_RESTORE_FIRST = "Restore this hidden card before syncing",
        }
        "favourite_pair_taken" {
            FAVOURITE_PAIR_TAKEN = "This Bangumi entry already belongs to {name}",
        }
        "sync_card_exists" {
            BANGUMI_CARD_EXISTS = "This Bangumi subject already has a card. Use Group works to attach the local resources to that card.",
            VNDB_CARD_EXISTS = "This VNDB subject already has a card. Use Group works to attach the local resources to that card.",
            SYNC_CARD_EXISTS = "This subject already has a local card",
            VNDB_CARD_DUPLICATE = "Link the existing VNDB card instead of creating a duplicate",
        }
        "sync_card_other_work" {
            SYNC_CARD_OTHER_WORK = "This card belongs to a different VNDB work",
        }
        "merge_both_synced" {
            MERGE_BOTH_SYNCED = "Both works have VNDB sync links. Unlink one before merging.",
            MERGE_SYNC_DIFFERENT = "Cannot merge sync links for different VNDB works",
        }
    }
    Invalid {
        "sync_token_invalid" {
            BANGUMI_TOKEN_INVALID = "Enter a valid Bangumi personal token",
            VNDB_TOKEN_INVALID = "Enter a valid VNDB personal token",
        }
        "vndb_token_permissions" {
            VNDB_TOKEN_PERMISSIONS = "VNDB token requires listread and listwrite permissions",
        }
        "sync_link_first" {
            SYNC_LINK_FIRST = "Link a local work before uploading",
        }
        "sync_choose_work" {
            SYNC_CHOOSE_WORK = "Choose a local work",
            SYNC_CHOOSE_CANDIDATE = "Choose a matching candidate or link from the work page",
        }
        "sync_not_linked" {
            BANGUMI_NOT_LINKED = "Work is not linked to Bangumi",
            VNDB_NOT_LINKED = "Work is not linked to VNDB",
        }
        "sync_hide_only_empty" {
            SYNC_HIDE_ONLY_EMPTY = "Only cards without local resources can be hidden here",
        }
        "sync_ignore_only_unlinked" {
            SYNC_IGNORE_ONLY_UNLINKED = "Only unlinked subjects can be ignored",
        }
        "sync_no_status" {
            BANGUMI_NO_STATUS = "Bangumi has no collection status for this work",
            VNDB_NO_STATUS = "VNDB has no collection status for this work",
            VNDB_NO_STATUS_TO_CLEAR = "No VNDB status to clear",
        }
        "sync_status_ambiguous" {
            SYNC_STATUS_AMBIGUOUS = "VNDB has no unambiguous play status. Choose the local status explicitly.",
        }
        "sync_cannot_clear" {
            BANGUMI_CANNOT_CLEAR = "Bangumi cannot clear a collection status",
        }
        "bangumi_link_invalid" {
            BANGUMI_LINK_NEEDED = "Enter a Bangumi subject URL or numeric ID",
            BANGUMI_LINK_INVALID = "Enter a Bangumi subject URL",
            BANGUMI_ID_INVALID = "Invalid Bangumi subject ID",
        }
        "favourite_pair_invalid" {
            FAVOURITE_PAIR_INVALID = "A VNDB character goes with a Bangumi character page, and a person or company with a person page",
        }
        "vndb_link_invalid" {
            VNDB_LINK_NEEDED = "Enter a VNDB URL or v ID",
            VNDB_LINK_ID = "Enter a VNDB visual novel ID such as v17",
            VNDB_LINK_INVALID = "Enter a VNDB visual novel URL",
        }
        "suggestions_unverified" {
            SUGGESTIONS_UNVERIFIED = "Only verified suggestions may be batch confirmed",
        }
    }
    Provider {
        "vndb_sync_unreachable" {
            VNDB_SYNC_UNREACHABLE = "VNDB is unavailable. Retry sync later.",
        }
        "vndb_rejected" {
            VNDB_REJECTED = "VNDB authorization failed. Reconnect with listread and listwrite permissions.",
            VNDB_TOKEN_GONE = "VNDB token is unavailable. Reconnect your account.",
        }
        "vndb_rate_limit" {
            VNDB_RATE_LIMIT = "VNDB rate limit reached. Retry sync later.",
        }
        "vndb_sync_failed" {
            VNDB_SYNC_FAILED = "VNDB request failed ({status}). Retry sync later.",
        }
    }
}

/// A sentence recognised from its text, with the values of its parts.
#[derive(Debug)]
pub struct Found {
    pub message: &'static Message,
    pub params: Vec<(&'static str, String)>,
}
impl Found {
    pub fn params(&self) -> Value {
        self.params.iter().map(|(name, value)| ((*name).to_owned(), json!(value))).collect()
    }
}
/// `text` as the values of a pattern's parts, or None when it is a different sentence.
fn parts(pattern: &'static str, text: &str) -> Option<Vec<(&'static str, String)>> {
    let mut out = Vec::new();
    let (first, mut pattern) = pattern.split_once('{')?;
    let mut text = text.strip_prefix(first)?;
    loop {
        let (name, rest) = pattern.split_once('}')?;
        let (literal, next) = rest.split_once('{').map_or((rest, None), |(a, b)| (a, Some(b)));
        let end = match next {
            None => text.strip_suffix(literal)?.len(),
            Some(_) => text.find(literal)?,
        };
        out.push((name, text[..end].to_owned()));
        let Some(next) = next else { return Some(out) };
        text = &text[end + literal.len()..];
        pattern = next;
    }
}
/// The entry that `text` came from, whether this Core or an older one wrote it.
pub fn find(text: &str) -> Option<Found> {
    static INDEX: OnceLock<(HashMap<&'static str, &'static Message>, Vec<&'static Message>)> =
        OnceLock::new();
    let (whole, patterns) = INDEX.get_or_init(|| {
        let (patterns, whole): (Vec<_>, Vec<_>) = ALL.iter().partition(|m| m.text.contains('{'));
        (whole.into_iter().map(|m: &Message| (m.text, m)).collect(), patterns)
    });
    if let Some(message) = whole.get(text) {
        return Some(Found { message, params: vec![] });
    }
    patterns.iter().find_map(|m| Some(Found { message: m, params: parts(m.text, text)? }))
}
/// For a text kept in the catalog: puts `<field>_code`, and `<field>_params` when it has parts, beside the text.
pub fn label(item: &mut Value, field: &str) {
    if let Some(found) = item[field].as_str().and_then(find) {
        item[format!("{field}_code")] = json!(found.message.code);
        if !found.params.is_empty() {
            item[format!("{field}_params")] = found.params();
        }
    }
}
/// SQLite's own words for what a person can run into. Its other errors are faults in Core and stay as they are.
pub fn from_sqlite(text: &str) -> Option<Message> {
    Some(match text {
        "Query returned no rows" => NOT_FOUND,
        "database is locked" | "database table is locked" => COLLECTION_LOCKED,
        "database or disk is full" => COLLECTION_DISK_FULL,
        "disk I/O error" | "attempt to write a readonly database" | "unable to open database file" => {
            COLLECTION_UNWRITABLE
        }
        "UNIQUE constraint failed: roots.path" => SOURCE_EXISTS,
        _ if text.starts_with("UNIQUE constraint failed") => ALREADY_EXISTS,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeMap, BTreeSet};
    #[test]
    fn every_sentence_is_found_by_its_own_text_and_no_other() {
        for m in ALL {
            let mut filled = m.text.to_owned();
            let mut wanted = Vec::new();
            while let Some((before, rest)) = filled.clone().split_once('{') {
                let (name, after) = rest.split_once('}').unwrap();
                wanted.push((name.to_owned(), format!("value of {name}")));
                filled = format!("{before}value of {name}{after}");
            }
            let found = find(&filled).unwrap_or_else(|| panic!("{filled} is not found"));
            assert_eq!(found.message.text, m.text);
            let params = found.params.into_iter().map(|(n, v)| (n.to_owned(), v)).collect::<Vec<_>>();
            assert_eq!(params, wanted);
        }
        assert!(find("Something nobody registered").is_none());
    }
    #[test]
    fn texts_are_unique_and_a_code_means_one_thing() {
        let mut texts = BTreeSet::new();
        let mut codes = BTreeMap::new();
        for m in ALL {
            assert!(texts.insert(m.text), "{} is listed twice", m.text);
            assert_eq!(*codes.entry(m.code).or_insert(m.kind), m.kind, "{} has two kinds", m.code);
            let plain = m.code.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
            assert!(plain, "{} should be lower_snake_case", m.code);
            // The app closes its session on this one.
            assert_ne!(m.code, "collection_changed");
        }
    }
    #[tokio::test]
    async fn answers_carry_status_code_and_parts_and_hide_sqlites_words() {
        async fn answer(text: &str) -> (u16, Value) {
            let response = crate::ApiError(text.into()).into_response();
            let status = response.status().as_u16();
            let body = axum::body::to_bytes(response.into_body(), 4096).await.unwrap();
            (status, serde_json::from_slice(&body).unwrap())
        }
        let (status, body) = answer(WORK_CHANGED.text).await;
        assert_eq!(
            (status, &body["code"], &body["error"]),
            (409, &json!("revision_conflict"), &json!(WORK_CHANGED.text))
        );
        assert!(body.get("params").is_none());
        let (status, body) = answer(&ARCHIVE_NO_SPACE.with(&[("needed", &7), ("available", &3)])).await;
        assert_eq!((status, &body["code"]), (507, &json!("disk_full")));
        assert_eq!(body["params"], json!({"needed":"7","available":"3"}));
        let missing = rusqlite::Error::QueryReturnedNoRows.to_string();
        let (status, body) = answer(&missing).await;
        assert_eq!(
            (status, &body["code"], &body["error"]),
            (404, &json!("not_found"), &json!(NOT_FOUND.text))
        );
        let (status, body) = answer("UNIQUE constraint failed: roots.path").await;
        assert_eq!((status, &body["code"]), (409, &json!("source_exists")));
        assert_eq!(answer("A sentence of its own").await, (400, json!({"error":"A sentence of its own"})));
    }
    /// The app reads this list to know older Cores by their sentences and to check its translations.
    /// After a change here, run the test once with GALROON_UPDATE_MESSAGES=1.
    #[test]
    fn the_apps_copy_of_the_list_is_current() {
        let mut codes: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
        for m in ALL {
            codes.entry(m.code).or_default().push(m.text);
        }
        let current = serde_json::to_string_pretty(&codes).unwrap() + "\n";
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/core/coreMessages.json");
        if std::env::var_os("GALROON_UPDATE_MESSAGES").is_some() {
            std::fs::write(&path, &current).unwrap();
        }
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            current,
            "run once with GALROON_UPDATE_MESSAGES=1"
        );
    }
}
