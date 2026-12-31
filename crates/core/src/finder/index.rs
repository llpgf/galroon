//! What can be found: every work of the collection, and everyone and everything its saved VNDB pages name.
//!
//! All of it is already stored: work pages in the catalog, biographies with their aliases in the artwork
//! library. The index keeps only names and who belongs to which work, in memory. Nothing asks a provider.
use super::text::Key;
use crate::{relation_projection, ApiError, App, LockExt};
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};

type R<T> = Result<T, ApiError>;

/// Where a name of a work comes from, best first.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Origin {
    Title,
    Alias,
    /// The Chinese title on Bangumi, or one VNDB has in another language.
    Translation,
    Studio,
    Tag,
}
pub(super) struct Name {
    pub text: Arc<str>,
    pub key: Arc<Key>,
}
pub(super) struct Work {
    pub id: Arc<str>,
    pub vndb: Option<Arc<str>>,
    pub names: Vec<(Origin, Name)>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub(super) enum Kind {
    Person,
    Character,
    Company,
}
impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Person => "person",
            Self::Character => "character",
            Self::Company => "company",
        }
    }
}
/// What an entity does in one work.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Credit {
    pub vndb: Arc<str>,
    /// A person can work under another name each time.
    pub credited: Option<Arc<str>>,
    /// The characters a person voices here.
    pub voices: Vec<Arc<str>>,
    pub roles: BTreeSet<Arc<str>>,
}
pub(super) struct Entity {
    pub kind: Kind,
    pub id: Arc<str>,
    pub name: Arc<str>,
    pub original: Option<Arc<str>>,
    pub image: Option<Value>,
    pub names: Vec<Name>,
    pub credits: Vec<Credit>,
}
impl Entity {
    /// Decides between equally good names: the heroine before a classmate, the busier voice before the other.
    pub fn weight(&self) -> usize {
        let part = |role: &Arc<str>| match &**role {
            "main" => 3,
            "primary" => 2,
            "side" => 1,
            _ => 0,
        };
        match self.kind {
            Kind::Character => self.credits.iter().flat_map(|c| &c.roles).map(part).max().unwrap_or(0),
            _ => self.credits.len(),
        }
    }
}
#[derive(Default)]
pub(super) struct Snapshot {
    pub works: Vec<Arc<Work>>,
    /// Positions of the works with a VNDB identity.
    pub by_vndb: HashMap<Arc<str>, Vec<usize>>,
    pub entities: Arc<Vec<Entity>>,
    /// Names of people are still being read, so more may be found in a moment.
    pub pending: bool,
}

/// One saved work page, reduced to names. What a page hides as a spoiler never gets here.
#[derive(Default)]
struct Page {
    stamp: Stamp,
    people: Vec<Credited>,
    characters: Vec<Credited>,
    companies: Vec<Credited>,
}
#[derive(Default)]
struct Credited {
    id: Arc<str>,
    name: Arc<str>,
    original: Option<Arc<str>>,
    image: Option<Value>,
    voices: Option<Arc<str>>,
    role: Option<Arc<str>>,
}
/// Changes when the page or a local correction of it does: replacing a setting gives it a new row number.
#[derive(Clone, Debug, Default, PartialEq)]
struct Stamp {
    row: i64,
    bytes: i64,
    corrections: i64,
    hidden: i64,
}
struct Biography {
    name: Arc<str>,
    original: Option<Arc<str>>,
    aliases: Vec<Arc<str>>,
    /// Latin spellings of an alias, with the alias they belong to.
    latin: Vec<(Arc<str>, Arc<str>)>,
}

/// Names repeat across works and refreshes; each is prepared once.
#[derive(Default)]
struct Keys(HashMap<Arc<str>, Arc<Key>>);
impl Keys {
    fn name(&mut self, text: &str) -> Name {
        self.shown(text, text)
    }
    /// A name found by one spelling and shown as another.
    fn shown(&mut self, spelling: &str, text: &str) -> Name {
        let key = match self.0.get(spelling) {
            Some(key) => key.clone(),
            None => self.0.entry(spelling.into()).or_insert(Arc::new(Key::new(spelling))).clone(),
        };
        Name { text: text.into(), key }
    }
}

#[derive(Default)]
struct Works {
    at: Option<Moment>,
    keys: Keys,
    known: HashMap<Arc<str>, (Row, Arc<Work>)>,
    list: Vec<Arc<Work>>,
}
#[derive(Default)]
struct People {
    at: Option<Moment>,
    keys: Keys,
    pages: BTreeMap<Arc<str>, Page>,
    biographies: HashMap<String, Biography>,
    /// The last library row that was read. New biographies get higher numbers.
    last_biography: i64,
    renamed: HashMap<String, Arc<str>>,
    list: Arc<Vec<Entity>>,
}
#[derive(Clone, Copy, PartialEq)]
struct Moment {
    revision: i64,
    told: u64,
    /// Of the artwork library, where biographies are.
    saved: u64,
}
#[derive(Default)]
pub struct Finder {
    pages: Mutex<Option<(Moment, Arc<crate::collection_profiles::PageTerms>)>>,
    works: Mutex<Works>,
    people: Mutex<People>,
    /// The latest finished list, for searches while a newer one is made.
    entities: Mutex<Option<Arc<Vec<Entity>>>>,
    told: AtomicU64,
    pub(super) files: Mutex<super::files::Files>,
    /// What was found beyond the collection lately.
    pub(super) online: super::online::Cache,
}
#[derive(Clone, PartialEq)]
struct Row {
    vndb: Option<String>,
    title: String,
    original: String,
    studio: String,
    aliases: String,
    tags: String,
    translation: Option<String>,
    /// A JSON array of VNDB's titles in other languages.
    translations: Option<String>,
    /// What the tags are called here, by the person's own word or the translation service's.
    named: Vec<String>,
}

const WORKS: &str = "SELECT w.id,w.vndb_id,w.title,w.original_title,w.developer,w.aliases,w.tags,coalesce(CASE WHEN json_valid(r.subject) THEN json_extract(r.subject,'$.name_cn') END,CASE WHEN json_valid(s.value) THEN json_extract(s.value,'$.name_cn') END),CASE WHEN json_valid(t.value) THEN json_extract(t.value,'$.titles') END FROM works w LEFT JOIN bangumi_links l ON l.work_id=w.id LEFT JOIN bangumi_remote r ON r.subject_id=l.subject_id LEFT JOIN settings s ON s.key='bangumi.title.'||w.id LEFT JOIN settings t ON t.key='vndb.titles.'||w.vndb_id WHERE w.merged_into IS NULL AND NOT coalesce(l.hidden,0) AND NOT EXISTS(SELECT 1 FROM vndb_sync_links b WHERE b.work_id=w.id AND b.hidden=1) ORDER BY w.rowid DESC";
const PAGES: &str = "SELECT DISTINCT w.vndb_id,coalesce(s.rowid,0),coalesce(length(s.value),0),coalesce(c.revision,0),coalesce(o.revision,0) FROM works w LEFT JOIN settings s ON s.key='exploration.v4.work.'||w.vndb_id||'.1' LEFT JOIN relation_corrections c ON c.vndb_id=w.vndb_id LEFT JOIN relation_overrides o ON o.vndb_id=w.vndb_id WHERE w.merged_into IS NULL AND w.vndb_id<>''";

impl Finder {
    pub(crate) fn page_terms(
        &self,
        a: &App,
        spoilers: bool,
    ) -> R<Arc<crate::collection_profiles::PageTerms>> {
        let mut pages = self.pages.lock_or_recover();
        let c = a.db.read();
        let now = self.now(&c)?;
        if let Some((at, labels)) = pages.as_ref() {
            if *at == now && labels.spoilers == spoilers {
                return Ok(labels.clone());
            }
        }
        let labels = Arc::new(crate::collection_profiles::PageTerms::read(a, &c, spoilers)?);
        *pages = Some((now, labels.clone()));
        Ok(labels)
    }

    /// Something the catalog revision does not cover has changed.
    pub(crate) fn tell(&self) {
        self.told.fetch_add(1, Ordering::SeqCst);
    }
    /// Whether a picture belongs to something a search beyond the collection has just found.
    pub(crate) fn shows(&self, url: &str) -> bool {
        self.online.shows(url)
    }
    #[cfg(test)]
    pub(super) fn online_forget(&self) {
        self.online.forget();
    }
    fn now(&self, c: &Connection) -> R<Moment> {
        let told = self.told.load(Ordering::SeqCst);
        let saved = crate::artwork_library::saved();
        let revision =
            c.query_row("SELECT revision FROM smart_catalog_state WHERE singleton=1", [], |r| r.get(0))?;
        Ok(Moment { revision, told, saved })
    }
    /// Everything as it is now. The first time, reading all people takes a while and is left to a thread.
    pub(super) fn snapshot(&self, a: &App) -> R<Snapshot> {
        let works = self.works(a)?;
        let mut by_vndb = HashMap::<_, Vec<_>>::new();
        for (at, work) in works.iter().enumerate() {
            if let Some(id) = &work.vndb {
                by_vndb.entry(id.clone()).or_default().push(at);
            }
        }
        let first = self.entities.lock_or_recover().is_none();
        let mut pending = first;
        if first {
            warm(a.clone());
        } else if let Ok(mut people) = self.people.try_lock() {
            self.refresh(a, &mut people)?;
        } else {
            pending = true;
        }
        let entities = self.entities.lock_or_recover().clone().unwrap_or_default();
        Ok(Snapshot { works, by_vndb, entities, pending })
    }
    fn works(&self, a: &App) -> R<Vec<Arc<Work>>> {
        let c = a.db.read();
        let mut state = self.works.lock_or_recover();
        let at = self.now(&c)?;
        if state.at == Some(at) {
            return Ok(state.list.clone());
        }
        let Works { keys, known, .. } = &mut *state;
        let mut next = HashMap::with_capacity(known.len());
        let mut list = Vec::with_capacity(known.len());
        let named = crate::translation::terms::saved_tags(&c)?;
        let mut statement = c.prepare_cached(WORKS)?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            let id: Arc<str> = row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?.into();
            let tags: String = row.get(6)?;
            let raw = Row {
                named: if named.is_empty() {
                    Vec::new()
                } else {
                    tags_in(&tags)
                        .iter()
                        .filter_map(|tag| named.get(&tag.to_lowercase()))
                        .flatten()
                        .cloned()
                        .collect()
                },
                vndb: row.get(1)?,
                title: row.get(2)?,
                original: row.get(3)?,
                studio: row.get(4)?,
                aliases: row.get(5)?,
                tags,
                translation: row.get(7)?,
                translations: row.get(8)?,
            };
            let work = match known.remove(&id) {
                Some((old, work)) if old == raw => work,
                _ => Arc::new(work(id.clone(), &raw, keys)),
            };
            list.push(work.clone());
            next.insert(id, (raw, work));
        }
        state.known = next;
        state.list = list;
        state.at = Some(at);
        Ok(state.list.clone())
    }
    /// Bring people, characters and companies up to date, reading only pages that changed.
    fn refresh(&self, a: &App, state: &mut People) -> R<()> {
        let c = a.db.read();
        let at = self.now(&c)?;
        if state.at == Some(at) {
            return Ok(());
        }
        let mut changed = read_pages(a, &c, &mut state.pages)?;
        let renamed = renamed(&c)?;
        changed |= renamed != state.renamed;
        state.renamed = renamed;
        drop(c);
        if state.at.is_none() {
            // Names as credited are complete enough to search; aliases follow.
            self.publish(state);
        }
        changed |= read_biographies(a, state)?;
        if changed {
            self.publish(state);
        }
        state.at = Some(at);
        Ok(())
    }
    fn publish(&self, state: &mut People) {
        state.list = Arc::new(entities(state));
        *self.entities.lock_or_recover() = Some(state.list.clone());
    }
}
/// Read everything once in the background, so that the first search finds people too.
pub(crate) fn warm(a: App) {
    std::thread::spawn(move || {
        // Someone else is at it already.
        let Ok(mut people) = a.finder.people.try_lock() else { return };
        let started = std::time::Instant::now();
        let result = a.finder.refresh(&a, &mut people);
        let (level, text) = match result {
            Ok(()) => {
                ("info", format!("{} names read in {} ms", people.list.len(), started.elapsed().as_millis()))
            }
            Err(error) => ("error", error.0),
        };
        crate::diagnostics::record(level, "search.names", &text, None);
    });
}

fn tags_in(tags: &str) -> Vec<String> {
    serde_json::from_str(tags).map(|v| crate::collection_query::tag_names(&v)).unwrap_or_default()
}
fn work(id: Arc<str>, raw: &Row, keys: &mut Keys) -> Work {
    let mut names = Vec::new();
    let mut seen = HashSet::new();
    let mut add = |origin: Origin, text: &str| {
        let text = text.trim();
        if !text.is_empty() && seen.insert(text.to_owned()) {
            names.push((origin, keys.name(text)));
        }
    };
    add(Origin::Title, &raw.title);
    add(Origin::Title, &raw.original);
    if let Some(translation) = &raw.translation {
        add(Origin::Translation, translation);
    }
    let translations =
        raw.translations.as_deref().and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok());
    for translation in translations.into_iter().flatten() {
        add(Origin::Translation, &translation);
    }
    for alias in serde_json::from_str::<Vec<String>>(&raw.aliases).unwrap_or_default() {
        add(Origin::Alias, &alias);
    }
    add(Origin::Studio, &raw.studio);
    for tag in tags_in(&raw.tags) {
        add(Origin::Tag, &tag);
        for name in crate::translation::terms::spoken(&tag) {
            add(Origin::Tag, name);
        }
    }
    for name in &raw.named {
        add(Origin::Tag, name);
    }
    Work { id, vndb: raw.vndb.as_deref().filter(|v| !v.is_empty()).map(Into::into), names }
}

fn read_pages(a: &App, c: &Connection, pages: &mut BTreeMap<Arc<str>, Page>) -> R<bool> {
    let mut statement = c.prepare_cached(PAGES)?;
    let wanted = statement
        .query_map([], |r| {
            Ok((
                Arc::<str>::from(r.get::<_, String>(0)?),
                Stamp { row: r.get(1)?, bytes: r.get(2)?, corrections: r.get(3)?, hidden: r.get(4)? },
            ))
        })?
        .collect::<rusqlite::Result<BTreeMap<_, _>>>()?;
    let before = pages.len();
    pages.retain(|id, _| wanted.contains_key(id));
    let mut changed = pages.len() != before;
    let library = match wanted.values().any(|stamp| stamp.row == 0)
        && a.state_dir.join(crate::artwork_library::FILE).exists()
    {
        true => Some(crate::artwork_library::Library::open(&a.state_dir)?),
        false => None,
    };
    for (id, mut stamp) in wanted {
        // A page that is only in the library is numbered there; below zero, so that the two never look alike.
        if let (0, Some(library)) = (stamp.row, &library) {
            let row = library
                .connection
                .query_row(
                    "SELECT -rowid FROM profiles WHERE key=?1",
                    [format!("exploration.v4.work.{id}.1")],
                    |r| r.get(0),
                )
                .optional()?;
            stamp.row = row.unwrap_or(0);
        }
        if pages.get(&id).is_some_and(|page| page.stamp == stamp) {
            continue;
        }
        let key = format!("exploration.v4.work.{id}.1");
        let raw = if stamp.row > 0 {
            c.prepare_cached("SELECT value FROM settings WHERE key=?1")?
                .query_row([&key], |r| r.get::<_, String>(0))
                .optional()?
                .and_then(|raw| serde_json::from_str(&raw).ok())
        } else {
            crate::artwork_library::profile(&a.state_dir, &key)?
        };
        let raw = raw.unwrap_or_else(|| serde_json::json!({"vn":{"id":&*id}}));
        let mut page = reduce(&relation_projection::work_page(c, &raw, &id, false)?);
        page.stamp = stamp;
        pages.insert(id, page);
        changed = true;
    }
    Ok(changed)
}
fn text(v: &Value) -> Option<Arc<str>> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(Into::into)
}
fn reduce(page: &Value) -> Page {
    fn rows(v: &Value) -> impl Iterator<Item = &Value> {
        v.as_array().into_iter().flatten()
    }
    fn credited(v: &Value, prefix: char) -> Option<Credited> {
        let id = text(&v["id"]).filter(|id| crate::exploration::valid_id(id, prefix))?;
        Some(Credited { id, name: text(&v["name"])?, original: text(&v["original"]), ..Default::default() })
    }
    let vn = &page["vn"];
    let mut out = Page::default();
    let mut characters = HashMap::new();
    for row in rows(&page["characters"]) {
        if let Some(mut character) = credited(row, 'c') {
            character.role = rows(&row["vns"]).find(|w| w["id"] == vn["id"]).and_then(|w| text(&w["role"]));
            character.image = row.get("image").filter(|v| v.is_object()).cloned();
            let shown = character.original.clone().unwrap_or(character.name.clone());
            characters.insert(character.id.clone(), shown);
            out.characters.push(character);
        }
    }
    for row in rows(&vn["va"]) {
        if let Some(person) = credited(&row["staff"], 's') {
            let voiced = row["character"]["id"].as_str().and_then(|id| characters.get(id)).cloned();
            out.people.push(Credited { voices: voiced, role: Some("voice".into()), ..person });
        }
    }
    for row in rows(&vn["staff"]) {
        if let Some(person) = credited(row, 's') {
            out.people.push(Credited { role: text(&row["role"]), ..person });
        }
    }
    out.companies.extend(rows(&vn["developers"]).filter_map(|row| credited(row, 'p')));
    out
}
fn renamed(c: &Connection) -> R<HashMap<String, Arc<str>>> {
    let mut statement =
        c.prepare_cached("SELECT entity_id,json_extract(fields_json,'$.name') FROM entity_overrides")?;
    let rows = statement
        .query_map([], |r| Ok((r.get(0)?, r.get::<_, Option<String>>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows.into_iter().filter_map(|(id, name)| Some((id, name?.into()))).collect())
}

/// The parts of a stored biography that carry names. Descriptions are most of the text and are skipped.
#[derive(Deserialize)]
struct Stored {
    #[serde(alias = "person", alias = "character", alias = "company")]
    entity: StoredEntity,
}
#[derive(Deserialize)]
struct StoredEntity {
    name: Option<String>,
    original: Option<String>,
    aliases: Option<Vec<StoredAlias>>,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum StoredAlias {
    Plain(String),
    Person { name: String, latin: Option<String> },
}
fn read_biographies(a: &App, state: &mut People) -> R<bool> {
    if !a.state_dir.join(crate::artwork_library::FILE).exists() {
        return Ok(false);
    }
    let library = crate::artwork_library::Library::open(&a.state_dir)?;
    let mut statement = library.connection.prepare(
        "SELECT rowid,key,value FROM profiles WHERE rowid>?1 AND key GLOB 'collection.v1.*' ORDER BY rowid",
    )?;
    let mut rows = statement.query([state.last_biography])?;
    let mut changed = false;
    while let Some(row) = rows.next()? {
        state.last_biography = row.get(0)?;
        let key: String = row.get(1)?;
        let raw = row.get_ref(2)?.as_str().map_err(rusqlite::Error::from)?;
        let (Some(id), Ok(stored)) = (key.rsplit('.').next(), serde_json::from_str::<Stored>(raw)) else {
            continue;
        };
        let clean = |s: Option<String>| s.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
        let Some(name) = clean(stored.entity.name) else { continue };
        let mut biography = Biography {
            name: name.into(),
            original: clean(stored.entity.original).map(Into::into),
            aliases: Vec::new(),
            latin: Vec::new(),
        };
        for alias in stored.entity.aliases.into_iter().flatten() {
            let (name, latin) = match alias {
                StoredAlias::Plain(name) => (name, None),
                StoredAlias::Person { name, latin } => (name, latin),
            };
            let Some(name) = clean(Some(name)).map(Arc::<str>::from) else { continue };
            if let Some(latin) = clean(latin) {
                biography.latin.push((latin.into(), name.clone()));
            }
            biography.aliases.push(name);
        }
        state.biographies.insert(id.to_owned(), biography);
        changed = true;
    }
    Ok(changed)
}

struct Draft<'a> {
    first: &'a Credited,
    image: Option<&'a Value>,
    credited: BTreeSet<(&'a Arc<str>, Option<&'a Arc<str>>)>,
    credits: Vec<Credit>,
}
fn entities(state: &mut People) -> Vec<Entity> {
    let People { keys, pages, biographies, renamed, .. } = state;
    let mut drafts = BTreeMap::<(Kind, &str), Draft>::new();
    for (vndb, page) in pages.iter() {
        for (kind, rows) in [
            (Kind::Person, &page.people),
            (Kind::Character, &page.characters),
            (Kind::Company, &page.companies),
        ] {
            for row in rows {
                let draft = drafts.entry((kind, &row.id)).or_insert_with(|| Draft {
                    first: row,
                    image: None,
                    credited: Default::default(),
                    credits: Vec::new(),
                });
                draft.image = draft.image.or(row.image.as_ref());
                draft.credited.insert((&row.name, row.original.as_ref()));
                if draft.credits.last().is_none_or(|credit| credit.vndb != *vndb) {
                    let credited = Some(row.original.clone().unwrap_or(row.name.clone()));
                    draft.credits.push(Credit { vndb: vndb.clone(), credited, ..Default::default() });
                }
                let credit = draft.credits.last_mut().unwrap();
                credit.voices.extend(row.voices.clone().filter(|name| !credit.voices.contains(name)));
                credit.roles.extend(row.role.clone());
            }
        }
    }
    let mut out = Vec::with_capacity(drafts.len());
    for ((kind, id), draft) in drafts {
        let biography = biographies.get(id);
        let (mut name, original) = match biography {
            Some(b) => (b.name.clone(), b.original.clone()),
            None => (draft.first.name.clone(), draft.first.original.clone()),
        };
        let mut names = Vec::<Name>::new();
        let mut seen = HashSet::<&str>::new();
        let mut add = |spelling, shown| {
            if seen.insert(spelling) {
                names.push(keys.shown(spelling, shown));
            }
        };
        if let Some(own) = renamed.get(id) {
            add(own, own);
        }
        if let Some(b) = biography {
            add(&b.name, &b.name);
            for alias in b.original.iter().chain(&b.aliases) {
                add(alias, alias);
            }
            for (latin, alias) in &b.latin {
                add(latin, alias);
            }
        }
        for (name, original) in &draft.credited {
            if let Some(original) = original {
                add(original, original);
            }
            add(name, original.unwrap_or(name));
        }
        if let Some(own) = renamed.get(id) {
            name = own.clone();
        }
        out.push(Entity {
            kind,
            id: id.into(),
            name,
            original,
            image: draft.image.cloned(),
            names,
            credits: draft.credits,
        });
    }
    out
}
