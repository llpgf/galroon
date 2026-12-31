//! What source tags and character traits are called in the languages of the interface.
//!
//! `terms.tsv` comes with Galroon: id, VNDB's name, and one name per language (tools/term-names). The source name
//! stays what everything is stored, filtered and synced by; these are only shown. A name of one's own goes before the
//! one that comes with Galroon, and one asked from the translation service only fills a gap.
use super::*;
use std::sync::OnceLock;

const TABLE: &str = include_str!("terms.tsv");
const STORE_TAGS: &str = include_str!("store-tags.tsv");
// Older collections still filter by the name they imported.
const FORMER_TAGS: &[(&str, &str)] = &[("g1403", "Varying Ending Songs")];
const LANGUAGES: [&str; 3] = ["zh-TW", "zh-CN", "ja"];
/// Names asked of the service at once.
const AT_ONCE: usize = 40;
const MAX_NAME: usize = 80;

pub(crate) fn erotic_tag(id: &str) -> bool {
    static IDS: OnceLock<HashSet<&str>> = OnceLock::new();
    IDS.get_or_init(|| include_str!("ero.txt").lines().collect()).contains(id)
}
struct Known {
    /// By id: source name, and the names by language.
    terms: HashMap<&'static str, (&'static str, [&'static str; 3])>,
    /// Works keep their tags by name.
    tags: HashMap<String, &'static str>,
}
fn known() -> &'static Known {
    static KNOWN: OnceLock<Known> = OnceLock::new();
    KNOWN.get_or_init(|| {
        let (mut terms, mut tags) = (HashMap::new(), HashMap::new());
        for line in TABLE.lines() {
            let mut cells = line.split('\t');
            let (Some(id), Some(name)) = (cells.next(), cells.next()) else { continue };
            if id.starts_with('g') {
                tags.insert(name.to_lowercase(), id);
            }
            terms.insert(id, (name, std::array::from_fn(|_| cells.next().unwrap_or_default())));
        }
        for line in STORE_TAGS.lines() {
            let mut cells = line.split('\t');
            let id = cells.next().unwrap();
            let name = id.strip_prefix("n:").unwrap();
            tags.insert(name.to_lowercase(), id);
            terms.insert(id, (name, [cells.next().unwrap(), cells.next().unwrap(), name]));
        }
        for &(id, name) in FORMER_TAGS {
            tags.insert(name.to_lowercase(), id);
        }
        Known { terms, tags }
    })
}
/// The names of a tag in every language, for the search.
pub(crate) fn spoken(tag: &str) -> impl Iterator<Item = &'static str> {
    let known = known();
    let names = known.tags.get(&tag.to_lowercase()).map(|id| known.terms[id].1).unwrap_or_default();
    names.into_iter()
}
pub(crate) fn migrate(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS term_names(term TEXT NOT NULL,lang TEXT NOT NULL,text TEXT NOT NULL,own INTEGER NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(term,lang));")
}
fn language(lang: &str) -> R<usize> {
    LANGUAGES.iter().position(|known| *known == lang).ok_or_else(|| "Unknown interface language".into())
}
/// `g12` and `i12` as on VNDB; `n:Name` for a tag that is not VNDB's, such as one from Steam.
fn valid_term(term: &str) -> bool {
    match term.strip_prefix("n:") {
        Some(name) => !name.trim().is_empty() && name.len() <= 200 && !name.chars().any(char::is_control),
        None => {
            term.len() <= 10
                && term
                    .strip_prefix(['g', 'i'])
                    .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        }
    }
}
fn valid_name(text: &str) -> Option<&str> {
    let text = text.trim();
    (!text.is_empty() && text.chars().count() <= MAX_NAME && !text.chars().any(char::is_control))
        .then_some(text)
}
/// Names saved here, by term.
fn saved(c: &Connection, lang: &str) -> rusqlite::Result<HashMap<String, (String, bool)>> {
    c.prepare_cached("SELECT term,text,own FROM term_names WHERE lang=?1")?
        .query_map([lang], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
        .collect()
}
#[derive(Deserialize)]
struct Seen {
    name: Option<String>,
    group: Option<String>,
}
/// Current and former names can occur together in one collection.
fn tag_names<'a>(
    term: &'a str,
    seen: &'a std::collections::BTreeMap<String, Seen>,
) -> impl Iterator<Item = &'a str> {
    let name = known()
        .terms
        .get(term)
        .map(|row| row.0)
        .or_else(|| term.strip_prefix("n:"))
        .or_else(|| seen.get(term)?.name.as_deref());
    name.into_iter().chain(FORMER_TAGS.iter().filter_map(move |&(id, old)| (id == term).then_some(old)))
}
/// Names of tags saved here in any language, for the search, by source name in lower case.
pub(crate) fn saved_tags(c: &Connection) -> rusqlite::Result<HashMap<String, Vec<String>>> {
    let rows = c
        .prepare_cached("SELECT term,text FROM term_names WHERE term NOT GLOB 'i[0-9]*' ORDER BY term,lang")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Vec<(String, String)>>>()?;
    let mut out = HashMap::<_, Vec<_>>::new();
    if !rows.is_empty() {
        let seen = seen(c)?;
        for (term, text) in rows {
            for name in tag_names(&term, &seen) {
                out.entry(name.to_lowercase()).or_default().push(text.clone());
            }
        }
    }
    Ok(out)
}
/// VNDB's tags and traits that the collection has come across, by id.
fn seen(c: &Connection) -> rusqlite::Result<std::collections::BTreeMap<String, Seen>> {
    let mut statement = c.prepare_cached(
        "SELECT substr(key,11),value FROM settings WHERE key>='vndb.term.' AND key<'vndb.term.~'",
    )?;
    let rows = statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    let mut out = std::collections::BTreeMap::new();
    for row in rows {
        let (id, value) = row?;
        if let Ok(term) = serde_json::from_str::<Seen>(&value) {
            out.insert(id, term);
        }
    }
    Ok(out)
}
#[derive(Serialize)]
struct Entry {
    term: String,
    kind: &'static str,
    name: String,
    group: Option<String>,
    text: Option<String>,
    built_in: Option<&'static str>,
    /// `built_in`, `service` or `own`.
    source: Option<&'static str>,
}
/// Every tag and trait of the collection with its name in `lang`.
fn entries(c: &Connection, lang: &str, pages: &crate::collection_profiles::PageTerms) -> R<Vec<Entry>> {
    let at = language(lang)?;
    let known = known();
    let mut saved = saved(c, lang).map_err(|e| e.to_string())?;
    let mut found = Vec::<(String, String, Option<String>)>::new();
    let mut names = HashSet::new();
    let mut ids = HashSet::new();
    let mut collected = seen(c).map_err(|e| e.to_string())?;
    for (id, label) in &pages.labels {
        collected.insert(id.clone(), Seen { name: Some(label.name.clone()), group: label.group.clone() });
    }
    for (id, term) in collected {
        let Some(name) = term.name else { continue };
        if id.starts_with('g') {
            names.insert(name.to_lowercase());
            ids.insert(id.clone());
        }
        found.push((id, name, term.group));
    }
    let mut statement = c
        .prepare_cached("SELECT DISTINCT tags FROM works WHERE merged_into IS NULL")
        .map_err(|e| e.to_string())?;
    let rows = statement.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    for tags in rows {
        let tags = serde_json::from_str(&tags.map_err(|e| e.to_string())?).unwrap_or_default();
        for name in crate::collection_query::tag_names(&tags) {
            let folded = name.to_lowercase();
            let id = known.tags.get(&folded).map_or_else(|| format!("n:{name}"), |id| (*id).to_owned());
            if names.insert(folded) && ids.insert(id.clone()) {
                found.push((id, name, None));
            }
        }
    }
    let mut out = found
        .into_iter()
        .map(|(term, name, group)| {
            let row = known.terms.get(term.as_str());
            let built_in = row.map(|(_, names)| names[at]);
            let (text, source) = match (saved.remove(&term), built_in) {
                (Some((text, true)), _) => (Some(text), Some("own")),
                (_, Some(text)) => (Some(text.to_owned()), Some("built_in")),
                (Some((text, false)), None) => (Some(text), Some("service")),
                (None, None) => (None, None),
            };

            let kind = if term.starts_with('i') { "trait" } else { "tag" };
            Entry { term, kind, name, group, text, built_in, source }
        })
        .collect::<Vec<_>>();
    out.sort_by_cached_key(|entry| (entry.kind, entry.name.to_lowercase()));
    Ok(out)
}
#[derive(Deserialize)]
pub struct Language {
    lang: String,
}
/// Works keep tag names. Statistics also know each source ID, even when two labels are identical.
pub async fn get(State(a): State<App>, h: HeaderMap, Query(q): Query<Language>) -> crate::Result<Value> {
    crate::access::authenticate(&a, &h)?;
    let at = language(&q.lang)?;
    let (mut tags, mut traits) = (serde_json::Map::new(), serde_json::Map::new());
    for (id, (name, names)) in &known().terms {
        if !id.starts_with('i') {
            tags.insert((*name).to_owned(), json!(names[at]));
        } else {
            traits.insert((*id).to_owned(), json!(names[at]));
        }
    }
    for &(id, name) in FORMER_TAGS {
        tags.insert(name.to_owned(), json!(known().terms[id].1[at]));
    }
    let c = a.db.read();
    let saved = saved(&c, &q.lang)?;
    let seen = if saved.is_empty() { Default::default() } else { seen(&c)? };
    let mut tag_ids = serde_json::Map::new();
    for (term, (text, own)) in saved {
        if term.starts_with('i') {
            if own || !traits.contains_key(&term) {
                traits.insert(term, json!(text));
            }
            continue;
        }
        if term.starts_with('g') && (own || !known().terms.contains_key(term.as_str())) {
            tag_ids.insert(term.clone(), json!(text));
        }
        for name in tag_names(&term, &seen) {
            if own || !tags.contains_key(name) {
                tags.insert(name.to_owned(), json!(text));
            }
        }
    }
    // A name-only work cannot tell which translation belongs to it. Keep the source label there.
    let mut unique = HashSet::new();
    for (id, label) in &seen {
        if !id.starts_with('g') {
            continue;
        }
        let Some(name) = label.name.as_deref() else { continue };
        if !unique.insert(name) {
            tags.remove(name);
        }
        if let Some((_, names)) = known().terms.get(id.as_str()) {
            tag_ids.entry(id).or_insert_with(|| json!(names[at]));
        }
    }
    Ok(Json(json!({"lang":q.lang,"tags":tags,"tag_ids":tag_ids,"traits":traits})))
}
pub async fn list(State(a): State<App>, h: HeaderMap, Query(q): Query<Language>) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    let pages = a.finder.page_terms(&a, false)?;
    let items = entries(&a.db.read(), &q.lang, &pages)?;
    let configured = is_configured(&a.device_dir, &load_settings(&a.device_dir));
    let missing = items.iter().filter(|entry| entry.text.is_none()).count();
    Ok(Json(json!({"lang":q.lang,"missing":missing,"service":configured,"items":items})))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    lang: String,
    term: String,
    /// None goes back to the name that comes with Galroon.
    text: Option<String>,
}
pub async fn save(State(a): State<App>, h: HeaderMap, Json(v): Json<Change>) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    language(&v.lang)?;
    if !valid_term(&v.term) {
        return Err(ApiError("Unknown tag or trait".into()));
    }
    let c = a.db.lock_or_recover();
    match v.text.as_deref() {
        None => {
            c.execute("DELETE FROM term_names WHERE term=?1 AND lang=?2", params![v.term, v.lang])?;
        }
        Some(text) => {
            let text = valid_name(text)
                .ok_or_else(|| ApiError(crate::say::TERM_NAME_INVALID.with(&[("limit", &MAX_NAME)])))?;
            c.execute("INSERT INTO term_names(term,lang,text,own,updated) VALUES(?1,?2,?3,1,?4) ON CONFLICT(term,lang) DO UPDATE SET text=excluded.text,own=1,updated=excluded.updated",params![v.term,v.lang,text,db::now()])?;
        }
    }
    drop(c);
    a.finder.tell();
    Ok(Json(json!({"saved":true})))
}
fn prompt(lang: &str) -> String {
    format!(
        "You translate the names of tags and character traits of a visual novel database into {}. They are short labels: use the word players of visual novels use, not an explanation. `group` says what a trait describes.\n\
         You get a JSON array of {{\"id\",\"group\",\"name\"}}. Answer with one JSON object only, from each id to its translation.",
        language_name(lang)
    )
}
/// The names in an answer that were asked for. A service may wrap its JSON in words or a code fence.
fn answered(answer: &str, asked: &[Entry]) -> R<Vec<(String, String)>> {
    let body = answer.find('{').zip(answer.rfind('}')).and_then(|(from, to)| answer.get(from..=to));
    let names = body
        .and_then(|body| serde_json::from_str::<HashMap<String, Value>>(body).ok())
        .ok_or_else(|| crate::say::TRANSLATION_EMPTY.to_string())?;
    Ok(asked
        .iter()
        .filter_map(|entry| {
            Some((entry.term.clone(), valid_name(names.get(&entry.term)?.as_str()?)?.to_owned()))
        })
        .collect())
}
/// Asks the translation service for the names that are missing.
pub async fn fill(State(a): State<App>, h: HeaderMap, Json(v): Json<Language>) -> crate::Result<Value> {
    require_writable(&a, &h)?;
    language(&v.lang)?;
    let settings = load_settings(&a.device_dir);
    if !is_configured(&a.device_dir, &settings) {
        return Err(ApiError(crate::say::TRANSLATION_NOT_CONFIGURED.into()));
    }
    let stop = Arc::new(AtomicBool::new(false));
    let mut reservation = a.translation_batch.reserve("terms", &v.lang, &stop)?;
    let generation = reservation.generation;
    let pages = a.finder.page_terms(&a, false)?;
    let mut missing = entries(&a.db.read(), &v.lang, &pages)?;
    missing.retain(|entry| entry.text.is_none());
    a.translation_batch.state.lock_or_recover().total = missing.len();
    if missing.is_empty() {
        drop(reservation);
        return Ok(Json(serde_json::to_value(a.translation_batch.snapshot()).unwrap()));
    }
    let app = a.clone();
    let task = tokio::spawn(async move {
        while !missing.is_empty() && !stop.load(Ordering::SeqCst) {
            let rest = missing.split_off(missing.len().min(AT_ONCE));
            let asked = std::mem::replace(&mut missing, rest);
            let question = json!(asked
                .iter()
                .map(|entry| json!({"id":entry.term,"group":entry.group,"name":entry.name}))
                .collect::<Vec<_>>());
            let answer = ask(&app.device_dir, &settings, prompt(&v.lang), &question.to_string()).await;
            if stop.load(Ordering::SeqCst) {
                break;
            }
            let result = answer.and_then(|(text, _)| answered(&text, &asked)).and_then(|names| {
                let mut c = app.db.lock_or_recover();
                let tx = c.transaction().map_err(|e| e.to_string())?;
                for (term, text) in &names {
                    tx.execute("INSERT INTO term_names(term,lang,text,own,updated) VALUES(?1,?2,?3,0,?4) ON CONFLICT(term,lang) DO NOTHING",params![term,v.lang,text,db::now()]).map_err(|e| e.to_string())?;
                }
                tx.commit().map_err(|e| e.to_string())?;
                Ok(names.len())
            });
            {
                let mut status = app.translation_batch.state.lock_or_recover();
                match result {
                    Ok(count) => {
                        status.translated += count;
                        status.failed += asked.len() - count;
                    }
                    Err(error) => {
                        status.failed += asked.len();
                        status.last_error = Some(error);
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(BATCH_PACING_MS)).await;
        }
        app.finder.tell();
        app.translation_batch.finish(generation);
    });
    reservation.armed = false;
    let status = a.translation_batch.state.lock_or_recover();
    if status.generation == generation && status.running {
        *a.translation_batch.abort.lock_or_recover() = vec![task.abort_handle()];
    }
    drop(status);
    Ok(Json(serde_json::to_value(a.translation_batch.snapshot()).unwrap()))
}
#[cfg(test)]
mod tests;
