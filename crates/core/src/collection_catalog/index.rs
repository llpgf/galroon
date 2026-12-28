//! The collection as every query needs it: one compact entry per visible work with folded search text and
//! comparable identities, plus the counts and options that describe the whole collection.
//!
//! An index never changes once built. A small edit produces the next index from the previous one, sharing
//! the entries, folded text and title orders that did not change.
use super::{collator, load, Roots};
use crate::{
    collection_query::{self as filter, CloseTo, Query},
    ApiError, LockExt,
};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{
    cmp::Ordering,
    collections::{BTreeMap, HashMap, HashSet},
    sync::{
        atomic::{AtomicU64, Ordering as Atomic},
        Arc, Mutex, OnceLock, RwLock, RwLockReadGuard,
    },
};

type R<T> = Result<T, ApiError>;

pub(super) const HAS_RESOURCES: u8 = 1;
pub(super) const AVAILABLE: u8 = 1 << 1;
pub(super) const MISSING: u8 = 1 << 2;
pub(super) const UNVERIFIED: u8 = 1 << 3;
pub(super) const OFFLINE: u8 = 1 << 4;
pub(super) const UNKNOWN: u8 = 1 << 5;
pub(super) const NO_RESOURCES: u8 = 1 << 6;
/// Availability names of the API, in the order of the bits above.
pub(super) const STATES: [&str; 7] =
    ["has_resources", "available", "missing", "unverified", "offline", "unknown", "no_resources"];
/// Title orders kept per index. The locale comes from the client, so the number has to be bounded.
const TITLE_ORDERS: usize = 4;

/// What the index keeps of one work. Numbers refer to [`Terms`].
pub(super) struct Work {
    pub id: Arc<str>,
    pub title: Box<str>,
    pub original: Box<str>,
    /// The row number, which orders works by when they joined the collection.
    pub added: i64,
    pub year: Option<u32>,
    pub released: Box<str>,
    pub status_since: Option<i64>,
    pub added_at: Option<i64>,
    pub rating: Option<i64>,
    pub status: u32,
    pub favorite: bool,
    pub bonus_only: bool,
    pub states: u8,
    /// The kinds of its indexed files, in the order of [`filter::KINDS`].
    pub kinds: u8,
    pub studio: Option<u32>,
    /// Display names as stored.
    pub tags: Vec<u32>,
    pub languages: Vec<u32>,
    pub keys: Keys,
    /// Keys of tags and custom tags together, sorted and distinct.
    pub tag_keys: Vec<u32>,
    /// Everything searchable, folded, without spaces.
    pub search: Box<str>,
    /// The distinct words of the same text, sorted.
    pub words: Vec<u32>,
}
/// The identities of `studio`, `year` and `languages`.
#[derive(Default)]
pub(super) struct Keys {
    pub studio: Option<u32>,
    pub year: Option<u32>,
    pub languages: Vec<u32>,
}
impl Work {
    /// Put the lists into their canonical form once every query has contributed.
    pub(super) fn finish(&mut self, terms: &Terms) {
        self.languages.sort_by(|a, b| terms.labels.name(*a).cmp(terms.labels.name(*b)));
        self.languages.dedup();
        self.tag_keys.sort_unstable();
        self.tag_keys.dedup();
        self.keys = Keys {
            studio: self.studio.map(|label| terms.key_of(label)),
            year: self.year.map(|label| terms.key_of(label)),
            languages: self.languages.iter().map(|label| terms.key_of(*label)).collect(),
        };
        for list in [&mut self.tags, &mut self.languages, &mut self.tag_keys, &mut self.words] {
            list.shrink_to_fit();
        }
    }
    /// The title shown first in this mode, or the other one when it is empty.
    fn title(&self, original: bool) -> &str {
        let (first, other) =
            if original { (&self.original, &self.title) } else { (&self.title, &self.original) };
        if first.is_empty() {
            other
        } else {
            first
        }
    }
    /// The order in which the collection is walked, which decides whose spelling labels an option.
    fn place(&self) -> (&str, i64) {
        (&self.title, self.added)
    }
}
#[derive(Default)]
struct Names {
    ids: HashMap<Arc<str>, u32>,
    names: Vec<Arc<str>>,
}
impl Names {
    fn get(&self, name: &str) -> Option<u32> {
        self.ids.get(name).copied()
    }
    /// The number of `name`, and whether it is new.
    fn intern(&mut self, name: &str) -> (u32, bool) {
        if let Some(id) = self.get(name) {
            return (id, false);
        }
        let (id, name) = (self.names.len() as u32, Arc::<str>::from(name));
        self.names.push(name.clone());
        self.ids.insert(name, id);
        (id, true)
    }
    fn name(&self, id: u32) -> &str {
        &self.names[id as usize]
    }
}
/// Numbers for the strings that works share. Only ever grows, so numbers stay valid for older indexes that
/// share it; a full rebuild starts a new one.
#[derive(Default)]
pub(super) struct Terms {
    /// Identities filters compare: `value:…` for normalized names, `custom:…` for custom tags, and statuses.
    keys: Names,
    /// Names as stored, for display.
    labels: Names,
    label_keys: Vec<u32>,
    /// Folded search text of each label, so a tag used by thousands of works is folded once.
    label_search: Vec<Box<str>>,
    words: Names,
}
impl Terms {
    pub(super) fn key(&mut self, key: &str) -> u32 {
        self.keys.intern(key).0
    }
    pub(super) fn label(&mut self, name: &str) -> u32 {
        let (id, new) = self.labels.intern(name);
        if new {
            let key = self.key(&format!("value:{}", filter::normalized(name)));
            self.label_keys.push(key);
            self.label_search.push(filter::fold(name).into());
        }
        id
    }
    pub(super) fn key_of(&self, label: u32) -> u32 {
        self.label_keys[label as usize]
    }
    /// The identity that a key stands for.
    pub(super) fn name(&self, key: u32) -> &str {
        self.keys.name(key)
    }
    pub(super) fn find(&self, key: &str) -> Option<u32> {
        self.keys.get(key)
    }
    /// Join folded pieces and labels into the text and words that search looks at.
    pub(super) fn search_text<'a>(
        &mut self,
        pieces: &[String],
        labels: impl Iterator<Item = &'a u32>,
    ) -> (Box<str>, Vec<u32>) {
        let (mut text, mut words) = (String::new(), Vec::new());
        let labels = labels.map(|label| &*self.label_search[*label as usize]);
        for word in pieces.iter().map(String::as_str).chain(labels).flat_map(|p| p.split(' ')) {
            if !word.is_empty() {
                text.push_str(word);
                words.push(self.words.intern(word).0);
            }
        }
        words.sort_unstable();
        words.dedup();
        (text.into(), words)
    }
    fn len(&self) -> usize {
        self.keys.names.len() + self.labels.names.len() + self.words.names.len()
    }
}

struct TitleOrder {
    locale: String,
    original: bool,
    /// Positions in `Index::works`.
    order: Arc<Vec<u32>>,
}
pub(super) struct Index {
    /// Distinguishes this content from that of every other index of this process.
    pub content: u64,
    terms: Arc<RwLock<Terms>>,
    /// The size of `terms` after the last full build.
    first_terms: usize,
    /// By title bytes, then by when they were added.
    works: Vec<Arc<Work>>,
    title_orders: Mutex<Vec<TitleOrder>>,
    facets: OnceLock<Facets>,
    options: Mutex<Vec<(String, Value)>>,
}
impl Index {
    fn new(terms: Arc<RwLock<Terms>>, first_terms: usize, works: Vec<Arc<Work>>) -> Self {
        static CONTENT: AtomicU64 = AtomicU64::new(0);
        Self {
            content: CONTENT.fetch_add(1, Atomic::Relaxed),
            terms,
            first_terms,
            works,
            title_orders: Default::default(),
            facets: Default::default(),
            options: Default::default(),
        }
    }
    pub(super) fn build(c: &Connection, roots: &Roots, cancelled: &dyn Fn() -> bool) -> R<Self> {
        let mut terms = Terms::default();
        let works = load::works(c, roots, &mut terms, None, cancelled)?;
        let mut works = works.into_iter().map(Arc::new).collect::<Vec<_>>();
        works.sort_by(|a, b| a.place().cmp(&b.place()));
        let size = terms.len();
        Ok(Self::new(Arc::new(RwLock::new(terms)), size, works))
    }
    /// The index after `changed` works were edited, added, hidden, merged or removed.
    /// None when so much was replaced over time that starting over is better.
    pub(super) fn refresh(
        &self,
        c: &Connection,
        roots: &Roots,
        changed: &[String],
        cancelled: &dyn Fn() -> bool,
    ) -> R<Option<Self>> {
        let mut ids = HashSet::new();
        for id in changed {
            ids.insert(id.clone());
            ids.insert(final_work(c, id)?);
        }
        let mut fresh = Vec::new();
        {
            let mut terms = self.terms.write().unwrap_or_else(std::sync::PoisonError::into_inner);
            // Names of deleted or renamed things stay behind until the next full build.
            if terms.len() > self.first_terms * 2 + 10_000 {
                return Ok(None);
            }
            for id in &ids {
                fresh.extend(
                    load::works(c, roots, &mut terms, Some(id), cancelled)?.into_iter().map(Arc::new),
                );
            }
        }
        fresh.sort_by(|a, b| a.place().cmp(&b.place()));
        let (works, moved, added) = merge(&self.works, &ids, fresh);
        let next = Self::new(self.terms.clone(), self.first_terms, works);
        let mut orders = Vec::new();
        for old in self.title_orders.lock_or_recover().iter() {
            let compare = title_comparison(&next.works, &old.locale, old.original)?;
            let mut order = old.order.iter().filter_map(|at| moved[*at as usize]).collect::<Vec<_>>();
            for position in &added {
                let at = order.partition_point(|other| compare(*other, *position).is_lt());
                order.insert(at, *position);
            }
            orders.push(TitleOrder { locale: old.locale.clone(), order: Arc::new(order), ..*old });
        }
        *next.title_orders.lock_or_recover() = orders;
        Ok(Some(next))
    }
    pub(super) fn len(&self) -> usize {
        self.works.len()
    }
    pub(super) fn terms(&self) -> RwLockReadGuard<'_, Terms> {
        self.terms.read().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
    /// The works matching a query, by title.
    pub(super) fn matching(&self, q: &Query) -> Vec<&Work> {
        let wanted = Wanted::new(&self.terms(), q);
        self.works.iter().map(|work| &**work).filter(|work| wanted.matches(work)).collect()
    }
    /// What the filter menu calls each value of a facet.
    pub(super) fn labels(&self, facet: &str) -> HashMap<&str, &str> {
        let values = self.facets().options.get(facet).into_iter().flatten();
        values.map(|(value, label)| (value.as_str(), label.as_str())).collect()
    }
    /// The identities matching a query, in the order it asks for.
    pub(super) fn select(&self, q: &Query) -> R<Vec<Arc<str>>> {
        let wanted = Wanted::new(&self.terms(), q);
        let work = |at: &u32| &self.works[*at as usize];
        let found = match q.sort.as_str() {
            // Neither order has ties to break by title: no two works share a row number.
            "added" | "status_changed" => {
                let all = 0..self.works.len() as u32;
                let mut found = all.filter(|at| wanted.matches(work(at))).collect::<Vec<_>>();
                if q.sort == "added" {
                    found.sort_unstable_by_key(|at| std::cmp::Reverse(work(at).added));
                } else {
                    // Most recent first status first; works with no recorded date follow in the order they
                    // joined the collection. None sorts below any date, so reversing puts it last.
                    found.sort_unstable_by_key(|at| {
                        std::cmp::Reverse((work(at).status_since, work(at).added))
                    });
                }
                found
            }
            sort => {
                let order = self.title_order(&q.locale, q.title_mode == "original")?;
                let mut found =
                    order.iter().copied().filter(|at| wanted.matches(work(at))).collect::<Vec<_>>();
                // These sorts are stable, so equal works keep their title order.
                match sort {
                    // Works without a date go last. Partial dates sort as strings ("2004" after "2004-04-28").
                    "newest" | "released" => found.sort_by(|a, b| {
                        let (a, b) = (&work(a).released, &work(b).released);
                        a.is_empty().cmp(&b.is_empty()).then_with(|| b.cmp(a))
                    }),
                    "oldest" => found.sort_by(|a, b| {
                        let (a, b) = (&work(a).released, &work(b).released);
                        a.is_empty().cmp(&b.is_empty()).then_with(|| a.cmp(b))
                    }),
                    // Highest personal rating first; unrated works follow.
                    "rating" => found.sort_by_key(|at| {
                        let rating = work(at).rating;
                        (rating.is_none_or(|r| r <= 0), std::cmp::Reverse(rating))
                    }),
                    _ => {}
                }
                found
            }
        };
        Ok(found.iter().map(|at| work(at).id.clone()).collect())
    }
    /// Positions of all works by title in one locale, then by identity. Comparing titles by locale is the
    /// slowest part of a query, so the order is kept and only adjusted when works change.
    fn title_order(&self, locale: &str, original: bool) -> R<Arc<Vec<u32>>> {
        let mut orders = self.title_orders.lock_or_recover();
        if let Some(known) = orders.iter().find(|o| o.locale == locale && o.original == original) {
            return Ok(known.order.clone());
        }
        let mut order = (0..self.works.len() as u32).collect::<Vec<_>>();
        let compare = title_comparison(&self.works, locale, original)?;
        order.sort_by(|a, b| compare(*a, *b));
        let order = Arc::new(order);
        if orders.len() == TITLE_ORDERS {
            orders.remove(0);
        }
        orders.push(TitleOrder { locale: locale.to_owned(), original, order: order.clone() });
        Ok(order)
    }
    /// How many of these works stand under each heading, in the order they are shown. None for a sort without any.
    pub(super) fn headings(&self, q: &Query, ids: &[Arc<str>]) -> Option<Vec<(String, usize)>> {
        filter::heading(&q.sort, None, "", 0)?;
        let works = self.works.iter().map(|work| (&*work.id, work)).collect::<HashMap<_, _>>();
        let mut headings = Vec::<(String, usize)>::new();
        for work in ids.iter().filter_map(|id| works.get(&**id)) {
            let heading =
                filter::heading(&q.sort, work.added_at, &work.released, q.utc_offset).unwrap_or_default();
            match headings.last_mut() {
                Some((last, count)) if *last == heading => *count += 1,
                _ => headings.push((heading, 1)),
            }
        }
        Some(headings)
    }
    /// How many works joined the collection in each month, there.
    pub(super) fn months(&self, utc_offset: i32) -> BTreeMap<String, usize> {
        let mut months = BTreeMap::new();
        for work in &self.works {
            let month = work.added_at.map(|at| filter::month(at, utc_offset));
            *months.entry(month.unwrap_or_else(|| "unknown".into())).or_default() += 1;
        }
        months
    }
    pub(super) fn facets(&self) -> &Facets {
        self.facets.get_or_init(|| Facets::count(&self.terms(), &self.works))
    }
    /// Filter options with their labels in the order of the locale.
    pub(super) fn options(&self, locale: &str) -> R<Value> {
        let labels = collator(locale, false, false)?;
        let mut known = self.options.lock_or_recover();
        if let Some((_, options)) = known.iter().find(|(l, _)| l == locale) {
            return Ok(options.clone());
        }
        let mut options = serde_json::Map::new();
        for (name, values) in &self.facets().options {
            let mut values = values.iter().collect::<Vec<_>>();
            values.sort_by(|a, b| {
                if *name == "year" {
                    b.0.cmp(&a.0)
                } else {
                    labels.compare(&a.1, &b.1).then(a.0.cmp(&b.0))
                }
            });
            let values = values.iter().map(|(value, label)| json!({"value":value,"label":label}));
            options.insert((*name).into(), values.collect());
        }
        let options = Value::Object(options);
        if known.len() == TITLE_ORDERS {
            known.remove(0);
        }
        known.push((locale.to_owned(), options.clone()));
        Ok(options)
    }
}
/// Follow merges to the work that is still shown.
fn final_work(c: &Connection, id: &str) -> R<String> {
    let mut statement = c.prepare_cached("WITH RECURSIVE chain(id) AS (VALUES(?1) UNION SELECT w.merged_into FROM chain JOIN works w ON w.id=chain.id WHERE w.merged_into IS NOT NULL) SELECT w.id FROM chain JOIN works w ON w.id=chain.id WHERE w.merged_into IS NULL")?;
    let mut rows = statement.query([id])?;
    // A deleted work, or a cycle of merges, leads nowhere; the work itself is then all there is to refresh.
    Ok(rows.next()?.map(|row| row.get(0)).transpose()?.unwrap_or_else(|| id.to_owned()))
}
/// Replace the works in `ids` by `fresh`, both in place order. Also returns where each old position went
/// and the positions of the fresh works.
type Merged = (Vec<Arc<Work>>, Vec<Option<u32>>, Vec<u32>);
fn merge(old: &[Arc<Work>], ids: &HashSet<String>, fresh: Vec<Arc<Work>>) -> Merged {
    let mut works = Vec::with_capacity(old.len() + fresh.len());
    let (mut moved, mut added) = (Vec::with_capacity(old.len()), Vec::with_capacity(fresh.len()));
    let mut fresh = fresh.into_iter().peekable();
    let mut add = |works: &mut Vec<Arc<Work>>, work| {
        added.push(works.len() as u32);
        works.push(work);
    };
    for work in old {
        if ids.contains(&*work.id) {
            moved.push(None);
            continue;
        }
        while let Some(new) = fresh.next_if(|new| new.place() < work.place()) {
            add(&mut works, new);
        }
        moved.push(Some(works.len() as u32));
        works.push(work.clone());
    }
    fresh.for_each(|new| add(&mut works, new));
    (works, moved, added)
}
fn title_comparison<'a>(
    works: &'a [Arc<Work>],
    locale: &str,
    original: bool,
) -> R<impl Fn(u32, u32) -> Ordering + 'a> {
    let order = collator(locale, true, true)?;
    Ok(move |a: u32, b: u32| {
        let (a, b) = (&works[a as usize], &works[b as usize]);
        order.compare(a.title(original), b.title(original)).then_with(|| a.id.cmp(&b.id))
    })
}

/// Counts for the statistics page and the filter menus. They cover the whole collection, not one query.
pub(super) struct Facets {
    pub tags: BTreeMap<String, usize>,
    pub studios: BTreeMap<String, usize>,
    pub years: BTreeMap<String, usize>,
    pub languages: BTreeMap<String, usize>,
    pub availability: BTreeMap<String, usize>,
    pub kinds: BTreeMap<String, usize>,
    pub ratings: BTreeMap<String, usize>,
    pub statuses: BTreeMap<String, usize>,
    pub favorites: usize,
    /// Filter value and label, by facet name. The first work that uses a value decides its label.
    options: BTreeMap<&'static str, Vec<(String, String)>>,
}
impl Facets {
    fn count(terms: &Terms, works: &[Arc<Work>]) -> Self {
        let mut tags = Counter::new(terms);
        let mut statuses = Counter::new(terms);
        let [mut studio_values, mut year_values, mut language_values, mut tag_values] =
            [(); 4].map(|_| Values::new(terms));
        let mut availability = [0; STATES.len()];
        let mut kinds = [0; filter::KINDS.len()];
        let mut ratings = BTreeMap::new();
        for work in works {
            statuses.add(work.status);
            work.tag_keys.iter().for_each(|key| tags.add(*key));
            work.studio.iter().for_each(|label| studio_values.add(*label));
            work.year.iter().for_each(|label| year_values.add(*label));
            work.languages.iter().for_each(|label| language_values.add(*label));
            work.tags.iter().for_each(|label| tag_values.add(*label));
            for (bit, count) in availability.iter_mut().enumerate() {
                *count += usize::from(work.states & (1 << bit) != 0);
            }
            for (bit, count) in kinds.iter_mut().enumerate() {
                *count += usize::from(work.kinds & (1 << bit) != 0);
            }
            if let Some(rating) = work.rating.filter(|r| *r > 0) {
                *ratings.entry(((rating + 5) / 10).clamp(1, 10).to_string()).or_default() += 1;
            }
        }
        let mut statuses = statuses.finish();
        statuses.insert("all".into(), works.len());
        Self {
            tags: tags.finish(),
            studios: studio_values.counts.finish(),
            years: year_values.counts.finish(),
            languages: language_values.counts.finish(),
            availability: STATES
                .iter()
                .zip(availability)
                .filter(|(_, count)| *count > 0)
                .map(|(state, count)| ((*state).to_owned(), count))
                .collect(),
            kinds: filter::KINDS
                .iter()
                .zip(kinds)
                .filter(|(_, count)| *count > 0)
                .map(|(kind, count)| ((*kind).to_owned(), count))
                .collect(),
            ratings,
            statuses,
            favorites: works.iter().filter(|w| w.favorite).count(),
            options: [
                ("studio", studio_values),
                ("year", year_values),
                ("language", language_values),
                ("tag", tag_values),
            ]
            .map(|(name, values)| (name, values.options()))
            .into(),
        }
    }
}
/// Occurrences per key.
struct Counter<'a> {
    terms: &'a Terms,
    counts: Vec<usize>,
}
impl<'a> Counter<'a> {
    fn new(terms: &'a Terms) -> Self {
        Self { terms, counts: vec![0; terms.keys.names.len()] }
    }
    fn add(&mut self, key: u32) {
        self.counts[key as usize] += 1;
    }
    fn finish(&self) -> BTreeMap<String, usize> {
        let counts = self.counts.iter().enumerate().filter(|(_, count)| **count > 0);
        counts.map(|(key, count)| (self.terms.keys.name(key as u32).to_owned(), *count)).collect()
    }
}
/// Occurrences per key of labelled values, with the first label of each.
struct Values<'a> {
    counts: Counter<'a>,
    first: Vec<(u32, u32)>,
}
impl<'a> Values<'a> {
    fn new(terms: &'a Terms) -> Self {
        Self { counts: Counter::new(terms), first: Vec::new() }
    }
    fn add(&mut self, label: u32) {
        let key = self.counts.terms.key_of(label);
        if self.counts.counts[key as usize] == 0 {
            self.first.push((key, label));
        }
        self.counts.add(key);
    }
    fn options(self) -> Vec<(String, String)> {
        let terms = self.counts.terms;
        let name = |(key, label): &(u32, u32)| {
            (terms.keys.name(*key).to_owned(), terms.labels.name(*label).to_owned())
        };
        self.first.iter().map(name).collect()
    }
}

/// A query translated to numbers, so that testing a work compares integers and one piece of text.
/// Decides exactly like `collection_query::matches`.
struct Wanted {
    hide_bonus_only: bool,
    favorites: bool,
    status: Option<Facet>,
    excluded: Vec<Facet>,
    included: Vec<Facet>,
    all_tags: bool,
    studio: Facet,
    year: Facet,
    language: Facet,
    tag: Facet,
    /// The availability bit a work must have, or None for any.
    state: Option<u8>,
    /// Every one of these kinds of files, and none of those.
    kinds: u8,
    without_kinds: u8,
    /// The month it was added, there.
    added: String,
    utc_offset: i32,
    search: Search,
    also: std::collections::BTreeSet<String>,
}
/// What one filter accepts among the values a work has.
#[derive(Clone, Copy)]
enum Facet {
    Any,
    /// Works without a value.
    Unset,
    Key(u32),
    /// Nothing in the collection has the value.
    Absent,
}
impl Facet {
    fn key(terms: &Terms, key: &str) -> Self {
        terms.keys.get(key).map_or(Self::Absent, Self::Key)
    }
    fn new(terms: &Terms, filter: &str) -> Self {
        match filter {
            "" => Self::Any,
            "unknown" => Self::Unset,
            _ if filter.starts_with("value:") => Self::key(terms, filter),
            _ => Self::Absent,
        }
    }
    /// A tag filter may also name a custom tag, which has no "unknown".
    fn tag(terms: &Terms, filter: &str) -> Self {
        if filter.starts_with("custom:") {
            Self::key(terms, filter)
        } else {
            Self::new(terms, filter)
        }
    }
    fn accepts(self, mut keys: impl Iterator<Item = u32>) -> bool {
        match self {
            Self::Any => true,
            Self::Unset => keys.next().is_none(),
            Self::Key(wanted) => keys.any(|key| key == wanted),
            Self::Absent => false,
        }
    }
    fn accepts_tags(self, work: &Work) -> bool {
        match self {
            // Custom tags do not make up for missing tags.
            Self::Unset => work.tags.is_empty(),
            _ => self.accepts(work.tag_keys.iter().copied()),
        }
    }
}
impl Wanted {
    fn new(terms: &Terms, q: &Query) -> Self {
        let f = &q.filters;
        // An exclusion only counts for a tag that is selected as well.
        let (excluded, included) = f.tags.iter().partition::<Vec<_>, _>(|tag| f.excluded_tags.contains(tag));
        let tags = |list: Vec<&String>| list.into_iter().map(|tag| Facet::tag(terms, tag)).collect();
        Self {
            hide_bonus_only: f.hide_bonus_only,
            favorites: f.favorites || q.status == "favorite",
            status: (q.status != "all" && q.status != "favorite").then(|| Facet::key(terms, &q.status)),
            excluded: tags(excluded),
            included: tags(included),
            all_tags: f.all_tags,
            studio: Facet::new(terms, &f.studio),
            year: Facet::new(terms, &f.year),
            language: Facet::new(terms, &f.language),
            tag: Facet::new(terms, &f.tag),
            state: (!f.availability.is_empty())
                .then(|| STATES.iter().position(|s| *s == f.availability).map_or(0, |bit| 1 << bit)),
            kinds: kinds(&f.kinds),
            without_kinds: kinds(&f.without_kinds),
            added: f.added.clone(),
            utc_offset: q.utc_offset,
            search: Search::new(terms, &filter::fold(&q.query)),
            also: q.also.clone(),
        }
    }
    fn enough_tags(&self, work: &Work) -> bool {
        let mut included = self.included.iter();
        if self.all_tags {
            included.all(|tag| tag.accepts_tags(work))
        } else {
            self.included.is_empty() || included.any(|tag| tag.accepts_tags(work))
        }
    }
    fn added_then(&self, work: &Work) -> bool {
        match work.added_at {
            Some(at) => filter::month(at, self.utc_offset) == self.added,
            None => self.added == "unknown",
        }
    }
    fn matches(&self, work: &Work) -> bool {
        if self.hide_bonus_only && work.bonus_only
            || self.favorites && !work.favorite
            || self.status.is_some_and(|status| !status.accepts(std::iter::once(work.status)))
            || self.state.is_some_and(|state| work.states & state == 0)
            || work.kinds & self.kinds != self.kinds
            || work.kinds & self.without_kinds != 0
            || !self.added.is_empty() && !self.added_then(work)
            || self.excluded.iter().any(|tag| tag.accepts_tags(work))
            || !self.enough_tags(work)
        {
            return false;
        }
        self.studio.accepts(work.keys.studio.into_iter())
            && self.year.accepts(work.keys.year.into_iter())
            && self.language.accepts(work.keys.languages.iter().copied())
            && self.tag.accepts_tags(work)
            && (self.search.matches(work) || self.also.contains(&*work.id))
    }
}
fn kinds(wanted: &[String]) -> u8 {
    let bit = |kind: &String| filter::KINDS.iter().position(|k| k == kind).map_or(0, |bit| 1 << bit);
    wanted.iter().map(bit).fold(0, |all, bit| all | bit)
}
/// Search as `collection_query::fuzzy_folded` defines it. A word can only be found inside, or close to, a
/// word of the text, and works share most of their words, so each distinct word is compared once.
struct Search {
    /// The whole query without spaces. Empty matches everything.
    text: String,
    /// For each word of the query, which words of [`Terms`] satisfy it. Empty when words cannot add matches.
    words: Vec<Vec<bool>>,
}
impl Search {
    fn new(terms: &Terms, folded: &str) -> Self {
        let words = folded.split(' ').collect::<Vec<_>>();
        let mut close = words.iter().map(|word| CloseTo::new(word)).collect::<Vec<_>>();
        // A single word that is contained somewhere is already found by `text`.
        let needed = words.len() > 1 || close.iter().any(Option::is_some);
        let words = words.iter().zip(&mut close).filter(|_| needed).map(|(word, close)| {
            let accepts = |name: &Arc<str>| {
                name.contains(word) || close.as_mut().is_some_and(|close| close.matches(name))
            };
            terms.words.names.iter().map(accepts).collect()
        });
        Self { words: words.collect(), text: folded.replace(' ', "") }
    }
    fn matches(&self, work: &Work) -> bool {
        self.text.is_empty()
            || work.search.contains(&self.text)
            || !self.words.is_empty()
                && self.words.iter().all(|accepted| {
                    // Words added after this query started belong to newer indexes.
                    work.words.iter().any(|word| accepted.get(*word as usize).copied().unwrap_or(false))
                })
    }
}
