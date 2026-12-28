//! Reads what the collection index keeps about each work, for all works or for one.
//! Descriptions, notes and full resource or release payloads stay in the database.
use super::{
    index::{Terms, Work, AVAILABLE, HAS_RESOURCES, MISSING, NO_RESOURCES, OFFLINE, UNKNOWN, UNVERIFIED},
    parse_released, Roots,
};
use crate::{collection_query as filter, ApiError};
use rusqlite::{Connection, Row};
use serde::de::{Deserialize, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};
use std::{
    borrow::Cow,
    collections::{HashMap, HashSet},
};

type R<T> = Result<T, ApiError>;

const WORKS: &str = "SELECT id,title,original_title,developer,released,tags,status,favorite,aliases,rowid,personal_rating,status_since,added_at FROM works w WHERE merged_into IS NULL AND NOT EXISTS(SELECT 1 FROM bangumi_links b WHERE b.work_id=w.id AND b.hidden=1) AND NOT EXISTS(SELECT 1 FROM vndb_sync_links b WHERE b.work_id=w.id AND b.hidden=1)";
const LANGUAGES: &str =
    "SELECT w.work_id,e.languages FROM work_releases w JOIN releases e ON e.id=w.release_id WHERE 1";
/// One row per use of a resource. Resources without indexed files are not exposed to the collection.
const RESOURCES: &str = "SELECT w.work_id,r.id,r.root_id,w.role IN ('extra','soundtrack','drama','save'),w.role,EXISTS(SELECT 1 FROM resource_files rf WHERE rf.resource_id=r.id) FROM resource_bindings w JOIN resources r ON r.id=w.resource_id JOIN roots rt ON rt.id=r.root_id WHERE 1";
/// Only files that are not simply present, which are few. CROSS JOIN keeps SQLite from visiting every file
/// of every resource first.
const PROBLEM_FILES: &str = "SELECT rf.resource_id,f.availability FROM files f CROSS JOIN resource_files rf ON rf.file_id=f.id WHERE f.availability<>'present'";
const PROBLEM_FILES_OF_ONE: &str = "SELECT rf.resource_id,f.availability FROM resource_bindings w JOIN resource_files rf ON rf.resource_id=w.resource_id JOIN files f ON f.id=rf.file_id WHERE f.availability<>'present' AND w.work_id=?1";
/// Tags of a merged work belong to the work it was merged into.
const CUSTOM_TAGS: &str = "WITH RECURSIVE members(tag,id) AS (SELECT tw.tag_id,tw.work_id FROM custom_tag_works tw JOIN custom_tags t ON t.id=tw.tag_id WHERE t.deleted=0 UNION SELECT m.tag,w.merged_into FROM members m JOIN works w ON w.id=m.id WHERE w.merged_into IS NOT NULL) SELECT w.id,m.tag FROM members m JOIN works w ON w.id=m.id WHERE w.merged_into IS NULL";
const CUSTOM_TAGS_OF_ONE: &str = "WITH RECURSIVE members(id) AS (VALUES(?1) UNION SELECT w.id FROM members m JOIN works w ON w.merged_into=m.id) SELECT ?1,t.id FROM members m JOIN custom_tag_works tw ON tw.work_id=m.id JOIN custom_tags t ON t.id=tw.tag_id WHERE t.deleted=0";

/// Read all works, or only `id` when one is given.
pub(super) fn works(
    c: &Connection,
    roots: &Roots,
    terms: &mut Terms,
    id: Option<&str>,
    cancelled: &dyn Fn() -> bool,
) -> R<Vec<Work>> {
    let query = Scope { c, id, cancelled };
    let mut works = Vec::new();
    query.each(&query.sql(WORKS, "w.id"), |row| {
        works.push(work(row, terms)?);
        Ok(())
    })?;
    let positions = works.iter().enumerate().map(|(i, w)| (w.id.clone(), i)).collect::<HashMap<_, _>>();
    let position = |row: &Row<'_>| -> rusqlite::Result<Option<usize>> {
        Ok(positions.get(row.get_ref(0)?.as_str()?).copied())
    };
    let mut parsed = HashMap::<String, Vec<u32>>::new();
    query.each(&query.sql(LANGUAGES, "w.work_id"), |row| {
        let Some(at) = position(row)? else { return Ok(()) };
        let raw = row.get_ref(1)?.as_str()?;
        if !parsed.contains_key(raw) {
            parsed.insert(raw.to_owned(), languages(raw, terms));
        }
        works[at].languages.extend(&parsed[raw]);
        Ok(())
    })?;
    resources(&query, roots, &mut works, position)?;
    let sql = if id.is_some() { CUSTOM_TAGS_OF_ONE } else { CUSTOM_TAGS };
    query.each(sql, |row| {
        if let Some(at) = position(row)? {
            let key = terms.key(&format!("custom:{}", row.get_ref(1)?.as_str()?));
            works[at].tag_keys.push(key);
        }
        Ok(())
    })?;
    for work in &mut works {
        work.finish(terms);
    }
    Ok(works)
}
fn resources(
    query: &Scope<'_>,
    roots: &Roots,
    works: &mut [Work],
    position: impl Fn(&Row<'_>) -> rusqlite::Result<Option<usize>>,
) -> R<()> {
    let mut problems = HashMap::<String, u8>::new();
    let sql = if query.id.is_some() { PROBLEM_FILES_OF_ONE } else { PROBLEM_FILES };
    query.each(sql, |row| {
        let state = match row.get_ref(1)?.as_str()? {
            "missing" => MISSING,
            "unverified" => UNVERIFIED,
            _ => UNKNOWN,
        };
        *problems.entry(row.get(0)?).or_default() |= state;
        Ok(())
    })?;
    let mut with_main = HashSet::new();
    query.each(&query.sql(RESOURCES, "w.work_id"), |row| {
        let Some(at) = position(row)? else { return Ok(()) };
        if row.get::<_, bool>(3)? {
            works[at].bonus_only |= !with_main.contains(&at);
        } else {
            works[at].bonus_only = false;
            with_main.insert(at);
        }
        if row.get::<_, bool>(5)? {
            let role = row.get_ref(4)?.as_str()?;
            if let Some(kind) = filter::KINDS.iter().position(|kind| *kind == role) {
                works[at].kinds |= 1 << kind;
            }
            let problem = problems.get(row.get_ref(1)?.as_str()?).copied().unwrap_or(0);
            let online = match roots.get(row.get_ref(2)?.as_str()?) {
                Some(true) if problem == 0 => AVAILABLE,
                Some(true) => 0,
                Some(false) => OFFLINE,
                None => UNKNOWN,
            };
            works[at].states |= HAS_RESOURCES | problem | online;
        }
        Ok(())
    })?;
    for work in works {
        if work.states == 0 {
            work.states = NO_RESOURCES;
        }
    }
    Ok(())
}
struct Scope<'a> {
    c: &'a Connection,
    id: Option<&'a str>,
    cancelled: &'a dyn Fn() -> bool,
}
impl Scope<'_> {
    fn sql(&self, all: &str, column: &str) -> String {
        match self.id {
            Some(_) => format!("{all} AND {column}=?1"),
            None => all.to_owned(),
        }
    }
    fn each(&self, sql: &str, mut visit: impl FnMut(&Row<'_>) -> rusqlite::Result<()>) -> R<()> {
        let mut statement = self.c.prepare_cached(sql)?;
        let mut rows = statement.query(rusqlite::params_from_iter(self.id))?;
        while let Some(row) = rows.next()? {
            super::check(self.cancelled)?;
            visit(row)?;
        }
        Ok(())
    }
}
fn work(row: &Row<'_>, terms: &mut Terms) -> rusqlite::Result<Work> {
    let text = |i: usize| -> rusqlite::Result<&str> { Ok(row.get_ref(i)?.as_str()?) };
    let (title, original) = (text(1)?, text(2)?);
    let studio = Some(text(3)?.trim()).filter(|s| !s.is_empty()).map(|s| terms.label(s));
    let (year, released) = parse_released(text(4)?);
    let mut tags = Vec::new();
    for tag in serde_json::from_str::<Vec<TagName>>(text(5)?).unwrap_or_default() {
        let Some(name) = tag.0.as_deref().map(str::trim).filter(|s| !s.is_empty()) else { continue };
        let label = terms.label(name);
        if !tags.contains(&label) {
            tags.push(label);
        }
    }
    let aliases = serde_json::from_str::<Vec<String>>(text(8)?).unwrap_or_default();
    let mut pieces = vec![filter::fold(title), filter::fold(original)];
    pieces.extend(aliases.iter().map(|alias| filter::fold(alias)));
    let (search, words) = terms.search_text(&pieces, studio.iter().chain(&tags));
    Ok(Work {
        id: text(0)?.into(),
        title: title.into(),
        original: original.into(),
        added: row.get(9)?,
        year: (!year.is_empty()).then(|| terms.label(&year)),
        released: released.into(),
        status_since: row.get(11)?,
        added_at: row.get(12)?,
        rating: row.get(10)?,
        status: terms.key(text(6)?),
        favorite: row.get::<_, i64>(7)? == 1,
        bonus_only: false,
        states: 0,
        kinds: 0,
        tag_keys: tags.iter().map(|label| terms.key_of(*label)).collect(),
        studio,
        tags,
        languages: Vec::new(),
        keys: Default::default(),
        search,
        words,
    })
}
fn languages(raw: &str, terms: &mut Terms) -> Vec<u32> {
    let names = serde_json::from_str::<Vec<String>>(raw).unwrap_or_default();
    let names = names.iter().map(|name| filter::normalized(name)).filter(|name| !name.is_empty());
    names.map(|name| terms.label(&name)).collect()
}
/// One item of a stored tag list, read as `collection_query::tag_names` does: a string or an object with
/// a name. Reading it directly avoids building a JSON tree for every work.
struct TagName<'a>(Option<Cow<'a, str>>);
impl<'de> Deserialize<'de> for TagName<'de> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Tag;
        impl<'de> Visitor<'de> for Tag {
            type Value = TagName<'de>;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a tag")
            }
            fn visit_borrowed_str<E>(self, v: &'de str) -> Result<Self::Value, E> {
                Ok(TagName(Some(Cow::Borrowed(v))))
            }
            fn visit_str<E>(self, v: &str) -> Result<Self::Value, E> {
                Ok(TagName(Some(Cow::Owned(v.to_owned()))))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut name = None;
                while let Some(key) = map.next_key::<Cow<'de, str>>()? {
                    if key == "name" {
                        name = map.next_value::<PlainName>()?.0;
                    } else {
                        map.next_value::<IgnoredAny>()?;
                    }
                }
                Ok(TagName(name))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                Ok(TagName(None))
            }
            fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
                Ok(TagName(None))
            }
            fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
                Ok(TagName(None))
            }
            fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
                Ok(TagName(None))
            }
            fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
                Ok(TagName(None))
            }
            fn visit_unit<E>(self) -> Result<Self::Value, E> {
                Ok(TagName(None))
            }
        }
        d.deserialize_any(Tag)
    }
}
/// The name of a tag object, which only counts when it is itself a string.
struct PlainName<'a>(Option<Cow<'a, str>>);
impl<'de> Deserialize<'de> for PlainName<'de> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        // Objects are rare here, so the tree is worth its simplicity.
        Ok(Self(match serde_json::Value::deserialize(d)? {
            serde_json::Value::String(name) => Some(Cow::Owned(name)),
            _ => None,
        }))
    }
}
