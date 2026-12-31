/// A pattern compiled once, however often the line runs.
macro_rules! re {
    ($pattern:literal) => {{
        static PATTERN: std::sync::LazyLock<regex::Regex> =
            std::sync::LazyLock::new(|| regex::Regex::new($pattern).unwrap());
        &*PATTERN
    }};
}
pub(crate) use re;

pub mod access;
pub mod acquire;
mod acquire_issues;
pub mod active_collection;
pub mod archive_manifest;
mod archive_process;
pub mod artwork;
pub mod artwork_cache;
pub mod artwork_library;
pub mod artwork_offline;
mod artwork_queue;
mod artwork_references;
pub mod auto_fill;
pub mod automatch;
pub mod backup;
pub mod backup_schedule;
pub mod bangumi;
pub mod catalog_changes;
pub mod checkpoint;
pub mod collection_catalog;
pub mod collection_download;
pub mod collection_profiles;
pub mod collection_query;
pub mod context;
pub mod custom_tags;
pub mod db;
pub mod diagnostics;
pub mod discovery;
pub mod discovery_relations;
pub mod dlsite;
pub mod edition_membership;
pub mod edition_options;
pub mod editions;
pub mod entity_favourites;
pub mod entity_overrides;
pub mod entity_tags;
pub mod exploration;
pub mod file_audit;
mod file_tree;
pub mod filing;
pub mod finder;
pub mod grouping;
pub mod hashing;
pub mod info;
pub mod issue_scan;
pub mod issues;
pub mod job_history;
pub mod job_summary;
pub mod lan_client;
pub mod lan_proxy;
pub mod lan_tls;
pub mod library_care;
pub mod list_shelf;
pub mod lists;
pub mod local_copies;
pub mod local_transfer;
mod managed_root;
pub mod manual_profile;
pub mod match_history;
pub mod matching;
pub mod membership;
pub mod metadata;
pub mod metadata_defaults;
mod moves;
pub mod multipart;
pub mod network;
pub mod organize_batch;
pub mod pairing;
pub mod permissions;
pub mod plans;
mod progress;
mod read_pool;
pub mod relation_correction_index;
pub mod relation_correction_store;
pub mod relation_corrections;
pub mod relation_editor;
pub mod relation_overrides;
pub mod relation_projection;
pub mod release_calendar;
#[cfg_attr(not(unix), allow(dead_code))]
pub mod remote;
mod removed_works;
pub mod resource_catalog;
pub mod resource_kinds;
pub mod resource_members_page;
pub mod resource_page;
pub mod roots;
pub mod say;
pub mod scan;
pub mod second_factor;
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
mod secret_files;
mod services;
pub mod smart_facts;
pub mod smart_lists;
mod smart_organization;
pub mod smart_relations;
pub mod smart_rules;
pub mod smart_snapshots;
pub mod smart_updates;
mod source_issues;
pub mod split_private;
pub mod steam;
pub mod steam_links;
pub mod suggestions;
mod tag_batches;
mod timeline;
pub mod translation;
pub mod trial;
pub mod undo;
pub mod updates;
#[cfg(test)]
mod upgrade_tests;
mod vndb_rate;
mod vndb_scores;
pub mod vndb_sync;
pub mod watching;
pub mod web_projection;
pub mod work_catalog;
pub use services::Services;
pub mod core_host;
#[cfg(windows)]
pub mod local_core;
#[cfg(unix)]
pub mod owner_cli;
#[cfg(unix)]
pub mod unix_core;
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::path::PathBuf;
use tower_http::cors::{AllowOrigin, CorsLayer};

#[derive(Clone)]
pub struct App {
    pub vndb_sync_task: std::sync::Arc<std::sync::Mutex<Option<tokio::task::AbortHandle>>>,
    pub vndb_sync_gate: std::sync::Arc<tokio::sync::Mutex<()>>,
    pub bangumi_gate: std::sync::Arc<tokio::sync::Mutex<()>>,
    pub finder: std::sync::Arc<finder::Finder>,
    pub(crate) statistics: std::sync::Arc<vndb_scores::Activity>,
    pub library_info: std::sync::Arc<info::State>,
    pub updates: std::sync::Arc<updates::Updates>,
    pub backup_schedule: std::sync::Arc<backup_schedule::Schedule>,
    pub translation_batch: std::sync::Arc<translation::BatchRunner>,
    pub device: context::Device,
    pub instance_id: String,
    pub db: db::Db,
    pub token: String,
    pub state_dir: PathBuf,
    pub data_root: PathBuf,
    pub device_dir: PathBuf,
    pub network: Option<network::NetworkSettings>,
    pub remote: std::sync::Arc<remote::Remote>,
    pub process_lock: std::sync::Arc<std::fs::File>,
    pub mutation_lock: std::sync::Arc<std::sync::Mutex<()>>,
    pub login_gate: std::sync::Arc<tokio::sync::Semaphore>,
    pub relaunch:
        std::sync::Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<backup::RelaunchRequest>>>>,
    pub self_update_restart: std::sync::Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<()>>>>,
    pub protected_dirs: std::sync::Arc<std::sync::Mutex<Vec<PathBuf>>>,
}
/// Lock a std mutex, recovering the guard if a panicking holder poisoned it, so one panic doesn't take every later request down.
pub trait LockExt<T> {
    fn lock_or_recover(&self) -> std::sync::MutexGuard<'_, T>;
}
impl<T> LockExt<T> for std::sync::Mutex<T> {
    fn lock_or_recover(&self) -> std::sync::MutexGuard<'_, T> {
        self.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}
pub struct ApiError(pub String);
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        diagnostics::record("error", "api.error", &self.0, None);
        say::respond(&self.0)
    }
}
impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        Self(e.to_string())
    }
}
impl From<String> for ApiError {
    fn from(e: String) -> Self {
        Self(e)
    }
}
type Result<T> = std::result::Result<Json<T>, ApiError>;
fn auth(a: &App, h: &HeaderMap) -> std::result::Result<(), ApiError> {
    access::authenticate(a, h)?;
    Ok(())
}
/// Read the catalog on a blocking thread through the read pool: neither a busy writer nor slow SQL can then
/// hold a tokio worker, so /api/health, shutdown and other requests keep going.
pub(crate) async fn read_blocking<T: Send + 'static>(
    a: &App,
    read: impl FnOnce(&rusqlite::Connection) -> std::result::Result<T, ApiError> + Send + 'static,
) -> std::result::Result<T, ApiError> {
    let db = a.db.clone();
    off_thread(move || read(&db.read())).await
}
/// Run catalog or file work that blocks away from the async workers.
pub(crate) async fn off_thread<T: Send + 'static>(
    work: impl FnOnce() -> std::result::Result<T, ApiError> + Send + 'static,
) -> std::result::Result<T, ApiError> {
    tokio::task::spawn_blocking(work).await.map_err(|e| ApiError(e.to_string()))?
}
/// [`read_blocking`] for any authenticated caller.
pub(crate) async fn blocking_read<T: Send + 'static>(
    a: &App,
    h: &HeaderMap,
    read: impl FnOnce(&rusqlite::Connection) -> std::result::Result<T, ApiError> + Send + 'static,
) -> std::result::Result<T, ApiError> {
    let (a, h) = (a.clone(), h.clone());
    off_thread(move || {
        auth(&a, &h)?;
        read(&a.db.read())
    })
    .await
}
impl App {
    /// Record another server directory (such as the owner control socket's) that sources and destinations must stay clear of.
    pub fn protect_dir(&self, dir: &std::path::Path) {
        self.protected_dirs.lock_or_recover().push(dir.to_path_buf());
    }
    /// Directories holding the collection database, device identity, TLS keys, credentials or control sockets.
    pub(crate) fn protected(&self) -> Vec<PathBuf> {
        let mut dirs = vec![self.state_dir.clone(), self.data_root.clone(), self.device_dir.clone()];
        dirs.extend(self.protected_dirs.lock_or_recover().iter().cloned());
        dirs.extend(updates::runtime_dir());
        dirs
    }
}
fn path_key(p: &std::path::Path) -> Vec<std::ffi::OsString> {
    p.components()
        .map(|c| {
            if cfg!(windows) {
                c.as_os_str().to_string_lossy().to_lowercase().into()
            } else {
                c.as_os_str().to_os_string()
            }
        })
        .collect()
}
/// Refuse a canonical user-chosen folder that is inside, equal to, or contains a protected directory.
/// Otherwise any authenticated device could scan or write the Core's secrets, which only the owner may read.
pub(crate) fn refuse_protected(
    path: &std::path::Path,
    protected: &[PathBuf],
) -> std::result::Result<(), String> {
    let key = path_key(path);
    for dir in protected {
        let dir = scan::canonical(dir).unwrap_or_else(|_| dir.clone());
        let other = path_key(&dir);
        if !other.is_empty() && (key.starts_with(&other) || other.starts_with(&key)) {
            return Err(say::FOLDER_IS_PROTECTED.into());
        }
    }
    Ok(())
}
pub fn initialize(dir: PathBuf) -> std::result::Result<App, String> {
    let device_dir = dir.clone();
    initialize_with_device(dir, &device_dir)
}
pub fn initialize_with_device(
    dir: PathBuf,
    device_dir: &std::path::Path,
) -> std::result::Result<App, String> {
    let device = context::device(device_dir)?;
    trial::opened(device_dir);
    let network = if trial::on() { None } else { network::NetworkSettings::load(device_dir)? };
    let remote = if trial::on() { Default::default() } else { remote::Remote::load(device_dir) };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("core.lock"))
        .map_err(|e| e.to_string())?;
    fs2::FileExt::try_lock_exclusive(&lock).map_err(|_| "This collection is already open in another Core")?;
    let db = db::open(&dir.join("library.sqlite")).map_err(|e| e.to_string())?;
    db.lock()
        .map_err(|e| e.to_string())?
        .execute("DELETE FROM settings WHERE key='local_token'", [])
        .map_err(|e| e.to_string())?;
    collection_profiles::migrate(&dir, &mut *db.lock().map_err(|e| e.to_string())?)?;
    let token = format!("{}{}", db::id(), db::id());
    db.lock()
        .map_err(|e| e.to_string())?
        .execute("UPDATE plans SET state='partial' WHERE state='executing'", [])
        .map_err(|e| e.to_string())?;
    issues::refresh(&*db.lock().map_err(|e| e.to_string())?)?;
    Ok(App {
        vndb_sync_task: Default::default(),
        vndb_sync_gate: Default::default(),
        bangumi_gate: Default::default(),
        finder: Default::default(),
        statistics: Default::default(),
        library_info: Default::default(),
        updates: updates::Updates::load(device_dir),
        backup_schedule: backup_schedule::Schedule::load(device_dir),
        translation_batch: Default::default(),
        device,
        device_dir: device_dir.to_path_buf(),
        network,
        remote: std::sync::Arc::new(remote),
        instance_id: db::id(),
        db,
        token,
        data_root: dir.clone(),
        state_dir: dir,
        process_lock: std::sync::Arc::new(lock),
        mutation_lock: Default::default(),
        login_gate: std::sync::Arc::new(tokio::sync::Semaphore::new(1)),
        relaunch: Default::default(),
        self_update_restart: Default::default(),
        protected_dirs: Default::default(),
    })
}
/// WebView origins trusted on loopback. The Vite dev server (port 1420) is trusted only in debug builds.
#[cfg(debug_assertions)]
pub(crate) const APP_ORIGINS: &[&str] =
    &["http://tauri.localhost", "tauri://localhost", "http://localhost:1420", "http://127.0.0.1:1420"];
#[cfg(not(debug_assertions))]
pub(crate) const APP_ORIGINS: &[&str] = &["http://tauri.localhost", "tauri://localhost"];
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Transport {
    Loopback,
    Lan,
    /// Through whatever the owner put in front for use outside the home. See [`remote`].
    Remote,
}
pub fn router(app: App) -> Router {
    router_for(app, Transport::Loopback)
}
pub fn router_for(app: App, transport: Transport) -> Router {
    let origins = match transport {
        Transport::Loopback => AllowOrigin::list(APP_ORIGINS.iter().map(|s| s.parse().unwrap())),
        Transport::Lan | Transport::Remote => AllowOrigin::predicate(|origin, request| {
            request
                .headers
                .get(axum::http::header::HOST)
                .and_then(|h| h.to_str().ok())
                .is_some_and(|host| origin.as_bytes() == format!("https://{host}").as_bytes())
        }),
    };
    let router = Router::new()
        .route(
            "/api/health",
            // Anyone outside can ask this one, so there it does not say which version runs.
            get(|axum::Extension(transport): axum::Extension<Transport>| async move {
                Json(match transport {
                    Transport::Remote => json!({"name":"Galroon"}),
                    _ => json!({"name":"Galroon","version":env!("CARGO_PKG_VERSION")}),
                })
            }),
        )
        .route("/api/vndb_sync", get(vndb_sync::get))
        .route("/api/vndb_sync/connect", post(vndb_sync::connect))
        .route("/api/vndb_sync/disconnect", post(vndb_sync::disconnect))
        .route("/api/vndb_sync/preview", post(vndb_sync::preview))
        .route("/api/vndb_sync/apply", post(vndb_sync::apply))
        .route("/api/vndb_sync/settings", post(vndb_sync::settings))
        .route("/api/vndb_sync/link", post(vndb_sync::link))
        .route("/api/vndb_sync/hide", post(vndb_sync::hide))
        .route("/api/vndb_sync/rating", post(vndb_sync::rating))
        .route("/api/bangumi", get(bangumi::get))
        .route("/api/bangumi/connect", post(bangumi::connect))
        .route("/api/bangumi/disconnect", post(bangumi::disconnect))
        .route("/api/bangumi/preview", post(bangumi::preview))
        .route("/api/bangumi/apply", post(bangumi::apply))
        .route("/api/bangumi/settings", post(bangumi::settings))
        .route("/api/bangumi/link", post(bangumi::link))
        .route("/api/bangumi/hide", post(bangumi::hide))
        .route("/api/bangumi/favourites", get(bangumi::favourites::get))
        .route("/api/bangumi/favourites/settings", post(bangumi::favourites::settings))
        .route("/api/bangumi/favourites/confirm", post(bangumi::favourites::confirm))
        .route("/api/bangumi/favourites/skip", post(bangumi::favourites::skip))
        .route("/api/bangumi/favourites/link", post(bangumi::favourites::link))
        .route("/api/bangumi/favourites/check", post(bangumi::favourites::check))
        .route("/api/bangumi/vndb", post(bangumi::vndb::set))
        .route("/api/bangumi/vndb/{work_id}", get(bangumi::vndb::get))
        .route("/api/context", get(context::get).post(context::update))
        .route("/api/context/device", post(context::update_device))
        .route("/api/release-calendar", get(release_calendar::get))
        .route("/api/updates", get(updates::get))
        .route("/api/updates/check", post(updates::check))
        .route("/api/updates/settings", post(updates::settings))
        .route("/api/updates/apply", post(updates::apply))
        .route(
            "/api/translation/settings",
            get(translation::get_settings).post(translation::save_settings_route),
        )
        .route("/api/translation/test", post(translation::test_connection))
        .route("/api/translations/batch", get(translation::batch_status).post(translation::start_batch))
        .route("/api/translations/batch/cancel", post(translation::cancel_batch))
        .route("/api/term-names", get(translation::terms::get).post(translation::terms::save))
        .route("/api/term-names/list", get(translation::terms::list))
        .route("/api/term-names/fill", post(translation::terms::fill))
        .route(
            "/api/translations/work/{id}",
            get(translation::get_work_translation)
                .post(translation::translate_work)
                .delete(translation::delete_work_translation),
        )
        .route(
            "/api/translations/character/{id}",
            get(translation::get_character_translation)
                .post(translation::translate_character)
                .delete(translation::delete_character_translation),
        )
        .route("/api/access/status", get(access::status))
        .route("/api/access/me", get(access::me))
        .route("/api/access/setup", post(access::configure))
        .route("/api/access/password", post(access::change_password))
        .route("/api/access/login", post(access::web_login_from))
        .route("/api/access/logout", post(access::logout))
        .route("/api/access/pairing", post(access::pairing))
        .route("/api/access/pair", post(access::pair_from))
        .route("/api/access/pair-web", post(access::pair_web))
        .route("/api/access/pairing-codes", get(access::pairing_codes))
        .route("/api/access/pairing-codes/{id}/revoke", post(access::revoke_pairing_code))
        .route("/api/access/network", get(access::network_show).post(access::network_set))
        .route("/api/access/browsers", get(access::browsers))
        .route("/api/access/browsers/{id}/revoke", post(access::revoke_browser))
        .route("/api/access/assistants", get(access::assistants))
        .route("/api/access/assistants/pairing", post(access::pair_assistant))
        .route("/api/access/assistants/{id}/permission", post(access::assistant_permission))
        .route("/api/access/assistants/{id}/revoke", post(access::revoke_assistant))
        .route("/api/access/devices", get(access::devices))
        .route("/api/access/devices/{id}/revoke", post(access::revoke))
        .route("/api/access/devices/{id}/permission", post(access::permission))
        .route("/api/changes", get(catalog_changes::read))
        .route("/api/dashboard", get(dashboard))
        .route("/api/roots", get(roots).post(add_root))
        .route("/api/roots/{id}/watch", get(watch_status).post(configure_watch))
        .route("/api/roots/{id}/remap/preview", post(preview_root_remap))
        .route("/api/roots/{id}/remap", post(remap_root))
        .route("/api/roots/{id}/remove/preview", post(library_care::preview_removal))
        .route("/api/roots/{id}/remove", post(library_care::remove_source))
        .route("/api/files/missing", get(library_care::missing))
        .route("/api/files/missing/clear", post(library_care::clear_missing))
        .route("/api/files/skipped", get(library_care::skipped))
        .route("/api/scans", post(start_scan))
        .route("/api/jobs", get(job_history::list))
        .route("/api/jobs/{id}", get(job_history::detail))
        .route("/api/timeline", get(timeline::list))
        .route("/api/issues/{id}/task", get(acquire_issues::task))
        .route("/api/jobs/{id}/{action}", post(control_job))
        .route("/api/resources/page", get(resource_page::read))
        .route("/api/resources", get(resources))
        .route("/api/works", get(work_catalog::list).post(create_work))
        .route("/api/works/lookup", get(work_catalog::lookup))
        .route("/api/works/{id}/assets", get(work_catalog::assets))
        .route("/api/collection", get(collection_catalog::get))
        .route("/api/statistics", get(collection_catalog::statistics::get))
        .route("/api/search", get(finder::get))
        .route("/api/search/online", get(finder::online::get))
        .route("/api/collection/selection", post(collection_catalog::selection))
        .route("/api/issues", get(issues::list))
        .route("/api/issues/{id}", post(issues::edit))
        .route("/api/diagnostics", get(diagnostics::read))
        .route(
            "/api/vns/{id}/relationship-decisions",
            get(relation_overrides::get).post(relation_overrides::edit),
        )
        .route("/api/vns/{id}/relationship-history", get(relation_overrides::history))
        .route(
            "/api/vns/{id}/relationship-corrections",
            get(relation_editor::get).post(relation_editor::commit),
        )
        .route(
            "/api/vns/{id}/relationship-corrections/preview",
            axum::routing::post(relation_editor::preview),
        )
        .route("/api/vns/{id}/relationship-corrections/history", get(relation_editor::history))
        .route("/api/relationship-candidates/{id}", get(relation_editor::candidate))
        .route("/api/favourites", get(entity_favourites::list))
        .route("/api/favourites/{id}", get(entity_favourites::get).post(entity_favourites::set))
        .route("/api/entities/{id}/manual-works", get(manual_profile::get))
        .route("/api/entities/{id}/field-decisions", get(entity_overrides::get).post(entity_overrides::edit))
        .route("/api/entities/{id}/field-history", get(entity_overrides::history))
        .route("/api/issues/{id}/retry", post(issues::retry))
        .route("/api/issues/{id}/scan-preview", post(issue_scan::preview))
        .route("/api/issues/{id}/scan", post(issue_scan::confirm))
        .route("/api/works/{id}/preferred-edition", post(prefer_edition))
        .route("/api/works/{id}", get(work_catalog::detail).post(update_work))
        .route("/api/resources/{id}/bind", post(bind_resource))
        .route("/api/works/{id}/edition-options", get(edition_options::read))
        .route("/api/releases/labels", get(edition_options::labels))
        .route("/api/releases", get(list_editions).post(create_edition))
        .route("/api/releases/{id}", get(work_catalog::edition).post(edit_edition))
        .route("/api/releases/{id}/membership", get(edition_membership::read).post(edition_membership::write))
        .route("/api/resources/{id}/references", post(edit_references))
        .route("/api/resource-kinds/suggestions", get(resource_kinds::read_suggestions))
        .route("/api/resource-kinds/apply", post(resource_kinds::apply_changes))
        .route("/api/resources/{id}/members", get(resource_members))
        .route("/api/resources/{id}/members/page", get(resource_members_page::read))
        .route("/api/resources/{id}/matching-history", get(matching_history))
        .route("/api/resources/{id}/regroup/preview", post(preview_regroup))
        .route("/api/resources/{id}/regroup/preview/page", post(preview_regroup_page))
        .route("/api/resources/{id}/regroup", post(regroup_resource))
        .route("/api/vndb/search", post(vndb_search))
        .route("/api/resources/{id}/suggestions", get(suggestions::for_resource).post(suggestions::create))
        .route("/api/suggestions", get(suggestions::list))
        .route("/api/suggestions/batch-confirm", post(suggestions::batch_confirm))
        .route("/api/suggestions/{id}/confirm", post(suggestions::confirm))
        .route("/api/suggestions/{id}/dismiss", post(suggestions::dismiss))
        .route("/api/matching", get(matching_status).post(configure_matching))
        .route("/api/matching/start", post(start_matching))
        .route("/api/matching/refresh", post(refresh_matching))
        .route("/api/metadata/defaults", get(metadata_defaults::current).post(metadata_defaults::choose))
        .route("/api/metadata/defaults/preview", post(metadata_defaults::preview_choice))
        .route("/api/works/{id}/metadata", get(get_metadata).post(edit_metadata))
        .route("/api/works/{id}/metadata/fetch-source", post(fetch_metadata_source))
        .route(
            "/api/works/{id}/cover",
            post(artwork::upload_work_cover).layer(axum::extract::DefaultBodyLimit::max(24 * 1024 * 1024)),
        )
        .route("/api/works/{id}/refresh", post(refresh_metadata))
        .route("/api/works/{id}/exploration", get(exploration::work))
        .route("/api/people/{id}", get(exploration::person))
        .route("/api/people/{id}/portrait", get(bangumi::person::portrait))
        .route("/api/characters/{id}", get(exploration::character))
        .route("/api/companies/{id}", get(exploration::company))
        .route("/api/discover", get(discovery::search))
        .route("/api/discover/manual", get(discovery_relations::manual))
        .route("/api/artwork", get(artwork::read))
        .route("/api/artwork/cache", get(artwork::stats).post(artwork::clear))
        .route("/api/artwork/offline", get(artwork_offline::status).post(artwork_offline::start))
        .route("/api/vns/{id}/exploration", get(exploration::reference_work))
        .route("/api/vns/{id}/steam", get(steam_links::get))
        .route("/api/lists", get(lists::index))
        .route("/api/lists/{id}", get(lists::read).post(lists::edit))
        .route("/api/list-shelf", get(list_shelf::index))
        .route("/api/list-shelf/{id}", post(list_shelf::edit))
        .route("/api/list-folders/{id}", post(list_shelf::folder))
        .route(
            "/api/list-covers",
            post(list_shelf::upload).layer(axum::extract::DefaultBodyLimit::max(24 * 1024 * 1024)),
        )
        .route("/api/vns/{id}/related-tags", get(entity_tags::reference_reasons))
        .route("/api/works/{id}/related-tags", get(entity_tags::work_reasons))
        .route("/api/entity-tags/{id}", get(entity_tags::read).post(entity_tags::edit))
        .route("/api/custom-tags", get(custom_tags::list).post(custom_tags::create))
        .route("/api/custom-tags/assignments", post(tag_batches::assignments))
        .route("/api/custom-tags/batch", post(tag_batches::batch))
        .route("/api/custom-tags/batch/undo", post(tag_batches::undo))
        .route("/api/works/removed", get(removed_works::list).post(removed_works::remove))
        .route("/api/works/removed/restore", post(removed_works::restore))
        .route("/api/works/removed/forget", post(removed_works::forget))
        .route("/api/works/progress", post(progress::batch))
        .route("/api/works/progress/undo", post(progress::undo))
        .route("/api/custom-tags/{id}", post(custom_tags::edit))
        .route("/api/custom-tags/{id}/membership", get(custom_tags::membership))
        .route("/api/custom-tags/{id}/entities", get(entity_tags::tagged))
        .route("/api/smart-lists/options", get(smart_relations::options))
        .route("/api/smart-lists/preview", post(smart_snapshots::preview))
        .route("/api/smart-lists/{id}/to-manual", post(smart_snapshots::to_manual))
        .route("/api/smart-lists/{id}/results", get(smart_snapshots::read))
        .route("/api/smart-lists/{id}/compute", post(smart_snapshots::refresh))
        .route("/api/smart-lists", get(smart_lists::index))
        .route("/api/smart-lists/{id}", get(smart_lists::read).post(smart_lists::edit))
        .route("/api/works/{id}/split-preview", get(split_preview))
        .route("/api/works/{id}/merge", post(merge_work))
        .route("/api/works/{id}/split", post(split_work))
        .route("/api/backups/schedule", get(backup_schedule::get).post(backup_schedule::settings))
        .route("/api/backups/run", post(backup_schedule::run))
        .route("/api/backups/{id}", axum::routing::delete(backup_schedule::delete))
        .route("/api/backups", get(backup_history).post(export_backup))
        .route("/api/backups/inspect", post(inspect_backup))
        .route("/api/setup/restore/candidates", get(setup_restore_candidates))
        .route("/api/setup/restore/inspect", post(setup_restore_inspect))
        .route("/api/setup/restore", post(setup_restore))
        .route("/api/plans", get(list_plans))
        .route("/api/plans/organize", post(organize_plan))
        .route("/api/tree", get(file_tree::read))
        .route("/api/tree/summary", get(file_tree::summary))
        .route("/api/plans/organize/batch", get(organize_batch::read))
        .route("/api/filing", get(filing::read).post(filing::save))
        .route("/api/plans/{id}", get(get_plan))
        .route("/api/plans/{id}/undo", post(undo_plan))
        .route("/api/plans/{id}/approve", post(approve_plan))
        .route("/api/plans/{id}/tidy", post(tidy_plan))
        .route("/api/plans/{id}/execute", post(execute_plan))
        .route("/api/duplicates", post(find_duplicates))
        .route("/api/duplicate-checks/{id}", get(duplicate_results))
        .route("/api/quarantine", get(list_quarantine).post(isolate_plan))
        .route("/api/quarantine/{id}/restore", post(restore_plan))
        .route("/api/acquire", post(start_acquire))
        .route("/api/resources/{id}/acquire-preview", get(acquire_preview))
        .route("/api/archive/capabilities", get(archive_capabilities))
        .fallback_service(tower_http::services::ServeDir::new(
            std::env::var_os("GALROON_WEB_DIR")
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
                .or_else(|| std::env::current_exe().ok().and_then(|p| p.parent().map(|p| p.join("web"))))
                .unwrap_or_default(),
        ))
        .layer(axum::middleware::from_fn_with_state(app.clone(), access::guard))
        .layer(axum::middleware::from_fn(diagnostics::requests))
        .layer(axum::middleware::from_fn(|request, next: axum::middleware::Next| {
            vndb_rate::for_someone(next.run(request))
        }))
        .layer(
            CorsLayer::new()
                .allow_credentials(true)
                .allow_origin(origins)
                .allow_methods([
                    axum::http::Method::GET,
                    axum::http::Method::POST,
                    axum::http::Method::DELETE,
                ])
                .allow_headers([
                    axum::http::header::CONTENT_TYPE,
                    axum::http::header::AUTHORIZATION,
                    axum::http::HeaderName::from_static("x-galroon-library"),
                    axum::http::HeaderName::from_static("x-galroon-device"),
                ])
                .expose_headers([
                    axum::http::HeaderName::from_static("x-galroon-library"),
                    axum::http::HeaderName::from_static("x-galroon-device"),
                ]),
        )
        .layer(axum::middleware::from_fn_with_state((app.clone(), transport), access::transport_host))
        .layer(panic_layer())
        .layer(axum::middleware::from_fn(access::response_headers));
    match transport {
        Transport::Remote => router.layer(axum::middleware::from_fn(access::remote_headers)),
        _ => router,
    }
    .with_state(app)
}
/// A panicking handler answers 500 instead of dropping the connection; the panic message is not sent to clients.
fn panic_layer() -> tower_http::catch_panic::CatchPanicLayer<fn(Box<dyn std::any::Any + Send>) -> Response> {
    tower_http::catch_panic::CatchPanicLayer::custom(|_| say::respond(say::INTERNAL_ERROR.text))
}
pub async fn serve(app: App, port: u16) -> std::result::Result<(), String> {
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port))
        .await
        .map_err(|e| e.to_string())?;
    serve_listener(app, listener).await
}
pub async fn serve_listener(app: App, listener: tokio::net::TcpListener) -> std::result::Result<(), String> {
    let listeners = configured_listeners(&app, listener).await?;
    let _services = Services::start(app.clone())?;
    serve_tls_listeners(app, listeners, std::future::pending()).await
}
/// Serve a shared App until shutdown, then gracefully stop and await every listener.
/// Does not start background workers: the caller owns one Services for all listeners.
pub async fn serve_listeners(
    app: App,
    listeners: Vec<(tokio::net::TcpListener, Transport)>,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) -> std::result::Result<(), String> {
    let mut configured = Vec::new();
    for (listener, transport) in listeners {
        configured.push(match transport {
            Transport::Loopback => Listener::Loopback(listener),
            Transport::Lan => {
                let settings = app
                    .network
                    .as_ref()
                    .filter(|n| n.enabled())
                    .ok_or("LAN requires enabled network.json")?;
                Listener::Lan(listener, lan_tls::LanTls::load_or_generate(&app.device_dir, settings)?.config)
            }
            Transport::Remote => Listener::Remote(listener),
        });
    }
    serve_tls_listeners(app, configured, shutdown).await
}
pub enum Listener {
    Loopback(tokio::net::TcpListener),
    Lan(tokio::net::TcpListener, std::sync::Arc<rustls::ServerConfig>),
    Remote(tokio::net::TcpListener),
}
pub(crate) async fn configured_listeners(
    app: &App,
    loopback: tokio::net::TcpListener,
) -> std::result::Result<Vec<Listener>, String> {
    let mut listeners = vec![Listener::Loopback(loopback)];
    if let Some(settings) = app.network.as_ref().filter(|n| n.enabled()) {
        let tls = lan_tls::LanTls::load_or_generate(&app.device_dir, settings)?;
        let address = settings.socket_addr();
        let listener = tokio::net::TcpListener::bind(address)
            .await
            .map_err(|e| format!("Cannot bind LAN HTTPS listener {address}: {e}"))?;
        listeners.push(Listener::Lan(listener, tls.config));
    }
    listeners.extend(app.remote.listen().await.map(Listener::Remote));
    Ok(listeners)
}
/// Each TLS listener negotiates before axum sees any HTTP bytes; all listeners drain together.
pub async fn serve_tls_listeners(
    app: App,
    listeners: Vec<Listener>,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) -> std::result::Result<(), String> {
    let (stop, rx) = tokio::sync::watch::channel(());
    let mut servers = tokio::task::JoinSet::new();
    for listener in listeners {
        let transport = match &listener {
            Listener::Loopback(_) => Transport::Loopback,
            Listener::Lan(_, _) => Transport::Lan,
            Listener::Remote(_) => Transport::Remote,
        };
        let router =
            router_for(app.clone(), transport).into_make_service_with_connect_info::<lan_tls::PeerAddr>();
        let mut stopped = rx.clone();
        servers.spawn(async move {
            let shutdown = async move {
                let _ = stopped.changed().await;
            };
            match listener {
                Listener::Loopback(tcp) | Listener::Remote(tcp) => {
                    axum::serve(tcp, router).with_graceful_shutdown(shutdown).await
                }
                Listener::Lan(tcp, config) => {
                    axum::serve(lan_tls::TlsListener::new(tcp, config), router)
                        .with_graceful_shutdown(shutdown)
                        .await
                }
            }
            .map_err(|e| e.to_string())
        });
    }
    tokio::pin!(shutdown);
    let mut stopping = false;
    let mut error = None;
    while !servers.is_empty() {
        tokio::select! {
         _=&mut shutdown,if !stopping=>{stopping=true;let _=stop.send(());}
         result=servers.join_next()=>{let failure=match result{Some(Ok(Err(e)))=>Some(e),Some(Err(e))=>Some(e.to_string()),_=>None};if let Some(e)=failure{if error.is_none(){error=Some(e);}stopping=true;let _=stop.send(());}}
        }
    }
    match error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}
async fn dashboard(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    blocking_read(&a,&h,|c|{let count=|table:&str|c.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap_or(0);let bytes:i64=c.query_row("SELECT coalesce(sum(size),0) FROM files WHERE availability='present'",[],|r|r.get(0))?;let unassigned:i64=c.query_row("SELECT count(*) FROM resources r WHERE work_id IS NULL AND EXISTS(SELECT 1 FROM resource_files rf WHERE rf.resource_id=r.id)",[],|r|r.get(0))?;Ok(Json(json!({"works":c.query_row("SELECT count(*) FROM works WHERE merged_into IS NULL",[],|r|r.get::<_,i64>(0))?,"revision":c.query_row("SELECT revision FROM smart_catalog_state WHERE singleton=1",[],|r|r.get::<_,i64>(0))?,"files":count("files"),"resources":c.query_row("SELECT count(*) FROM resources r WHERE EXISTS(SELECT 1 FROM resource_files rf WHERE rf.resource_id=r.id)",[],|r|r.get::<_,i64>(0))?,"roots":count("roots"),"bytes":bytes,"unassigned":unassigned})))}).await
}
async fn roots(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    let mut rows=blocking_read(&a,&h,|c|{let mut s=c.prepare("SELECT rt.id,rt.path,rt.label,rt.role,coalesce(f.missing,0),coalesce(f.unverified,0) FROM roots rt LEFT JOIN (SELECT root_id,sum(availability='missing') missing,sum(availability='unverified') unverified FROM files NOT INDEXED WHERE availability IN ('missing','unverified') GROUP BY root_id) f ON f.root_id=rt.id ORDER BY rt.label")?;let rows=s.query_map([],|r|Ok(json!({"id":r.get::<_,String>(0)?,"path":r.get::<_,String>(1)?,"label":r.get::<_,String>(2)?,"role":r.get::<_,String>(3)?,"missing":r.get::<_,i64>(4)?,"unverified":r.get::<_,i64>(5)?})))?.collect::<std::result::Result<Vec<_>,_>>()?;Ok(rows)}).await?;
    // An offline NAS share can block metadata for seconds; keep it off the async workers.
    rows = tokio::task::spawn_blocking(move || {
        for row in &mut rows {
            row["online"] = json!(std::fs::metadata(row["path"].as_str().unwrap_or_default())
                .map(|m| m.is_dir())
                .unwrap_or(false));
        }
        rows
    })
    .await
    .map_err(|e| ApiError(e.to_string()))?;
    Ok(Json(json!(rows)))
}
async fn add_root(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    auth(&a, &h)?;
    let p = v["path"].as_str().ok_or(ApiError(crate::say::SOURCE_FOLDER_REQUIRED.into()))?.to_owned();
    let protected = a.protected();
    let p = tokio::task::spawn_blocking(move || {
        let p = scan::canonical(std::path::Path::new(&p))?;
        if !p.is_dir() {
            return Err(crate::say::SOURCE_NOT_FOLDER.to_string());
        }
        refuse_protected(&p, &protected)?;
        Ok(p)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    let label = v["label"].as_str().filter(|x| !x.is_empty()).unwrap_or("Source");
    let c = a.db.lock_or_recover();
    let rid = db::id();
    c.execute("INSERT INTO roots(id,path,label) VALUES(?1,?2,?3)", params![rid, p.to_string_lossy(), label])?;
    watching::ensure(&c)?;
    Ok(Json(json!({"id":rid})))
}
async fn start_scan(State(a): State<App>, h: HeaderMap, Json(spec): Json<scan::ScanSpec>) -> Result<Value> {
    auth(&a, &h)?;
    let jid = {
        let _lock = a.mutation_lock.lock().map_err(|e| ApiError(e.to_string()))?;
        scan::create(&a.db, spec)?
    };
    let db = a.db.clone();
    let run = jid.clone();
    tokio::task::spawn_blocking(move || scan::run(db, run));
    Ok(Json(json!({"id":jid})))
}

#[derive(serde::Deserialize)]
struct HistoryQuery {
    before: Option<i64>,
    #[serde(default)]
    attempts: bool,
}
async fn matching_history(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Query(q): Query<HistoryQuery>,
) -> Result<Value> {
    let who = access::authenticate(&a, &h)?;
    if who.role == "web" {
        return Err(ApiError(crate::say::DESKTOP_ONLY.into()));
    }
    read_blocking(&a, move |c| {
        Ok(Json(if q.attempts {
            match_history::attempts(c, &id, q.before)?
        } else {
            match_history::page(c, &id, q.before)?
        }))
    })
    .await
}
async fn control_job(
    State(a): State<App>,
    h: HeaderMap,
    Path((jid, action)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    {
        let mut c = a.db.lock().map_err(|e| ApiError(e.to_string()))?;
        let tx = c.transaction()?;
        timeline::control(&tx, &jid, &action)?;
        tx.commit()?;
    }
    if action == "resume" {
        let kind: String =
            a.db.lock_or_recover().query_row("SELECT kind FROM jobs WHERE id=?1", [&jid], |r| r.get(0))?;
        let db = a.db.clone();
        let run = jid.clone();
        if kind == "artwork" {
            tokio::spawn(artwork_offline::run_job(a.clone(), run));
        } else {
            tokio::task::spawn_blocking(move || {
                if kind == "match" {
                } else if kind == "acquire" {
                    acquire::run(db, run, body["password"].as_str().map(str::to_owned))
                } else if kind == "hash" {
                    hashing::run(db, run)
                } else {
                    scan::run(db, run)
                }
            });
        }
    }
    Ok(Json(json!({"id":jid})))
}
async fn resources(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    auth(&a, &h)?;
    read_blocking(&a, move |c| Ok(Json(json!(resource_catalog::rows(c, None)?)))).await
}
async fn create_work(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    auth(&a, &h)?;
    Ok(Json(create_work_in(&a.db.lock_or_recover(), &v)?))
}
pub(crate) fn create_work_in(c: &rusqlite::Connection, v: &Value) -> std::result::Result<Value, ApiError> {
    let title = v["title"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or(ApiError(crate::say::TITLE_REQUIRED.into()))?;
    let wid = db::id();
    if let Some(external) = v["vndb_id"].as_str() {
        use rusqlite::OptionalExtension;
        let existing: Option<String> = c
            .query_row("SELECT id FROM works WHERE vndb_id=?1 AND vndb_release IS NULL", [external], |r| {
                r.get(0)
            })
            .optional()?;
        if let Some(mut current) = existing {
            loop {
                let merged: Option<String> =
                    c.query_row("SELECT merged_into FROM works WHERE id=?1", [&current], |r| r.get(0))?;
                if let Some(next) = merged {
                    current = next;
                } else {
                    return Ok(json!({"id":current}));
                }
            }
        }
    }
    c.execute("INSERT INTO works(id,title,original_title,vndb_id,description,cover,developer,released,tags,source_json,status) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,'none')",params![wid,title,v["original_title"].as_str().unwrap_or(title),v["vndb_id"].as_str(),v["description"].as_str().unwrap_or(""),v["cover"].as_str().unwrap_or(""),v["developer"].as_str().unwrap_or(""),v["released"].as_str().unwrap_or(""),v.get("tags").unwrap_or(&json!([])).to_string(),v.to_string()])?;
    Ok(json!({"id":wid}))
}
async fn update_work(
    State(a): State<App>,
    h: HeaderMap,
    Path(wid): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    let mut connection = a.db.lock_or_recover();
    let c = connection.transaction()?;
    let revision = v["revision"].as_i64().ok_or(ApiError("Revision is required".into()))?;
    let old: i64 = c.query_row("SELECT revision FROM works WHERE id=?1", [&wid], |r| r.get(0))?;
    if old != revision {
        return Err(ApiError(crate::say::WORK_CHANGED.into()));
    }
    for field in ["title", "notes", "status"] {
        if let Some(value) = v[field].as_str() {
            if field == "status" && !progress::STATUSES.contains(&value) {
                return Err(ApiError(crate::say::STATUS_UNKNOWN.into()));
            }
            c.execute(&format!("UPDATE works SET {field}=?2 WHERE id=?1"), params![wid, value])?;
        }
    }
    if let Some(f) = v["favorite"].as_bool() {
        c.execute("UPDATE works SET favorite=?2 WHERE id=?1", params![wid, f])?;
    }
    c.execute(
        "UPDATE works SET revision=revision+1,overrides=json_patch(overrides,?2) WHERE id=?1",
        params![wid, v.to_string()],
    )?;
    c.commit()?;
    Ok(Json(json!({"id":wid,"revision":old+1})))
}
async fn bind_resource(
    State(a): State<App>,
    h: HeaderMap,
    Path(rid): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    let revision = v["revision"].as_i64().ok_or(ApiError("Resource revision is required".into()))?;
    Ok(Json(editions::bind_primary(
        &a.db,
        &rid,
        &text(&v, "work_id")?,
        v["release"].as_str().unwrap_or("Unclassified edition"),
        revision,
    )?))
}
async fn list_editions(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    blocking_read(&a, &h, |c| Ok(Json(editions::list(c)?))).await
}
async fn create_edition(
    State(a): State<App>,
    h: HeaderMap,
    Json(v): Json<editions::EditionInput>,
) -> Result<Value> {
    auth(&a, &h)?;
    Ok(Json(editions::save(&a.db, None, v)?))
}
async fn edit_edition(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<editions::EditionInput>,
) -> Result<Value> {
    auth(&a, &h)?;
    Ok(Json(editions::save(&a.db, Some(&id), v)?))
}
async fn edit_references(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<editions::EditBindings>,
) -> Result<Value> {
    auth(&a, &h)?;
    Ok(Json(editions::set_bindings(&a.db, &id, v)?))
}
async fn matching_status(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    auth(&a, &h)?;
    off_thread(move || Ok(Json(automatch::status(&a.db)?))).await
}
async fn configure_matching(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    auth(&a, &h)?;
    let on = v["enabled"].as_bool().ok_or(ApiError("enabled must be true or false".into()))?;
    off_thread(move || {
        automatch::configure(&a.db, on)?;
        Ok(Json(automatch::status(&a.db)?))
    })
    .await
}
async fn start_matching(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    auth(&a, &h)?;
    let result = tokio::task::spawn_blocking(move || automatch::kick(&a.db, false))
        .await
        .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(json!({"job_id":result})))
}
async fn refresh_matching(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    auth(&a, &h)?;
    let result = tokio::task::spawn_blocking(move || automatch::kick(&a.db, true))
        .await
        .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(json!({"job_id":result})))
}
async fn vndb_search(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    auth(&a, &h)?;
    let query = v["query"].as_str().ok_or(ApiError(crate::say::SEARCH_TEXT_REQUIRED.into()))?;
    let mut hints = Vec::new();
    if let Some(id) = v["resource_id"].as_str() {
        let c = a.db.lock_or_recover();
        let path: String =
            c.query_row("SELECT relative_path FROM resources WHERE id=?1", [id], |r| r.get(0))?;
        hints.push(path);
        let mut stmt=c.prepare("SELECT f.relative_path FROM files f JOIN resource_files rf ON rf.file_id=f.id WHERE rf.resource_id=?1 ORDER BY length(f.relative_path) DESC,f.relative_path LIMIT 32")?;
        hints.extend(
            stmt.query_map([id], |r| r.get::<_, String>(0))?.collect::<std::result::Result<Vec<_>, _>>()?,
        );
    }
    let input = matching::prepare(query, &hints)?;
    Ok(Json(matching::search(input).await?))
}

fn text(v: &Value, key: &str) -> std::result::Result<String, ApiError> {
    v[key].as_str().filter(|s| !s.is_empty()).map(str::to_owned).ok_or(ApiError(format!("{key} is required")))
}
async fn get_metadata(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Value> {
    auth(&a, &h)?;
    off_thread(move || Ok(Json(metadata::snapshot(&a.db, &id)?))).await
}
async fn preview_root_remap(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    let path = text(&v, "path")?;
    let protected = a.protected();
    let result = tokio::task::spawn_blocking(move || {
        if let Ok(p) = scan::canonical(std::path::Path::new(&path)) {
            refuse_protected(&p, &protected)?;
        }
        roots::preview(&a.db, &id, std::path::Path::new(&path))
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(json!(result)))
}
async fn remap_root(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    let path = text(&v, "path")?;
    let digest = text(&v, "digest")?;
    let protected = a.protected();
    let result = tokio::task::spawn_blocking(move || {
        if let Ok(p) = scan::canonical(std::path::Path::new(&path)) {
            refuse_protected(&p, &protected)?;
        }
        let _lock = a.mutation_lock.lock().map_err(|e| e.to_string())?;
        roots::remap(&a.db, &id, std::path::Path::new(&path), &digest)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(json!(result)))
}
async fn backup_history(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    let who = access::authenticate(&a, &h)?;
    if who.role == "web" {
        return Err(ApiError(crate::say::DESKTOP_ONLY.into()));
    }
    off_thread(move || Ok(Json(backup::history(&a.db)?))).await
}
async fn export_backup(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    let who = access::authenticate(&a, &h)?;
    if who.role == "web" {
        return Err(ApiError(crate::say::DESKTOP_ONLY.into()));
    }
    let mode = match v.get("mode") {
        None => backup::Mode::Portable,
        Some(value) => serde_json::from_value::<backup::Mode>(value.clone())
            .map_err(|_| ApiError("Mode must be portable or full".into()))?,
    };
    if mode == backup::Mode::Full && who.role != "owner" {
        return Err(ApiError(crate::say::OWNER_ONLY_FULL_BACKUP.into()));
    }
    let destination = text(&v, "destination")?;
    let path = tokio::task::spawn_blocking(move || {
        a.backup_schedule.export(&a, std::path::Path::new(&destination), mode)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(json!({"path":path})))
}
async fn inspect_backup(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    auth(&a, &h)?;
    let path = text(&v, "path")?;
    let manifest = tokio::task::spawn_blocking(move || backup::inspect(std::path::Path::new(&path)))
        .await
        .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(serde_json::to_value(manifest).map_err(|e| ApiError(e.to_string()))?))
}
fn core_not_fresh() -> Response {
    say::respond(say::CORE_NOT_FRESH.text)
}
fn require_fresh_owner(a: &App, transport: Transport, h: &HeaderMap) -> std::result::Result<(), Response> {
    if transport != Transport::Loopback {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({"error":"Local owner access is not allowed over LAN"})),
        )
            .into_response());
    }
    let who = access::authenticate(a, h).map_err(|e| ApiError(e).into_response())?;
    if who.role != "owner" {
        return Err(say::respond(say::OWNER_ONLY.text));
    }
    match backup::is_fresh_core(&a.db) {
        Ok(true) => Ok(()),
        Ok(false) => Err(core_not_fresh()),
        Err(e) => Err(ApiError(e).into_response()),
    }
}
async fn setup_restore_candidates(
    State(a): State<App>,
    axum::Extension(transport): axum::Extension<Transport>,
    h: HeaderMap,
) -> Response {
    if let Err(resp) = require_fresh_owner(&a, transport, &h) {
        return resp;
    }
    let dirs = backup::default_candidate_dirs(&a.device_dir);
    match tokio::task::spawn_blocking(move || backup::list_candidates(&dirs)).await {
        Ok(v) => (StatusCode::OK, Json(v)).into_response(),
        Err(e) => ApiError(e.to_string()).into_response(),
    }
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct SetupInspectRequest {
    path: String,
}
async fn setup_restore_inspect(
    State(a): State<App>,
    axum::Extension(transport): axum::Extension<Transport>,
    h: HeaderMap,
    Json(v): Json<SetupInspectRequest>,
) -> Response {
    if let Err(resp) = require_fresh_owner(&a, transport, &h) {
        return resp;
    }
    if v.path.is_empty() {
        return ApiError("path is required".into()).into_response();
    }
    match tokio::task::spawn_blocking(move || backup::inspect_summary(std::path::Path::new(&v.path))).await {
        Ok(Ok(summary)) => (StatusCode::OK, Json(summary)).into_response(),
        Ok(Err(e)) => ApiError(e).into_response(),
        Err(e) => ApiError(e.to_string()).into_response(),
    }
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct SetupRestoreRequest {
    path: String,
    sha256: String,
    #[serde(default)]
    original_offline: bool,
}
async fn setup_restore(
    State(a): State<App>,
    axum::Extension(transport): axum::Extension<Transport>,
    h: HeaderMap,
    Json(v): Json<SetupRestoreRequest>,
) -> Response {
    if let Err(resp) = require_fresh_owner(&a, transport, &h) {
        return resp;
    }
    if v.path.is_empty() {
        return ApiError("path is required".into()).into_response();
    }
    if v.sha256.is_empty() {
        return ApiError("sha256 is required".into()).into_response();
    }
    match tokio::task::spawn_blocking(move || {
        backup::perform_first_run_restore(&a, std::path::Path::new(&v.path), &v.sha256, v.original_offline)
    })
    .await
    {
        Ok(Ok(result)) => (StatusCode::ACCEPTED, Json(result)).into_response(),
        Ok(Err(e)) if e == "CORE_NOT_FRESH" => core_not_fresh(),
        Ok(Err(e)) => ApiError(e).into_response(),
        Err(e) => ApiError(e.to_string()).into_response(),
    }
}
async fn merge_work(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    let r = v["revision"].as_i64().ok_or(ApiError("Revision required".into()))?;
    let tr = v["target_revision"].as_i64().ok_or(ApiError("Destination revision required".into()))?;
    Ok(Json(grouping::merge(&a.db, &id, &text(&v, "target_id")?, r, tr)?))
}
async fn split_preview(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Value> {
    if access::authenticate(&a, &h)?.role == "web" {
        return Err(ApiError(crate::say::DESKTOP_ONLY.into()));
    }
    read_blocking(&a, move |c| Ok(Json(split_private::preview(c, &id)?))).await
}
async fn split_work(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    let r = v["revision"].as_i64().ok_or(ApiError("Revision required".into()))?;
    let members: Vec<String> =
        serde_json::from_value(v["resources"].clone()).map_err(|e| ApiError(e.to_string()))?;
    let private: Option<split_private::Selection> =
        serde_json::from_value(v["private"].clone()).map_err(|e| ApiError(e.to_string()))?;
    Ok(Json(grouping::split_reviewed(&a.db, &id, r, &members, &text(&v, "title")?, private.as_ref())?))
}
async fn edit_metadata(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    let revision = v["revision"].as_i64().ok_or(ApiError("Revision required".into()))?;
    let reset: Vec<String> = serde_json::from_value(v.get("reset").cloned().unwrap_or(json!([])))
        .map_err(|e| ApiError(e.to_string()))?;
    let revision = metadata::apply_with_preferences(
        &a.db,
        &id,
        revision,
        v.get("patch").unwrap_or(&json!({})),
        &reset,
        v.get("preferences"),
        None,
        None,
    )?;
    Ok(Json(json!({"revision":revision})))
}
async fn fetch_metadata_source(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    if access::authenticate(&a, &h)?.role == "web" {
        return Err(ApiError(crate::say::DESKTOP_ONLY.into()));
    }
    let revision = v["revision"].as_i64().ok_or(ApiError("Revision required".into()))?;
    let source = text(&v, "source")?;
    let source_id = text(&v, "id")?;
    let apply_empty = v.get("apply_empty").and_then(Value::as_bool).unwrap_or(true);
    Ok(Json(metadata::fetch_source(&a, &id, &source, &source_id, revision, apply_empty).await?))
}
async fn refresh_metadata(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    let revision = v["revision"].as_i64().ok_or(ApiError("Revision required".into()))?;
    let (external, release): (Option<String>, Option<String>) = a.db.lock_or_recover().query_row(
        "SELECT vndb_id,vndb_release FROM works WHERE id=?1",
        [&id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let source =
        metadata::fetch(&external.ok_or(ApiError(crate::say::NO_VNDB_SOURCE.into()))?, release.as_deref())
            .await?;
    let revision = metadata::apply(&a.db, &id, revision, &json!({}), &[], Some(source))?;
    Ok(Json(json!({"revision":revision,"conflicts":metadata::conflicts(&a.db,&id)?})))
}
async fn organize_plan(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    auth(&a, &h)?;
    let rid = text(&v, "resource_id")?;
    let dest = text(&v, "destination")?;
    let on = |key: &str| v[key].as_bool().unwrap_or(false);
    let how = plans::How { read_all: on("read_all"), unmatched: on("unmatched") };
    let language = v["language"].as_str().map(filing::Language::parse).transpose()?;
    let result = tokio::task::spawn_blocking(move || {
        let _lock = a.mutation_lock.lock().map_err(|e| e.to_string())?;
        if let Some(language) = language {
            let c = a.db.lock().map_err(|e| e.to_string())?;
            filing::begin(&c, language)?;
        }
        plans::organize_checked(&a.db, &rid, &dest, how)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(result))
}
async fn undo_plan(State(a): State<App>, h: HeaderMap, Path(pid): Path<String>) -> Result<Value> {
    auth(&a, &h)?;
    let result = tokio::task::spawn_blocking(move || {
        let _lock = a.mutation_lock.lock().map_err(|e| e.to_string())?;
        undo::prepare(&a.db, &pid)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(result))
}
async fn approve_plan(
    State(a): State<App>,
    h: HeaderMap,
    Path(pid): Path<String>,
    Json(v): Json<Value>,
) -> Result<Value> {
    auth(&a, &h)?;
    plans::approve(&a.db, &pid, &text(&v, "digest")?)?;
    Ok(Json(json!({"id":pid,"state":"approved"})))
}
async fn execute_plan(State(a): State<App>, h: HeaderMap, Path(pid): Path<String>) -> Result<Value> {
    auth(&a, &h)?;
    let result = tokio::task::spawn_blocking(move || {
        let _lock = a.mutation_lock.lock().map_err(|e| e.to_string())?;
        plans::execute(&a.db, &pid)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(result))
}
async fn tidy_plan(State(a): State<App>, h: HeaderMap, Path(pid): Path<String>) -> Result<Value> {
    auth(&a, &h)?;
    let result = tokio::task::spawn_blocking(move || {
        let _lock = a.mutation_lock.lock().map_err(|e| e.to_string())?;
        plans::tidy(&a.db, &pid)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(result))
}
async fn find_duplicates(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    auth(&a, &h)?;
    let root_ids = if let Some(ids) = v.get("root_ids") {
        serde_json::from_value::<Vec<String>>(ids.clone()).map_err(|e| ApiError(e.to_string()))?
    } else {
        vec![text(&v, "root_id")?]
    };
    let jid = {
        let _lock = a.mutation_lock.lock().map_err(|e| ApiError(e.to_string()))?;
        hashing::create(&a.db, hashing::Spec { root_ids })?
    };
    let run = jid.clone();
    let db = a.db.clone();
    tokio::task::spawn_blocking(move || hashing::run(db, run));
    Ok(Json(json!({"job_id":jid})))
}
async fn duplicate_results(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Value> {
    auth(&a, &h)?;
    let result = tokio::task::spawn_blocking(move || hashing::results(&a.db, &id))
        .await
        .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(result))
}
async fn isolate_plan(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    auth(&a, &h)?;
    let fid = text(&v, "file_id")?;
    let keep = text(&v, "retained_id")?;
    let dest = text(&v, "destination")?;
    let result = tokio::task::spawn_blocking(move || {
        let _lock = a.mutation_lock.lock().map_err(|e| e.to_string())?;
        plans::isolate(&a.db, &fid, &keep, &dest)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(result))
}
async fn restore_plan(State(a): State<App>, h: HeaderMap, Path(qid): Path<String>) -> Result<Value> {
    auth(&a, &h)?;
    let result = tokio::task::spawn_blocking(move || {
        let _lock = a.mutation_lock.lock().map_err(|e| e.to_string())?;
        plans::restore(&a.db, &qid)
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    Ok(Json(result))
}
#[derive(serde::Deserialize)]
struct PlanQuery {
    before: Option<String>,
}
fn plan_details(c: &rusqlite::Connection, pid: &str) -> std::result::Result<Value, rusqlite::Error> {
    let mut p=c.query_row("SELECT id,kind,state,items,digest,created FROM plans WHERE id=?1",[pid],|r|Ok(json!({"id":r.get::<_,String>(0)?,"kind":r.get::<_,String>(1)?,"state":r.get::<_,String>(2)?,"items":serde_json::from_str::<Value>(&r.get::<_,String>(3)?).unwrap_or(json!([])),"digest":r.get::<_,String>(4)?,"created":r.get::<_,i64>(5)?})))?;
    let mut s = c.prepare("SELECT id,state,error FROM operations WHERE plan_id=?1")?;
    let ops=s.query_map([pid],|r|Ok(json!({"id":r.get::<_,String>(0)?,"state":r.get::<_,String>(1)?,"error":r.get::<_,String>(2)?})))?.collect::<std::result::Result<Vec<_>,_>>()?;
    p["operations"] = json!(ops);
    p["has_origin"] =
        json!(c.query_row("SELECT EXISTS(SELECT 1 FROM plan_origins WHERE plan_id=?1)", [pid], |r| r
            .get::<_, bool>(0))?);
    p["undo_of"] = c
        .query_row("SELECT original_plan_id FROM plan_reversals WHERE plan_id=?1", [pid], |r| {
            r.get::<_, String>(0)
        })
        .optional()?
        .map_or(Value::Null, Value::String);
    p["reversed_by"]=c.query_row("SELECT r.plan_id FROM plan_reversals r JOIN plans p ON p.id=r.plan_id WHERE r.original_plan_id=?1 AND p.state='completed' ORDER BY p.rowid DESC LIMIT 1",[pid],|r|r.get::<_,String>(0)).optional()?.map_or(Value::Null,Value::String);
    Ok(p)
}
async fn list_plans(State(a): State<App>, h: HeaderMap, Query(q): Query<PlanQuery>) -> Result<Value> {
    auth(&a, &h)?;
    read_blocking(&a, move |c| {
        let mut s=c.prepare("SELECT id FROM plans WHERE (?1 IS NULL OR rowid<(SELECT rowid FROM plans WHERE id=?1)) ORDER BY rowid DESC LIMIT 100")?;
        let ids =
            s.query_map([q.before], |r| r.get::<_, String>(0))?.collect::<std::result::Result<Vec<_>, _>>()?;
        let rows = ids.iter().map(|id| plan_details(c, id)).collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(Json(json!(rows)))
    })
    .await
}
async fn get_plan(State(a): State<App>, h: HeaderMap, Path(pid): Path<String>) -> Result<Value> {
    blocking_read(&a, &h, move |c| Ok(Json(plan_details(c, &pid)?))).await
}

async fn list_quarantine(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    auth(&a, &h)?;
    read_blocking(&a, move |c| {
        let mut s = c.prepare("SELECT id,original,current,state FROM quarantine ORDER BY rowid DESC")?;
        let rows=s.query_map([],|r|Ok(json!({"id":r.get::<_,String>(0)?,"original":r.get::<_,String>(1)?,"current":r.get::<_,String>(2)?,"state":r.get::<_,String>(3)?})))?.collect::<std::result::Result<Vec<_>,_>>()?;
        Ok(Json(json!(rows)))
    })
    .await
}
async fn start_acquire(State(a): State<App>, h: HeaderMap, Json(v): Json<Value>) -> Result<Value> {
    auth(&a, &h)?;
    let rid = text(&v, "resource_id")?;
    let destination = text(&v, "destination")?;
    let protected = a.protected();
    let destination = tokio::task::spawn_blocking(move || {
        let dest = scan::canonical(std::path::Path::new(&destination))?;
        refuse_protected(&dest, &protected)?;
        dest.into_os_string().into_string().map_err(|_| crate::say::DESTINATION_NAME_INVALID.to_string())
    })
    .await
    .map_err(|e| ApiError(e.to_string()))??;
    let jid = {
        let _lock = a.mutation_lock.lock().map_err(|e| ApiError(e.to_string()))?;
        acquire::create_selected(
            &a.db,
            &rid,
            &destination,
            v["extract"].as_bool().unwrap_or(false),
            Some(
                &serde_json::from_value::<acquire::Selection>(v.clone())
                    .map_err(|_| ApiError(crate::say::SELECT_FILES_FIRST.into()))?,
            ),
        )?
    };
    let db = a.db.clone();
    let run = jid.clone();
    let password = v["password"].as_str().map(str::to_owned);
    tokio::task::spawn_blocking(move || acquire::run(db, run, password));
    Ok(Json(json!({"id":jid})))
}
async fn acquire_preview(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Value> {
    auth(&a, &h)?;
    off_thread(move || Ok(Json(acquire::preview(&a.db, &id)?))).await
}
async fn archive_capabilities(State(a): State<App>, h: HeaderMap) -> Result<Value> {
    auth(&a, &h)?;
    Ok(Json(acquire::capability()))
}

async fn watch_status(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Value> {
    auth(&a, &h)?;
    read_blocking(&a, move |c| Ok(Json(watching::status(c, &id)?))).await
}
async fn configure_watch(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<watching::Edit>,
) -> Result<Value> {
    auth(&a, &h)?;
    let _gate = a.mutation_lock.lock().map_err(|e| ApiError(e.to_string()))?;
    Ok(Json(watching::configure(&a.db, &id, v)?))
}

async fn resource_members(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Value> {
    auth(&a, &h)?;
    off_thread(move || Ok(Json(membership::members(&a.db, &id)?))).await
}
async fn preview_regroup(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<membership::Selection>,
) -> Result<Value> {
    auth(&a, &h)?;
    work_catalog::read_snapshot(a, move |c| membership::snapshot(c, &id, &v).map_err(ApiError)).await
}
async fn preview_regroup_page(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<membership::PreviewPageRequest>,
) -> Result<Value> {
    auth(&a, &h)?;
    work_catalog::read_snapshot(a, move |c| membership::preview_page(c, &id, &v).map_err(ApiError)).await
}
async fn regroup_resource(
    State(a): State<App>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(v): Json<membership::Confirmation>,
) -> Result<Value> {
    auth(&a, &h)?;
    let _gate = a.mutation_lock.lock().map_err(|e| ApiError(e.to_string()))?;
    Ok(Json(membership::apply(&a.db, &id, &v.selection, &v.digest)?))
}

#[derive(serde::Deserialize)]
struct EditionPreference {
    revision: i64,
    #[serde(deserialize_with = "explicit_preference")]
    release_id: Option<String>,
}
fn explicit_preference<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> std::result::Result<Option<String>, D::Error> {
    <Option<String> as serde::Deserialize>::deserialize(d)
}
async fn prefer_edition(
    State(a): State<App>,
    h: HeaderMap,
    Path(wid): Path<String>,
    Json(v): Json<EditionPreference>,
) -> Result<Value> {
    auth(&a, &h)?;
    Ok(Json(editions::prefer(&a.db, &wid, v.revision, v.release_id.as_deref())?))
}

#[cfg(test)]
mod protected_folder_tests {
    use super::*;
    #[tokio::test]
    async fn sources_and_destinations_cannot_overlap_state_identity_or_control_folders() {
        let t = tempfile::tempdir().unwrap();
        let device = t.path().join("device");
        std::fs::create_dir_all(&device).unwrap();
        let a = initialize_with_device(t.path().join("state"), &device).unwrap();
        let control = t.path().join("control");
        std::fs::create_dir_all(&control).unwrap();
        a.protect_dir(&control);
        let games = t.path().join("games");
        std::fs::create_dir_all(games.join("inner")).unwrap();
        std::fs::create_dir_all(a.state_dir.join("credentials")).unwrap();
        let mut h = HeaderMap::new();
        h.insert("authorization", format!("Bearer {}", a.token).parse().unwrap());
        for path in [
            a.state_dir.clone(),
            a.state_dir.join("credentials"),
            device.clone(),
            control.clone(),
            t.path().to_path_buf(),
            games.join("..").join("state"),
        ] {
            let err = add_root(State(a.clone()), h.clone(), Json(json!({"path":path})))
                .await
                .err()
                .expect("protected folder must be refused")
                .0;
            assert_eq!(err, say::FOLDER_IS_PROTECTED.text, "{path:?}");
            let err = start_acquire(
                State(a.clone()),
                h.clone(),
                Json(json!({"resource_id":"r","destination":path})),
            )
            .await
            .err()
            .expect("protected destination must be refused")
            .0;
            assert_eq!(err, say::FOLDER_IS_PROTECTED.text, "{path:?}");
        }
        assert_eq!(
            a.db.lock().unwrap().query_row("SELECT count(*) FROM roots", [], |r| r.get::<_, i64>(0)).unwrap(),
            0
        );
        let _ = add_root(State(a.clone()), h.clone(), Json(json!({"path":games.join("inner")})))
            .await
            .map_err(|e| e.0)
            .unwrap();
        assert!(refuse_protected(&scan::canonical(&games).unwrap(), &a.protected()).is_ok());
    }
}
#[cfg(test)]
mod blocking_tests {
    use super::*;
    use tower::ServiceExt;
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn busy_database_does_not_starve_health_checks() {
        let t = tempfile::tempdir().unwrap();
        let a = initialize(t.path().join("state")).unwrap();
        let router = router(a.clone());
        let request = |path: &str| {
            axum::http::Request::builder()
                .uri(path)
                .header("Host", "localhost")
                .header("Authorization", format!("Bearer {}", a.token))
                .body(axum::body::Body::empty())
                .unwrap()
        };
        let held = a.db.clone();
        let (locked, ready) = std::sync::mpsc::channel();
        let holder = std::thread::spawn(move || {
            let _c = held.lock().unwrap();
            locked.send(()).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(1500));
        });
        ready.recv().unwrap();
        let mut polls = Vec::new();
        for _ in 0..3 {
            for path in ["/api/dashboard", "/api/changes", "/api/jobs", "/api/roots"] {
                polls.push(tokio::spawn(router.clone().oneshot(request(path))));
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        // Timers run on the same workers, so measure with the wall clock rather than tokio::time::timeout.
        let started = std::time::Instant::now();
        let health = tokio::spawn(router.clone().oneshot(request("/api/health"))).await.unwrap().unwrap();
        assert!(
            started.elapsed() < std::time::Duration::from_millis(700) && !holder.is_finished(),
            "health must answer while the database is busy"
        );
        assert_eq!(health.status(), StatusCode::OK);
        for poll in polls {
            assert_eq!(poll.await.unwrap().unwrap().status(), StatusCode::OK);
        }
        holder.join().unwrap();
    }
}
#[cfg(test)]
mod panic_tests {
    use super::*;
    use tower::ServiceExt;
    #[tokio::test]
    async fn a_panicking_handler_answers_500_without_the_message() {
        let router: Router = Router::new()
            .fallback(|| async {
                if true {
                    panic!("secret detail");
                }
                ""
            })
            .layer(panic_layer());
        let response = router
            .oneshot(axum::http::Request::builder().uri("/boom").body(axum::body::Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = axum::body::to_bytes(response.into_body(), 1024).await.unwrap();
        assert_eq!(&body[..], br#"{"error":"Internal error","code":"internal_error"}"#);
    }
}
#[cfg(test)]
mod play_status_tests {
    use super::*;
    #[tokio::test]
    async fn works_default_to_none_and_edits_validate_status() {
        let t = tempfile::tempdir().unwrap();
        let a = initialize(t.path().join("state")).unwrap();
        let id = create_work_in(&a.db.lock().unwrap(), &json!({"title":"New game"}))
            .map_err(|e| e.0)
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        assert_eq!(work_catalog::one(&a.db.lock().unwrap(), &id).unwrap().unwrap()["status"], "none");
        let mut h = HeaderMap::new();
        h.insert("authorization", format!("Bearer {}", a.token).parse().unwrap());
        for (revision, status) in [(1, "backlog"), (2, "none")] {
            let _ = update_work(
                State(a.clone()),
                h.clone(),
                Path(id.clone()),
                Json(json!({"revision":revision,"status":status})),
            )
            .await
            .map_err(|e| e.0)
            .unwrap();
        }
        assert!(update_work(
            State(a.clone()),
            h,
            Path(id.clone()),
            Json(json!({"revision":3,"status":"unknown"}))
        )
        .await
        .is_err());
        assert_eq!(work_catalog::one(&a.db.lock().unwrap(), &id).unwrap().unwrap()["status"], "none");
        let c = a.db.lock().unwrap();
        let mut query = collection_query::Query { status: "none".into(), ..Default::default() };
        assert!(query.validate().is_ok());
        let page = collection_catalog::page(&c, &Default::default(), &query, None).map_err(|e| e.0).unwrap();
        assert_eq!(page["status_counts"]["none"], 1);
        assert_eq!(page["filtered"], 1);
        query.status = "backlog".into();
        assert_eq!(
            collection_catalog::page(&c, &Default::default(), &query, None).map_err(|e| e.0).unwrap()
                ["filtered"],
            0
        );
    }
}
