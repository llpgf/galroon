//! LLM-backed translation for work descriptions and character biographies via `genai`.
use crate::{db, plans, ApiError, App, LockExt};
use axum::{
    extract::{Path as ApiPath, Query, State},
    http::HeaderMap,
    Json,
};
use genai::{
    adapter::AdapterKind,
    chat::{ChatMessage, ChatRequest},
    resolver::{AuthData, Endpoint},
    Client, ModelIden, ServiceTarget,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

pub(crate) mod terms;

type R<T> = Result<T, String>;
const DEFAULT_LANG: &str = "zh-TW";
const MAX_SOURCE_CHARS: usize = 24_000;
const MAX_PROMPT_CHARS: usize = 4_000;
const BATCH_PACING_MS: u64 = 200;
const BATCH_CONCURRENCY: usize = 3;
const MAX_GLOSSARY_NAMES: usize = 35;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Openai,
    Gemini,
    Claude,
}
impl Provider {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Openai => "openai",
            Self::Gemini => "gemini",
            Self::Claude => "claude",
        }
    }
    fn adapter_kind(&self) -> AdapterKind {
        match self {
            Self::Openai => AdapterKind::OpenAI,
            Self::Gemini => AdapterKind::Gemini,
            Self::Claude => AdapterKind::Anthropic,
        }
    }
    fn default_endpoint(&self) -> &'static str {
        match self {
            Self::Openai => "https://api.openai.com/v1/",
            Self::Gemini => "https://generativelanguage.googleapis.com/v1beta/",
            Self::Claude => "https://api.anthropic.com/v1/",
        }
    }
    fn default_model(&self) -> &'static str {
        match self {
            Self::Openai => "gpt-4o-mini",
            Self::Gemini => "gemini-2.5-flash",
            Self::Claude => "claude-haiku-4-5",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StoredSettings {
    #[serde(default = "version_one")]
    pub version: u32,
    #[serde(default = "default_provider")]
    pub provider: Provider,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub model: String,
    #[serde(default = "default_lang")]
    pub target_language: String,
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default = "default_true")]
    pub keep_original_names: bool,
    #[serde(default)]
    pub credential_id: Option<String>,
}
fn version_one() -> u32 {
    1
}
fn default_provider() -> Provider {
    Provider::Openai
}
fn default_lang() -> String {
    DEFAULT_LANG.into()
}
fn default_true() -> bool {
    true
}
fn default_batch_scope() -> String {
    "works".into()
}
impl Default for StoredSettings {
    fn default() -> Self {
        Self {
            version: 1,
            provider: Provider::Openai,
            base_url: String::new(),
            model: String::new(),
            target_language: DEFAULT_LANG.into(),
            system_prompt: String::new(),
            keep_original_names: true,
            credential_id: None,
        }
    }
}

#[derive(Default, Clone, Debug, Serialize)]
pub struct BatchStatus {
    #[serde(skip)]
    generation: u64,
    pub running: bool,
    pub scope: String,
    pub total: usize,
    pub translated: usize,
    pub failed: usize,
    pub skipped: usize,
    pub current_title: Option<String>,
    pub last_error: Option<String>,
    /// What this run translates into, also when the setting changes while it is under way.
    pub target_language: String,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
}
#[derive(Default)]
pub struct BatchRunner {
    state: Mutex<BatchStatus>,
    abort: Mutex<Vec<tokio::task::AbortHandle>>,
    stop_flag: Mutex<Option<Arc<AtomicBool>>>,
}
// Lock order: state, then abort or stop_flag. Never take state while holding abort or stop_flag.
impl BatchRunner {
    pub fn snapshot(&self) -> BatchStatus {
        self.state.lock_or_recover().clone()
    }
    pub fn cancel(&self) -> bool {
        let flag = self.stop_flag.lock_or_recover().take();
        let had_flag = flag.is_some();
        if let Some(flag) = flag {
            flag.store(true, Ordering::SeqCst);
        }
        let handles = std::mem::take(&mut *self.abort.lock_or_recover());
        if !handles.is_empty() || had_flag {
            for h in handles {
                h.abort();
            }
            let mut s = self.state.lock_or_recover();
            s.running = false;
            s.current_title = None;
            s.finished_at = Some(db::now());
            true
        } else {
            false
        }
    }
    /// Claim the runner in one critical section, so a double click can't start two worker sets.
    fn reserve(
        &self,
        scope: &str,
        language: &str,
        stop: &Arc<AtomicBool>,
    ) -> Result<Reservation<'_>, ApiError> {
        let mut s = self.state.lock_or_recover();
        if s.running {
            return Err(ApiError(crate::say::TRANSLATION_RUNNING.into()));
        }
        let generation = s.generation.wrapping_add(1);
        *s = BatchStatus {
            generation,
            running: true,
            scope: scope.into(),
            target_language: language.into(),
            started_at: Some(db::now()),
            ..BatchStatus::default()
        };
        self.abort.lock_or_recover().clear();
        *self.stop_flag.lock_or_recover() = Some(stop.clone());
        Ok(Reservation { runner: self, generation, armed: true })
    }
    /// Finish the batch `generation` if it is still the current one; a stale worker must not end a newer batch.
    fn finish(&self, generation: u64) {
        let mut s = self.state.lock_or_recover();
        if s.generation != generation || !s.running {
            return;
        }
        s.running = false;
        s.current_title = None;
        s.finished_at = Some(db::now());
        self.abort.lock_or_recover().clear();
        *self.stop_flag.lock_or_recover() = None;
    }
}
/// Releases a reserved runner if starting the batch fails before workers own it.
struct Reservation<'a> {
    runner: &'a BatchRunner,
    generation: u64,
    armed: bool,
}
impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        if self.armed {
            self.runner.finish(self.generation);
        }
    }
}

pub fn migrate(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS translations(target_kind TEXT NOT NULL CHECK(target_kind IN ('work','character')),target_id TEXT NOT NULL,target_lang TEXT NOT NULL,source_hash TEXT NOT NULL,translated_text TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(target_kind,target_id,target_lang));")
}

// Credential storage follows bangumi/credentials.rs: OS keychain on Windows/macOS, 0600 secret_files on Linux/NAS.
#[cfg(any(windows, target_os = "macos"))]
fn cred_entry(id: &str) -> R<keyring::Entry> {
    keyring::Entry::new(&crate::trial::name("Galroon.Translation"), id)
        .map_err(|_| crate::say::CREDENTIAL_STORAGE_UNAVAILABLE.into())
}
#[cfg(any(windows, target_os = "macos"))]
fn cred_write(dir: &Path, id: &str, key: &str) -> R<()> {
    // Fallback to owner-only file if OS keychain is unavailable (e.g. headless CI/SSH sessions).
    if let Ok(entry) = cred_entry(id) {
        if entry.set_password(key).is_ok() {
            return Ok(());
        }
    }
    crate::secret_files::write(dir, "translation", id, key)
}
#[cfg(any(windows, target_os = "macos"))]
fn cred_read(dir: &Path, id: &str) -> R<String> {
    if let Ok(entry) = cred_entry(id) {
        if let Ok(v) = entry.get_password() {
            if !v.is_empty() {
                return Ok(v);
            }
        }
    }
    crate::secret_files::read(dir, "translation", id)
}
#[cfg(any(windows, target_os = "macos"))]
fn cred_delete(dir: &Path, id: &str) -> R<()> {
    if let Ok(entry) = cred_entry(id) {
        let _ = entry.delete_credential();
    }
    crate::secret_files::delete(dir, "translation", id)
}
#[cfg(not(any(windows, target_os = "macos")))]
fn cred_write(dir: &Path, id: &str, key: &str) -> R<()> {
    crate::secret_files::write(dir, "translation", id, key)
}
#[cfg(not(any(windows, target_os = "macos")))]
fn cred_read(dir: &Path, id: &str) -> R<String> {
    crate::secret_files::read(dir, "translation", id)
}
#[cfg(not(any(windows, target_os = "macos")))]
fn cred_delete(dir: &Path, id: &str) -> R<()> {
    crate::secret_files::delete(dir, "translation", id)
}

fn settings_path(device_dir: &Path) -> PathBuf {
    device_dir.join("translation.json")
}
pub fn load_settings(device_dir: &Path) -> StoredSettings {
    let path = settings_path(device_dir);
    if plans::validate_chain(&path).is_err() || !path.exists() {
        return StoredSettings::default();
    }
    fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}
fn save_settings(device_dir: &Path, settings: &StoredSettings) -> R<()> {
    plans::validate_chain(device_dir)?;
    fs::create_dir_all(device_dir).map_err(|e| e.to_string())?;
    let path = settings_path(device_dir);
    plans::validate_chain(&path)?;
    let tmp = device_dir.join(format!("translation-{}.tmp", db::id()));
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let result = (|| {
        let mut f = options.open(&tmp)?;
        f.write_all(&serde_json::to_vec_pretty(settings).map_err(std::io::Error::other)?)?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, &path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|e| e.to_string())
}

const KEY_FOR_NEW_ENDPOINT: &str = "Enter the API key again to use a different provider or base URL";
fn effective_endpoint(s: &StoredSettings) -> &str {
    if s.base_url.is_empty() {
        s.provider.default_endpoint()
    } else {
        &s.base_url
    }
}
fn same_endpoint(a: &StoredSettings, b: &StoredSettings) -> bool {
    a.provider == b.provider && effective_endpoint(a) == effective_endpoint(b)
}
pub fn normalize_base_url(raw: &str) -> R<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| crate::say::TRANSLATION_URL_INVALID.to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(crate::say::TRANSLATION_URL_SCHEME.into());
    }
    if !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err(crate::say::TRANSLATION_URL_CREDENTIALS.into());
    }
    let mut out = parsed.to_string();
    if !out.ends_with('/') {
        out.push('/');
    }
    Ok(out)
}
fn is_loopback_url(url: &str) -> bool {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| matches!(h, "localhost" | "127.0.0.1" | "[::1]")))
        .unwrap_or(false)
}
pub fn source_hash(text: &str) -> String {
    hex::encode(Sha256::digest(text.trim().as_bytes()))
}
fn language_name(code: &str) -> &str {
    match code {
        "zh-TW" => "Traditional Chinese as used in Taiwan (繁體中文)",
        "zh-CN" => "Simplified Chinese (简体中文)",
        "ja" => "Japanese (日本語)",
        "en" => "English",
        other => other,
    }
}
fn default_system_prompt(target_lang: &str) -> String {
    let lang_name = language_name(target_lang);
    format!(
  "You are a professional visual novel and galgame translator. Translate the user's description into natural, fluent {lang_name}.\n\
   Rules:\n\
   1. Preserve BBCode tags like [spoiler]...[/spoiler] and [url=...]...[/url] intact while translating the inner text.\n\
   2. Keep paragraph breaks and formatting faithful to the original.\n\
   3. Output ONLY the translated text without explanations, quotes, or markdown code fences."
 )
}

fn effective_system_prompt(settings: &StoredSettings, glossary: &[(String, String)]) -> String {
    let mut prompt = if settings.system_prompt.trim().is_empty() {
        default_system_prompt(&settings.target_language)
    } else {
        settings.system_prompt.trim().to_owned()
    };
    if settings.keep_original_names {
        prompt.push_str("\nCharacter name rule: Keep all character names in their original Japanese form (kanji/kana). Do NOT translate, localize, or invent Chinese kanji for character names.");
        if !glossary.is_empty() {
            prompt.push_str("\nOfficial character names to use verbatim:");
            for (romanized, original) in glossary.iter().take(MAX_GLOSSARY_NAMES) {
                prompt.push_str(&format!("\n- {romanized} -> {original}"));
            }
        }
    }
    prompt
}

fn push_name_pair(out: &mut Vec<(String, String)>, seen: &mut HashSet<String>, name: &str, original: &str) {
    let n = name.trim();
    let o = original.trim();
    if n.is_empty() || o.is_empty() || n == o || out.len() >= MAX_GLOSSARY_NAMES {
        return;
    }
    if seen.insert(o.to_owned()) {
        out.push((n.to_owned(), o.to_owned()));
    }
}

fn extract_work_glossary(val: &Value) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    if let Some(chars) = val.get("characters").and_then(Value::as_array) {
        for ch in chars {
            let name = ch.get("name").and_then(Value::as_str).unwrap_or("");
            let orig = ch.get("original").and_then(Value::as_str).unwrap_or("");
            push_name_pair(&mut out, &mut seen, name, orig);
        }
    }
    out
}

fn work_glossary_from_db(c: &Connection, work_id: &str) -> Vec<(String, String)> {
    let vndb_id: Option<String> = c
        .query_row("SELECT vndb_id FROM works WHERE id=?1", [work_id], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    let Some(vid) = vndb_id.filter(|s| !s.trim().is_empty()) else {
        return Vec::new();
    };
    let key = format!("exploration.v4.work.{vid}.1");
    let raw: Option<String> = c
        .query_row("SELECT value FROM settings WHERE key=?1", [&key], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    raw.and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .map(|v| extract_work_glossary(&v))
        .unwrap_or_default()
}

fn character_glossary_from_db(c: &Connection, char_id: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let key = format!("exploration.v3.profile.character.{char_id}");
    let raw: Option<String> = c
        .query_row("SELECT value FROM settings WHERE key=?1", [&key], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    let mut vn_ids: Vec<String> = Vec::new();
    if let Some(val) = raw.and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
        let profile = val.get("profile").unwrap_or(&val);
        push_name_pair(
            &mut out,
            &mut seen,
            profile.get("name").and_then(Value::as_str).unwrap_or(""),
            profile.get("original").and_then(Value::as_str).unwrap_or(""),
        );
        if let Some(vns) = profile.get("vns").and_then(Value::as_array) {
            for vn in vns.iter().take(2) {
                if let Some(vid) = vn.get("id").and_then(Value::as_str) {
                    vn_ids.push(vid.to_owned());
                }
            }
        }
    }
    for vid in vn_ids {
        let wkey = format!("exploration.v4.work.{vid}.1");
        if let Some(wraw) = c
            .query_row("SELECT value FROM settings WHERE key=?1", [&wkey], |r| r.get::<_, String>(0))
            .optional()
            .ok()
            .flatten()
        {
            if let Ok(wval) = serde_json::from_str::<Value>(&wraw) {
                for (n, o) in extract_work_glossary(&wval) {
                    push_name_pair(&mut out, &mut seen, &n, &o);
                }
            }
        }
    }
    out
}

struct CachedCharacter {
    id: String,
    title: String,
    description: String,
    glossary: Vec<(String, String)>,
}

fn collect_cached_characters(c: &Connection, base: &Path) -> Result<Vec<CachedCharacter>, crate::ApiError> {
    let mut work_glossaries: HashMap<String, Vec<(String, String)>> = HashMap::new();
    let mut work_chars: Vec<(String, String, String, String, String)> = Vec::new(); // (cid, name, orig, desc, vid)
    let mut profile_chars: HashMap<String, (String, String, String, Vec<String>)> = HashMap::new();
    let mut read = |db: &Connection, sql: &str| -> rusqlite::Result<()> {
        let mut stmt = db.prepare(sql)?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let key = row.get_ref(0)?.as_str()?;
            let raw = row.get_ref(1)?.as_str()?;
            let Ok(val) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            if let Some(rest) = key.strip_prefix("exploration.v4.work.") {
                let vid = rest.split('.').next().unwrap_or("").to_owned();
                let gloss = extract_work_glossary(&val);
                if !vid.is_empty() {
                    work_glossaries.insert(vid.clone(), gloss);
                }
                if let Some(chars) = val.get("characters").and_then(Value::as_array) {
                    for ch in chars {
                        let cid = ch.get("id").and_then(Value::as_str).unwrap_or("").trim();
                        let desc = ch.get("description").and_then(Value::as_str).unwrap_or("").trim();
                        if cid.is_empty() || desc.is_empty() {
                            continue;
                        }
                        let name = ch.get("name").and_then(Value::as_str).unwrap_or("").trim().to_owned();
                        let orig = ch.get("original").and_then(Value::as_str).unwrap_or("").trim().to_owned();
                        work_chars.push((cid.to_owned(), name, orig, desc.to_owned(), vid.clone()));
                    }
                }
            } else {
                let profile = val.get("character").or_else(|| val.get("profile")).unwrap_or(&val);
                let cid = profile.get("id").and_then(Value::as_str).unwrap_or("").trim();
                let desc = profile.get("description").and_then(Value::as_str).unwrap_or("").trim();
                if cid.is_empty() || desc.is_empty() {
                    continue;
                }
                let name = profile.get("name").and_then(Value::as_str).unwrap_or("").trim().to_owned();
                let orig = profile.get("original").and_then(Value::as_str).unwrap_or("").trim().to_owned();
                let vids: Vec<String> = profile
                    .get("vns")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.get("id").and_then(Value::as_str).map(str::to_owned))
                            .take(2)
                            .collect()
                    })
                    .unwrap_or_default();
                profile_chars.insert(cid.to_owned(), (name, orig, desc.to_owned(), vids));
            }
        }
        Ok(())
    };
    read(c,"SELECT key,value FROM settings WHERE key GLOB 'exploration.v4.work.*' OR key GLOB 'exploration.v3.profile.character.*' OR key GLOB 'exploration.v3.character.*.1' ORDER BY key DESC")?;
    if base.join(crate::artwork_library::FILE).exists() {
        let library = crate::artwork_library::Library::open(base)?;
        read(&library.connection,"SELECT key,value FROM profiles WHERE key GLOB 'collection.v1.character.*' OR key GLOB 'exploration.v4.work.*.1'")?;
    }
    let mut by_id: HashMap<String, CachedCharacter> = HashMap::new();
    for (cid, (name, orig, desc, vids)) in profile_chars {
        let mut gloss = Vec::new();
        let mut seen = HashSet::new();
        push_name_pair(&mut gloss, &mut seen, &name, &orig);
        for vid in &vids {
            if let Some(wg) = work_glossaries.get(vid) {
                for (n, o) in wg {
                    push_name_pair(&mut gloss, &mut seen, n, o);
                }
            }
        }
        let title = if !orig.is_empty() {
            orig
        } else if !name.is_empty() {
            name
        } else {
            cid.clone()
        };
        by_id.insert(cid.clone(), CachedCharacter { id: cid, title, description: desc, glossary: gloss });
    }
    for (cid, name, orig, desc, vid) in work_chars {
        if by_id.contains_key(&cid) {
            continue;
        }
        let mut gloss = Vec::new();
        let mut seen = HashSet::new();
        push_name_pair(&mut gloss, &mut seen, &name, &orig);
        if let Some(wg) = work_glossaries.get(&vid) {
            for (n, o) in wg {
                push_name_pair(&mut gloss, &mut seen, n, o);
            }
        }
        let title = if !orig.is_empty() {
            orig
        } else if !name.is_empty() {
            name
        } else {
            cid.clone()
        };
        by_id.insert(cid.clone(), CachedCharacter { id: cid, title, description: desc, glossary: gloss });
    }
    let mut out: Vec<CachedCharacter> = by_id.into_values().collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

fn has_api_key(device_dir: &Path, settings: &StoredSettings) -> bool {
    settings
        .credential_id
        .as_deref()
        .is_some_and(|id| cred_read(device_dir, id).is_ok_and(|k| !k.trim().is_empty()))
}
fn is_configured(device_dir: &Path, settings: &StoredSettings) -> bool {
    let effective_url =
        if settings.base_url.is_empty() { settings.provider.default_endpoint() } else { &settings.base_url };
    !settings.model.trim().is_empty() && (has_api_key(device_dir, settings) || is_loopback_url(effective_url))
}
#[derive(Default)]
struct TranslationCounts {
    untranslated_works: usize,
    stale_works: usize,
    total_works: usize,
    untranslated_characters: usize,
    stale_characters: usize,
    total_characters: usize,
}
fn count_translation_targets(a: &App, lang: &str) -> Result<TranslationCounts, crate::ApiError> {
    let c = a.db.read();
    let mut counts = TranslationCounts::default();
    let mut works=c.prepare_cached("SELECT w.description,t.source_hash FROM works w LEFT JOIN translations t ON t.target_kind='work' AND t.target_id=w.id AND t.target_lang=?1 WHERE w.merged_into IS NULL AND trim(w.description)!=''")?;
    let mut rows = works.query([lang])?;
    while let Some(row) = rows.next()? {
        counts.total_works += 1;
        match row.get::<_, Option<String>>(1)? {
            None => counts.untranslated_works += 1,
            Some(hash) if hash != source_hash(&row.get::<_, String>(0)?) => counts.stale_works += 1,
            _ => {}
        }
    }
    let translated = character_hashes(&c, lang)?;
    for ch in collect_cached_characters(&c, &a.state_dir)? {
        counts.total_characters += 1;
        match translated.get(&ch.id) {
            None => counts.untranslated_characters += 1,
            Some(hash) if *hash != source_hash(&ch.description) => counts.stale_characters += 1,
            _ => {}
        }
    }
    Ok(counts)
}
fn character_hashes(c: &Connection, lang: &str) -> rusqlite::Result<HashMap<String, String>> {
    c.prepare_cached(
        "SELECT target_id,source_hash FROM translations WHERE target_kind='character' AND target_lang=?1",
    )?
    .query_map([lang], |r| Ok((r.get(0)?, r.get(1)?)))?
    .collect()
}
fn settings_json(device_dir: &Path, settings: &StoredSettings, counts: &TranslationCounts) -> Value {
    let has_key = has_api_key(device_dir, settings);
    json!({
     "provider":settings.provider.as_str(),
     "base_url":settings.base_url,
     "default_base_url":settings.provider.default_endpoint(),
     "model":settings.model,
     "default_model":settings.provider.default_model(),
     "target_language":settings.target_language,
     // Nobody has set anything up yet, so the language above is only a default.
     "target_language_set":settings_path(device_dir).exists(),
     "system_prompt":settings.system_prompt,
     "keep_original_names":settings.keep_original_names,
     "has_api_key":has_key,
     "configured":is_configured(device_dir,settings),
     "untranslated_works":counts.untranslated_works,
     "stale_works":counts.stale_works,
     "stale_characters":counts.stale_characters,
     "total_works":counts.total_works,
     "untranslated_characters":counts.untranslated_characters,
     "total_characters":counts.total_characters,
    })
}

fn build_genai_client(settings: &StoredSettings, api_key: String) -> R<(Client, String)> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let model_name = if settings.model.trim().is_empty() {
        settings.provider.default_model().to_owned()
    } else {
        settings.model.trim().to_owned()
    };
    let endpoint_url = if settings.base_url.trim().is_empty() {
        settings.provider.default_endpoint().to_owned()
    } else {
        normalize_base_url(&settings.base_url)?
    };
    let adapter_kind = settings.provider.adapter_kind();
    let auth_key = if api_key.trim().is_empty() {
        if is_loopback_url(&endpoint_url) {
            "local".to_owned()
        } else {
            return Err(crate::say::TRANSLATION_KEY_REQUIRED.into());
        }
    } else {
        api_key
    };
    let http = reqwest13::Client::builder()
        .timeout(Duration::from_secs(90))
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;
    let target_endpoint = Endpoint::from_owned(endpoint_url);
    let target_model = ModelIden::new(adapter_kind, model_name.clone());
    let target_auth = AuthData::from_single(auth_key);
    let client = Client::builder()
        .with_reqwest(http)
        .with_service_target_resolver_fn(move |_| {
            Ok(ServiceTarget {
                endpoint: target_endpoint.clone(),
                auth: target_auth.clone(),
                model: target_model.clone(),
            })
        })
        .build()
        .map_err(|e| format!("Failed to build LLM client: {e}"))?;
    Ok((client, model_name))
}

async fn execute_llm_translation(
    device_dir: &Path,
    settings: &StoredSettings,
    text: &str,
    glossary: &[(String, String)],
) -> R<(String, String)> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(crate::say::TRANSLATION_SOURCE_EMPTY.into());
    }
    if trimmed.chars().count() > MAX_SOURCE_CHARS {
        return Err(crate::say::TRANSLATION_SOURCE_TOO_LONG.with(&[("limit", &MAX_SOURCE_CHARS)]));
    }
    ask(device_dir, settings, effective_system_prompt(settings, glossary), trimmed).await
}
/// One question to the translation service: its answer, and the model that gave it.
async fn ask(
    device_dir: &Path,
    settings: &StoredSettings,
    prompt: String,
    text: &str,
) -> R<(String, String)> {
    let api_key =
        settings.credential_id.as_deref().and_then(|id| cred_read(device_dir, id).ok()).unwrap_or_default();
    let (client, model_name) = build_genai_client(settings, api_key)?;
    let req = ChatRequest::from_system(prompt).append_message(ChatMessage::user(text));
    let res = client
        .exec_chat(&model_name, req, None)
        .await
        .map_err(|e| crate::say::TRANSLATION_FAILED.with(&[("reason", &e)]))?;
    let translated = res
        .into_first_text()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| crate::say::TRANSLATION_EMPTY.to_string())?;
    Ok((translated, model_name))
}

fn require_writable(a: &App, h: &HeaderMap) -> Result<(), ApiError> {
    if crate::access::authenticate(a, h)?.role == "web" {
        return Err(ApiError(crate::say::DESKTOP_ONLY.into()));
    }
    Ok(())
}
fn validate_kind(kind: &str) -> R<&'static str> {
    match kind {
        "work" => Ok("work"),
        "character" => Ok("character"),
        _ => Err("Invalid translation target kind".into()),
    }
}
fn validate_id(id: &str) -> R<&str> {
    let t = id.trim();
    if t.is_empty() || t.len() > 128 || t.chars().any(char::is_control) {
        return Err("Invalid target id".into());
    }
    Ok(t)
}

pub async fn get_settings(State(a): State<App>, h: HeaderMap) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    let settings = load_settings(&a.device_dir);
    let counts = count_translation_targets(&a, &settings.target_language)?;
    Ok(Json(settings_json(&a.device_dir, &settings, &counts)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SettingsPatch {
    pub provider: Option<Provider>,
    pub base_url: Option<String>,
    pub model: Option<String>,
    pub target_language: Option<String>,
    pub system_prompt: Option<String>,
    pub keep_original_names: Option<bool>,
    pub api_key: Option<String>,
    #[serde(default)]
    pub clear_api_key: bool,
}

pub async fn save_settings_route(
    State(a): State<App>,
    h: HeaderMap,
    Json(patch): Json<SettingsPatch>,
) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    let mut settings = load_settings(&a.device_dir);
    let before = settings.clone();
    if let Some(p) = patch.provider {
        settings.provider = p;
    }
    if let Some(url) = patch.base_url {
        settings.base_url = normalize_base_url(&url)?;
    }
    if let Some(model) = patch.model {
        let m = model.trim();
        if m.len() > 160 || m.chars().any(char::is_control) {
            return Err(ApiError("Invalid model name".into()));
        }
        settings.model = m.to_owned();
    }
    if let Some(lang) = patch.target_language {
        let l = lang.trim();
        if l.is_empty() || l.len() > 32 || l.chars().any(char::is_control) {
            return Err(ApiError("Invalid target language".into()));
        }
        settings.target_language = l.to_owned();
    }
    if let Some(prompt) = patch.system_prompt {
        if prompt.chars().count() > MAX_PROMPT_CHARS {
            return Err(ApiError(
                crate::say::TRANSLATION_PROMPT_TOO_LONG.with(&[("limit", &MAX_PROMPT_CHARS)]),
            ));
        }
        settings.system_prompt = prompt.trim().to_owned();
    }
    if let Some(keep) = patch.keep_original_names {
        settings.keep_original_names = keep;
    }
    let new_key = patch.api_key.as_deref().is_some_and(|k| !k.trim().is_empty());
    if !patch.clear_api_key
        && !new_key
        && settings.credential_id.is_some()
        && !same_endpoint(&before, &settings)
    {
        return Err(ApiError(KEY_FOR_NEW_ENDPOINT.into()));
    }
    if patch.clear_api_key {
        if let Some(old_id) = settings.credential_id.take() {
            let _ = cred_delete(&a.device_dir, &old_id);
        }
    } else if let Some(key) = patch.api_key {
        let k = key.trim();
        if !k.is_empty() {
            let id = settings
                .credential_id
                .clone()
                .unwrap_or_else(|| format!("llm-{}", uuid::Uuid::new_v4().simple()));
            cred_write(&a.device_dir, &id, k)?;
            settings.credential_id = Some(id);
        }
    }
    save_settings(&a.device_dir, &settings)?;
    let counts = count_translation_targets(&a, &settings.target_language)?;
    Ok(Json(settings_json(&a.device_dir, &settings, &counts)))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct TestRequest {
    pub provider: Option<Provider>,
    pub base_url: Option<String>,
    pub model: Option<String>,
    pub api_key: Option<String>,
    pub target_language: Option<String>,
    pub keep_original_names: Option<bool>,
}

pub async fn test_connection(
    State(a): State<App>,
    h: HeaderMap,
    Json(req): Json<TestRequest>,
) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    let stored = load_settings(&a.device_dir);
    let mut settings = stored.clone();
    if let Some(p) = req.provider {
        settings.provider = p;
    }
    if let Some(url) = req.base_url {
        settings.base_url = normalize_base_url(&url)?;
    }
    if let Some(m) = req.model {
        settings.model = m.trim().to_owned();
    }
    if let Some(l) = req.target_language {
        if !l.trim().is_empty() {
            settings.target_language = l.trim().to_owned();
        }
    }
    if let Some(keep) = req.keep_original_names {
        settings.keep_original_names = keep;
    }
    let api_key = match req.api_key.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(k) => k.to_owned(),
        None => {
            // A saved key is only ever sent to the endpoint it was saved for.
            if settings.credential_id.is_some() && !same_endpoint(&stored, &settings) {
                return Err(ApiError(KEY_FOR_NEW_ENDPOINT.into()));
            }
            settings
                .credential_id
                .as_deref()
                .and_then(|id| cred_read(&a.device_dir, id).ok())
                .unwrap_or_default()
        }
    };
    let (client, model_name) = build_genai_client(&settings, api_key)?;
    let started = Instant::now();
    let sample_glossary = vec![("Minakami Takumi".to_owned(), "水上 拓海".to_owned())];
    let chat = ChatRequest::from_system(effective_system_prompt(&settings, &sample_glossary)).append_message(
        ChatMessage::user("Minakami Takumi spends a quiet summer with his childhood friend."),
    );
    let res = client
        .exec_chat(&model_name, chat, None)
        .await
        .map_err(|e| ApiError(crate::say::TRANSLATION_TEST_FAILED.with(&[("reason", &e)])))?;
    let sample = res
        .into_first_text()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError(crate::say::TRANSLATION_TEST_EMPTY.into()))?;
    Ok(Json(
        json!({"ok":true,"provider":settings.provider.as_str(),"model":model_name,"latency_ms":started.elapsed().as_millis() as u64,"sample":sample}),
    ))
}

/// The languages something is already translated into, the latest first.
fn translated_into(c: &Connection, kind: &str, id: &str) -> rusqlite::Result<Vec<String>> {
    c.prepare("SELECT target_lang FROM translations WHERE target_kind=?1 AND target_id=?2 ORDER BY updated DESC,target_lang")?
        .query_map([kind, id], |r| r.get(0))?
        .collect()
}

#[derive(Deserialize, Default)]
pub struct GetQuery {
    pub lang: Option<String>,
    pub source_hash: Option<String>,
}

async fn get_translation_inner(
    a: App,
    h: HeaderMap,
    kind: &str,
    id: String,
    q: GetQuery,
) -> crate::Result<Value> {
    crate::auth(&a, &h)?;
    let kind = validate_kind(kind)?;
    let id = validate_id(&id)?;
    let settings = load_settings(&a.device_dir);
    let lang = q
        .lang
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&settings.target_language)
        .to_owned();
    let configured = is_configured(&a.device_dir, &settings);
    let c = a.db.read();
    let current_hash = if kind == "work" {
        c.query_row("SELECT description FROM works WHERE id=?1", [id], |r| r.get::<_, String>(0))
            .optional()?
            .map(|d| source_hash(&d))
    } else {
        q.source_hash.clone()
    };
    let row=c.query_row(
  "SELECT target_lang,source_hash,translated_text,provider,model,updated FROM translations WHERE target_kind=?1 AND target_id=?2 AND target_lang=?3",
  params![kind,id,&lang],
  |r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,i64>(5)?)),
 ).optional()?;
    let translation=row.map(|(tlang,shash,text,provider,model,updated)|{
  let stale=current_hash.as_deref().is_some_and(|h|!h.is_empty()&&h!=shash);
  json!({"target_kind":kind,"target_id":id,"target_lang":tlang,"source_hash":shash,"translated_text":text,"provider":provider,"model":model,"updated":updated,"stale":stale})
 });
    let languages = translated_into(&c, kind, id)?;
    Ok(Json(
        json!({"configured":configured,"target_language":lang,"translation":translation,"languages":languages}),
    ))
}

pub async fn get_work_translation(
    State(a): State<App>,
    h: HeaderMap,
    ApiPath(id): ApiPath<String>,
    Query(q): Query<GetQuery>,
) -> crate::Result<Value> {
    get_translation_inner(a, h, "work", id, q).await
}
pub async fn get_character_translation(
    State(a): State<App>,
    h: HeaderMap,
    ApiPath(id): ApiPath<String>,
    Query(q): Query<GetQuery>,
) -> crate::Result<Value> {
    get_translation_inner(a, h, "character", id, q).await
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct TranslateRequest {
    pub source_text: Option<String>,
    pub lang: Option<String>,
    #[serde(default)]
    pub force: bool,
}

async fn translate_one_inner(
    a: App,
    h: HeaderMap,
    kind: &str,
    id: String,
    req: TranslateRequest,
) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    let kind = validate_kind(kind)?;
    let id = validate_id(&id)?.to_owned();
    let mut settings = load_settings(&a.device_dir);
    if let Some(l) = req.lang.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        settings.target_language = l.to_owned();
    }
    let source_text = if let Some(text) = req.source_text.filter(|s| !s.trim().is_empty()) {
        text
    } else if kind == "work" {
        a.db.lock_or_recover()
            .query_row("SELECT description FROM works WHERE id=?1", [&id], |r| r.get::<_, String>(0))
            .optional()?
            .ok_or_else(|| ApiError(crate::say::WORK_NOT_FOUND.into()))?
    } else {
        return Err(ApiError("source_text is required for character translation".into()));
    };
    let shash = source_hash(&source_text);
    if !req.force {
        let c = a.db.lock_or_recover();
        let cached=c.query_row(
   "SELECT target_lang,source_hash,translated_text,provider,model,updated FROM translations WHERE target_kind=?1 AND target_id=?2 AND target_lang=?3 AND source_hash=?4",
   params![kind,&id,&settings.target_language,&shash],
   |r|Ok(json!({"target_kind":kind,"target_id":&id,"target_lang":r.get::<_,String>(0)?,"source_hash":r.get::<_,String>(1)?,"translated_text":r.get::<_,String>(2)?,"provider":r.get::<_,String>(3)?,"model":r.get::<_,String>(4)?,"updated":r.get::<_,i64>(5)?,"stale":false,"cached":true})),
  ).optional()?;
        if let Some(hit) = cached {
            let languages = translated_into(&c, kind, &id)?;
            return Ok(Json(
                json!({"configured":true,"target_language":settings.target_language,"translation":hit,"languages":languages}),
            ));
        }
    }
    let glossary = if settings.keep_original_names {
        let c = a.db.lock_or_recover();
        if kind == "work" {
            work_glossary_from_db(&c, &id)
        } else {
            character_glossary_from_db(&c, &id)
        }
    } else {
        Vec::new()
    };
    let (translated, model_name) =
        execute_llm_translation(&a.device_dir, &settings, &source_text, &glossary).await?;
    let now = db::now();
    let languages = {
        let c = a.db.lock_or_recover();
        c.execute(
   "INSERT INTO translations(target_kind,target_id,target_lang,source_hash,translated_text,provider,model,updated) VALUES(?1,?2,?3,?4,?5,?6,?7,?8) \
    ON CONFLICT(target_kind,target_id,target_lang) DO UPDATE SET source_hash=excluded.source_hash,translated_text=excluded.translated_text,provider=excluded.provider,model=excluded.model,updated=excluded.updated",
   params![kind,&id,&settings.target_language,&shash,&translated,settings.provider.as_str(),&model_name,now],
  )?;
        let _ = crate::catalog_changes::bump(&c);
        translated_into(&c, kind, &id)?
    };
    Ok(Json(json!({
     "configured":true,
     "target_language":settings.target_language,
     "languages":languages,
     "translation":{"target_kind":kind,"target_id":id,"target_lang":settings.target_language,"source_hash":shash,"translated_text":translated,"provider":settings.provider.as_str(),"model":model_name,"updated":now,"stale":false,"cached":false}
    })))
}

pub async fn translate_work(
    State(a): State<App>,
    h: HeaderMap,
    ApiPath(id): ApiPath<String>,
    Json(req): Json<TranslateRequest>,
) -> crate::Result<Value> {
    translate_one_inner(a, h, "work", id, req).await
}
pub async fn translate_character(
    State(a): State<App>,
    h: HeaderMap,
    ApiPath(id): ApiPath<String>,
    Json(req): Json<TranslateRequest>,
) -> crate::Result<Value> {
    translate_one_inner(a, h, "character", id, req).await
}

#[derive(Deserialize, Default)]
pub struct DeleteQuery {
    pub lang: Option<String>,
}

async fn delete_translation_inner(
    a: App,
    h: HeaderMap,
    kind: &str,
    id: String,
    q: DeleteQuery,
) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    let kind = validate_kind(kind)?;
    let id = validate_id(&id)?;
    let settings = load_settings(&a.device_dir);
    let lang =
        q.lang.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&settings.target_language);
    let c = a.db.lock_or_recover();
    let deleted = c.execute(
        "DELETE FROM translations WHERE target_kind=?1 AND target_id=?2 AND target_lang=?3",
        params![kind, id, lang],
    )?;
    if deleted > 0 {
        let _ = crate::catalog_changes::bump(&c);
    }
    Ok(Json(json!({"deleted":deleted>0,"languages":translated_into(&c, kind, id)?})))
}

pub async fn delete_work_translation(
    State(a): State<App>,
    h: HeaderMap,
    ApiPath(id): ApiPath<String>,
    Query(q): Query<DeleteQuery>,
) -> crate::Result<Value> {
    delete_translation_inner(a, h, "work", id, q).await
}
pub async fn delete_character_translation(
    State(a): State<App>,
    h: HeaderMap,
    ApiPath(id): ApiPath<String>,
    Query(q): Query<DeleteQuery>,
) -> crate::Result<Value> {
    delete_translation_inner(a, h, "character", id, q).await
}

pub async fn batch_status(State(a): State<App>, h: HeaderMap) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    Ok(Json(serde_json::to_value(a.translation_batch.snapshot()).unwrap()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BatchRequest {
    pub limit: Option<usize>,
    #[serde(default)]
    pub force: bool,
    #[serde(default = "default_batch_scope")]
    pub scope: String,
}
impl Default for BatchRequest {
    fn default() -> Self {
        Self { limit: None, force: false, scope: default_batch_scope() }
    }
}

struct BatchItem {
    kind: &'static str,
    id: String,
    title: String,
    desc: String,
    glossary: Vec<(String, String)>,
}

pub async fn start_batch(
    State(a): State<App>,
    h: HeaderMap,
    Json(req): Json<BatchRequest>,
) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    let scope = match req.scope.trim() {
        "" | "works" => "works",
        "characters" => "characters",
        "all" => "all",
        _ => return Err(ApiError("Invalid batch scope (must be works, characters, or all)".into())),
    };
    let settings = load_settings(&a.device_dir);
    if !is_configured(&a.device_dir, &settings) {
        return Err(ApiError(crate::say::TRANSLATION_NOT_CONFIGURED.into()));
    }
    let stop_flag = Arc::new(AtomicBool::new(false));
    let mut reservation = a.translation_batch.reserve(scope, &settings.target_language, &stop_flag)?;
    let generation = reservation.generation;
    let items: Vec<BatchItem> = {
        let c = a.db.lock_or_recover();
        let mut list = Vec::new();
        if matches!(scope, "works" | "all") {
            let mut stmt=c.prepare("SELECT w.id,w.title,w.description,t.source_hash FROM works w LEFT JOIN translations t ON t.target_kind='work' AND t.target_id=w.id AND t.target_lang=?1 WHERE w.merged_into IS NULL AND trim(w.description)!='' ORDER BY w.title")?;
            let rows = stmt
                .query_map([&settings.target_language], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, Option<String>>(3)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for (id, title, desc, existing) in rows {
                if req.force || existing.as_deref() != Some(source_hash(&desc).as_str()) {
                    let glossary = if settings.keep_original_names {
                        work_glossary_from_db(&c, &id)
                    } else {
                        Vec::new()
                    };
                    list.push(BatchItem { kind: "work", id, title, desc, glossary });
                }
            }
        }
        if matches!(scope, "characters" | "all") {
            let existing_hashes = character_hashes(&c, &settings.target_language)?;
            for ch in collect_cached_characters(&c, &a.state_dir)? {
                if req.force
                    || existing_hashes.get(&ch.id).map(String::as_str)
                        != Some(source_hash(&ch.description).as_str())
                {
                    let glossary = if settings.keep_original_names { ch.glossary } else { Vec::new() };
                    list.push(BatchItem {
                        kind: "character",
                        id: ch.id,
                        title: ch.title,
                        desc: ch.description,
                        glossary,
                    });
                }
            }
        }
        if let Some(lim) = req.limit {
            list.truncate(lim);
        }
        list
    };
    let total = items.len();
    {
        let mut s = a.translation_batch.state.lock_or_recover();
        if s.generation == generation {
            s.total = total;
        }
    }
    if total == 0 || stop_flag.load(Ordering::SeqCst) {
        drop(reservation);
        return Ok(Json(serde_json::to_value(a.translation_batch.snapshot()).unwrap()));
    }
    let queue = Arc::new(Mutex::new(VecDeque::from(items)));
    let remaining_workers = Arc::new(Mutex::new(BATCH_CONCURRENCY.min(total)));
    let worker_count = BATCH_CONCURRENCY.min(total);
    let mut handles = Vec::with_capacity(worker_count);
    for _ in 0..worker_count {
        let app = a.clone();
        let runner = Arc::clone(&a.translation_batch);
        let q = Arc::clone(&queue);
        let flag = Arc::clone(&stop_flag);
        let rem = Arc::clone(&remaining_workers);
        let cfg = settings.clone();
        let handle = tokio::spawn(async move {
            loop {
                if flag.load(Ordering::SeqCst) {
                    break;
                }
                let item = q.lock_or_recover().pop_front();
                let Some(item) = item else {
                    break;
                };
                {
                    runner.state.lock_or_recover().current_title = Some(item.title.clone());
                }
                let shash = source_hash(&item.desc);
                match execute_llm_translation(&app.device_dir, &cfg, &item.desc, &item.glossary).await {
                    Ok((translated, model_name)) => {
                        if flag.load(Ordering::SeqCst) {
                            break;
                        }
                        let now = db::now();
                        let saved = {
                            let c = app.db.lock_or_recover();
                            let res=c.execute("INSERT INTO translations(target_kind,target_id,target_lang,source_hash,translated_text,provider,model,updated) VALUES(?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(target_kind,target_id,target_lang) DO UPDATE SET source_hash=excluded.source_hash,translated_text=excluded.translated_text,provider=excluded.provider,model=excluded.model,updated=excluded.updated",params![item.kind,&item.id,&cfg.target_language,&shash,&translated,cfg.provider.as_str(),&model_name,now]);
                            if res.is_ok() {
                                let _ = crate::catalog_changes::bump(&c);
                            }
                            res
                        };
                        let mut s = runner.state.lock_or_recover();
                        match saved {
                            Ok(_) => s.translated += 1,
                            Err(e) => {
                                s.failed += 1;
                                s.last_error = Some(e.to_string());
                            }
                        }
                    }
                    Err(e) => {
                        let mut s = runner.state.lock_or_recover();
                        s.failed += 1;
                        s.last_error = Some(e);
                    }
                }
                tokio::time::sleep(Duration::from_millis(BATCH_PACING_MS)).await;
            }
            let last = {
                let mut r = rem.lock_or_recover();
                *r = r.saturating_sub(1);
                *r == 0
            };
            if last {
                runner.finish(generation);
            }
        });
        handles.push(handle.abort_handle());
    }
    // Workers own the batch now. Register their handles only if it is still this batch, so cancel reaches them.
    reservation.armed = false;
    {
        let s = a.translation_batch.state.lock_or_recover();
        if s.generation == generation && s.running {
            *a.translation_batch.abort.lock_or_recover() = handles;
        } else {
            for h in handles {
                h.abort();
            }
        }
    }
    Ok(Json(serde_json::to_value(a.translation_batch.snapshot()).unwrap()))
}

pub async fn cancel_batch(State(a): State<App>, h: HeaderMap) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    let cancelled = a.translation_batch.cancel();
    Ok(Json(json!({"cancelled":cancelled,"status":a.translation_batch.snapshot()})))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::post as axum_post, Router};

    async fn mock_llm_server() -> (String, tokio::task::JoinHandle<()>) {
        let app=Router::new()
   .route("/v1/chat/completions",axum_post(|Json(body):Json<Value>|async move{
    let text=body["messages"].as_array().and_then(|m|m.last()).and_then(|m|m["content"].as_str()).unwrap_or("");
    Json(json!({"id":"cmpl-1","object":"chat.completion","model":"gpt-test","choices":[{"index":0,"message":{"role":"assistant","content":format!("OPENAI_ZH:{text}")},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":5,"total_tokens":10}}))
   }))
   .route("/v1/messages",axum_post(|Json(body):Json<Value>|async move{
    let text=body["messages"].as_array().and_then(|m|m.last()).and_then(|m|m["content"].as_str()).unwrap_or("");
    Json(json!({"id":"msg-1","type":"message","role":"assistant","model":"claude-test","content":[{"type":"text","text":format!("CLAUDE_ZH:{text}")}],"stop_reason":"end_turn","usage":{"input_tokens":5,"output_tokens":5}}))
   }))
   .route("/v1beta/models/{model_action}",axum_post(|Json(body):Json<Value>|async move{
    let text=body["contents"].as_array().and_then(|c|c.first()).and_then(|c|c["parts"].as_array()).and_then(|p|p.first()).and_then(|p|p["text"].as_str()).unwrap_or("");
    Json(json!({"candidates":[{"content":{"role":"model","parts":[{"text":format!("GEMINI_ZH:{text}")}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":5,"totalTokenCount":10}}))
   }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), task)
    }

    #[test]
    fn batch_reservation_is_exclusive_released_on_failure_and_ignores_stale_workers() {
        let runner = BatchRunner::default();
        let flag = Arc::new(AtomicBool::new(false));
        let first = runner.reserve("works", "ja", &flag).map_err(|e| e.0).unwrap();
        assert!(runner.reserve("works", "ja", &flag).is_err());
        assert!(runner.snapshot().running);
        drop(first);
        assert!(!runner.snapshot().running);
        let mut old = runner.reserve("works", "ja", &flag).map_err(|e| e.0).unwrap();
        old.armed = false;
        let stale = old.generation;
        drop(old);
        assert!(runner.cancel());
        assert!(flag.load(Ordering::SeqCst));
        let mut current =
            runner.reserve("all", "en", &Arc::new(AtomicBool::new(false))).map_err(|e| e.0).unwrap();
        current.armed = false;
        drop(current);
        runner.finish(stale);
        assert!(runner.snapshot().running, "a stale worker must not end a newer batch");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn concurrent_batch_starts_run_one_worker_set_that_cancel_stops() {
        // A provider that accepts connections and never answers keeps the batch running.
        let silent = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1/", silent.local_addr().unwrap());
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("state")).unwrap();
        save_settings(
            &app.device_dir,
            &StoredSettings { base_url: base, model: "gpt-test".into(), ..StoredSettings::default() },
        )
        .unwrap();
        app.db.lock().unwrap().execute("INSERT INTO works(id,title,original_title,description) VALUES('w1','Summer','Summer','Hello'),('w2','Winter','Winter','Cold')",[]).unwrap();
        let mut owner = HeaderMap::new();
        owner.insert(axum::http::header::AUTHORIZATION, format!("Bearer {}", app.token).parse().unwrap());
        let gate = Arc::new(tokio::sync::Barrier::new(8));
        let mut calls = Vec::new();
        for _ in 0..8 {
            let (app, owner, gate) = (app.clone(), owner.clone(), gate.clone());
            calls.push(tokio::spawn(async move {
                gate.wait().await;
                start_batch(State(app), owner, Json(BatchRequest::default())).await.is_ok()
            }));
        }
        let mut started = 0;
        for call in calls {
            if call.await.unwrap() {
                started += 1;
            }
        }
        assert_eq!(started, 1, "only one of the simultaneous starts may run");
        assert!(app.translation_batch.snapshot().running);
        assert_eq!(app.translation_batch.abort.lock().unwrap().len(), 2);
        let cancelled = cancel_batch(State(app.clone()), owner.clone()).await.map_err(|e| e.0).unwrap().0;
        assert_eq!(cancelled["cancelled"], true);
        assert!(!app.translation_batch.snapshot().running);
        assert!(app.translation_batch.abort.lock().unwrap().is_empty());
        assert!(start_batch(State(app.clone()), owner.clone(), Json(BatchRequest::default())).await.is_ok());
        app.translation_batch.cancel();
    }

    #[test]
    fn base_url_normalization_and_validation() {
        assert_eq!(normalize_base_url("https://api.example.com/v1").unwrap(), "https://api.example.com/v1/");
        assert_eq!(normalize_base_url("http://127.0.0.1:11434/v1/").unwrap(), "http://127.0.0.1:11434/v1/");
        assert_eq!(normalize_base_url("  ").unwrap(), "");
        assert!(normalize_base_url("ftp://example.com").is_err());
        assert!(normalize_base_url("https://user:pass@example.com/v1").is_err());
        assert!(normalize_base_url("https://example.com/v1?key=1").is_err());
    }

    #[tokio::test]
    async fn saved_key_is_never_sent_to_a_different_endpoint() {
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("state")).unwrap();
        let mut owner = HeaderMap::new();
        owner.insert(axum::http::header::AUTHORIZATION, format!("Bearer {}", app.token).parse().unwrap());
        let patch = |provider: Option<Provider>, base: Option<&str>, key: Option<&str>| {
            Json(SettingsPatch {
                provider,
                base_url: base.map(str::to_owned),
                model: None,
                target_language: None,
                system_prompt: None,
                keep_original_names: None,
                api_key: key.map(str::to_owned),
                clear_api_key: false,
            })
        };
        let _ = save_settings_route(
            State(app.clone()),
            owner.clone(),
            patch(Some(Provider::Openai), Some("https://llm.example.com/v1"), Some("secret-key")),
        )
        .await
        .map_err(|e| e.0)
        .unwrap();
        let moved =
            TestRequest { base_url: Some("http://attacker.invalid/".into()), ..TestRequest::default() };
        let err = test_connection(State(app.clone()), owner.clone(), Json(moved))
            .await
            .err()
            .expect("test must refuse a new endpoint without a key")
            .0;
        assert_eq!(err, KEY_FOR_NEW_ENDPOINT);
        let other_provider = TestRequest { provider: Some(Provider::Claude), ..TestRequest::default() };
        assert!(test_connection(State(app.clone()), owner.clone(), Json(other_provider)).await.is_err());
        let err = save_settings_route(
            State(app.clone()),
            owner.clone(),
            patch(None, Some("http://attacker.invalid/"), None),
        )
        .await
        .err()
        .expect("save must refuse a new endpoint without a key")
        .0;
        assert_eq!(err, KEY_FOR_NEW_ENDPOINT);
        assert_eq!(load_settings(&app.device_dir).base_url, "https://llm.example.com/v1/");
        // Unchanged endpoint still keeps the saved key; a new key moves it with the endpoint.
        let _ = save_settings_route(
            State(app.clone()),
            owner.clone(),
            patch(None, Some("https://llm.example.com/v1/"), None),
        )
        .await
        .map_err(|e| e.0)
        .unwrap();
        let _ = save_settings_route(
            State(app.clone()),
            owner.clone(),
            patch(None, Some("https://other.example.com/v1"), Some("new-key")),
        )
        .await
        .map_err(|e| e.0)
        .unwrap();
        let id = load_settings(&app.device_dir).credential_id.unwrap();
        assert_eq!(cred_read(&app.device_dir, &id).unwrap(), "new-key");
    }

    #[tokio::test]
    async fn genai_supports_openai_claude_and_gemini_protocols_with_caching_and_staleness() {
        let (base, server) = mock_llm_server().await;
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("state")).unwrap();
        app.db.lock().unwrap().execute("INSERT INTO works(id,title,original_title,description) VALUES('w1','Summer','サマー','Hello [spoiler]secret[/spoiler]')",[]).unwrap();
        let mut owner = HeaderMap::new();
        owner.insert(axum::http::header::AUTHORIZATION, format!("Bearer {}", app.token).parse().unwrap());

        let fresh = get_settings(State(app.clone()), owner.clone()).await.map_err(|e| e.0).unwrap().0;
        assert_eq!(fresh["target_language_set"], false);
        // 1. OpenAI-compatible + keep_original_names glossary injection
        let saved = save_settings_route(
            State(app.clone()),
            owner.clone(),
            Json(SettingsPatch {
                provider: Some(Provider::Openai),
                base_url: Some(format!("{base}/v1")),
                model: Some("gpt-test".into()),
                target_language: Some("zh-TW".into()),
                system_prompt: None,
                keep_original_names: Some(true),
                api_key: Some("test-openai-key".into()),
                clear_api_key: false,
            }),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(saved["has_api_key"], true);
        assert_eq!(saved["configured"], true);
        assert_eq!(saved["target_language_set"], true);
        assert_eq!(saved["keep_original_names"], true);
        let res = translate_work(
            State(app.clone()),
            owner.clone(),
            ApiPath("w1".into()),
            Json(TranslateRequest::default()),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(res["translation"]["translated_text"], "OPENAI_ZH:Hello [spoiler]secret[/spoiler]");
        assert_eq!(res["translation"]["cached"], false);
        // Second call returns cached without hitting provider
        let hit = translate_work(
            State(app.clone()),
            owner.clone(),
            ApiPath("w1".into()),
            Json(TranslateRequest::default()),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(hit["translation"]["cached"], true);
        // Updating description marks translation stale
        app.db
            .lock()
            .unwrap()
            .execute("UPDATE works SET description='Updated text' WHERE id='w1'", [])
            .unwrap();
        let fetched = get_work_translation(
            State(app.clone()),
            owner.clone(),
            ApiPath("w1".into()),
            Query(GetQuery::default()),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(fetched["translation"]["stale"], true);

        // Another language is a translation of its own beside the first, and the setting stays as it is.
        let into = |lang: &str| TranslateRequest { lang: Some(lang.into()), ..TranslateRequest::default() };
        let ja = translate_work(State(app.clone()), owner.clone(), ApiPath("w1".into()), Json(into("ja")))
            .await
            .map_err(|e| e.0)
            .unwrap()
            .0;
        assert_eq!(ja["target_language"], "ja");
        assert_eq!(ja["translation"]["translated_text"], "OPENAI_ZH:Updated text");
        let asked = |lang: Option<&str>| {
            get_work_translation(
                State(app.clone()),
                owner.clone(),
                ApiPath("w1".into()),
                Query(GetQuery { lang: lang.map(Into::into), ..GetQuery::default() }),
            )
        };
        let first = asked(None).await.map_err(|e| e.0).unwrap().0;
        assert_eq!(first["target_language"], "zh-TW");
        assert_eq!(first["translation"]["stale"], true);
        let mut both: Vec<&str> =
            first["languages"].as_array().unwrap().iter().map(|l| l.as_str().unwrap()).collect();
        both.sort_unstable();
        assert_eq!(both, ["ja", "zh-TW"]);
        // Asking for one that is not there translates nothing.
        let none = asked(Some("en")).await.map_err(|e| e.0).unwrap().0;
        assert_eq!(none["translation"], Value::Null);
        assert_eq!(none["languages"].as_array().unwrap().len(), 2);
        let deleted = delete_work_translation(
            State(app.clone()),
            owner.clone(),
            ApiPath("w1".into()),
            Query(DeleteQuery { lang: Some("ja".into()) }),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(deleted["languages"], json!(["zh-TW"]));

        // 2. Claude-compatible
        let _ = save_settings_route(
            State(app.clone()),
            owner.clone(),
            Json(SettingsPatch {
                provider: Some(Provider::Claude),
                base_url: Some(format!("{base}/v1")),
                model: Some("claude-test".into()),
                target_language: None,
                system_prompt: None,
                keep_original_names: Some(false),
                api_key: Some("test-claude-key".into()),
                clear_api_key: false,
            }),
        )
        .await
        .map_err(|e| e.0)
        .unwrap();
        let res = translate_work(
            State(app.clone()),
            owner.clone(),
            ApiPath("w1".into()),
            Json(TranslateRequest { source_text: None, lang: None, force: true }),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(res["translation"]["translated_text"], "CLAUDE_ZH:Updated text");
        assert_eq!(res["translation"]["provider"], "claude");

        // 3. Gemini-compatible + character translation
        let _ = save_settings_route(
            State(app.clone()),
            owner.clone(),
            Json(SettingsPatch {
                provider: Some(Provider::Gemini),
                base_url: Some(format!("{base}/v1beta")),
                model: Some("gemini-2.5-flash".into()),
                target_language: None,
                system_prompt: None,
                keep_original_names: Some(true),
                api_key: Some("test-gemini-key".into()),
                clear_api_key: false,
            }),
        )
        .await
        .map_err(|e| e.0)
        .unwrap();
        let res = translate_character(
            State(app.clone()),
            owner.clone(),
            ApiPath("c123".into()),
            Json(TranslateRequest { source_text: Some("Heroine bio".into()), lang: None, force: false }),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(res["translation"]["translated_text"], "GEMINI_ZH:Heroine bio");
        assert_eq!(res["translation"]["provider"], "gemini");

        // 4. Test connection endpoint
        let tested = test_connection(State(app.clone()), owner.clone(), Json(TestRequest::default()))
            .await
            .map_err(|e| e.0)
            .unwrap()
            .0;
        assert_eq!(tested["ok"], true);
        assert_eq!(tested["provider"], "gemini");

        // 5. Batch translation translates untranslated works AND cached characters
        app.db.lock().unwrap().execute("INSERT INTO works(id,title,original_title,vndb_id,description) VALUES('w2','Winter','ウィンター','v99','Cold snow')",[]).unwrap();
        app.db.lock().unwrap().execute("INSERT INTO settings(key,value) VALUES('exploration.v4.work.v99.1',?1)",[json!({"characters":[{"id":"c900","name":"Hoshino Nagisa","original":"星野 なぎさ","description":"Cheerful classmate"}]}).to_string()]).unwrap();
        let prompt_with_names = effective_system_prompt(
            &load_settings(&app.device_dir),
            &work_glossary_from_db(&app.db.lock().unwrap(), "w2"),
        );
        assert!(prompt_with_names.contains("Hoshino Nagisa -> 星野 なぎさ"));
        let started = start_batch(
            State(app.clone()),
            owner.clone(),
            Json(BatchRequest { limit: None, force: false, scope: "all".into() }),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(started["total"], 2);
        for _ in 0..40 {
            if !app.translation_batch.snapshot().running {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let done = app.translation_batch.snapshot();
        assert!(!done.running);
        assert_eq!(done.translated, 2);
        assert_eq!(done.failed, 0);
        let w2 = get_work_translation(
            State(app.clone()),
            owner.clone(),
            ApiPath("w2".into()),
            Query(GetQuery::default()),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(w2["translation"]["translated_text"], "GEMINI_ZH:Cold snow");
        let c900 = get_character_translation(
            State(app.clone()),
            owner.clone(),
            ApiPath("c900".into()),
            Query(GetQuery::default()),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(c900["translation"]["translated_text"], "GEMINI_ZH:Cheerful classmate");

        // 6. Delete translation & clear key
        let del = delete_character_translation(
            State(app.clone()),
            owner.clone(),
            ApiPath("c123".into()),
            Query(DeleteQuery::default()),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(del["deleted"], true);
        let cleared = save_settings_route(
            State(app.clone()),
            owner.clone(),
            Json(SettingsPatch {
                provider: None,
                base_url: Some("https://api.openai.com/v1".into()),
                model: None,
                target_language: None,
                system_prompt: None,
                keep_original_names: None,
                api_key: None,
                clear_api_key: true,
            }),
        )
        .await
        .map_err(|e| e.0)
        .unwrap()
        .0;
        assert_eq!(cleared["has_api_key"], false);
        assert_eq!(cleared["configured"], false);

        server.abort();
    }
}
