//! Finding a work by what its files are called: the folder it came in, a product code such as `RJ01234567`, the
//! month's batch, or the archive someone remembers. Files that have no work yet are found the same way.
use super::text::{plain, Wanted};
use crate::{ApiError, App, LockExt};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Arc};

type R<T> = Result<T, ApiError>;

/// Archives and discs carry names worth remembering; the files of an unpacked game do not.
const ARCHIVES: &str = "SELECT rf.resource_id,f.relative_path FROM files f JOIN resource_files rf ON rf.file_id=f.id WHERE f.ext IN ('rar','zip','7z','iso','mds','mdf','cue') ORDER BY f.relative_path";
const GROUPS: &str = "SELECT r.id,r.title,r.relative_path,rt.label FROM resources r JOIN roots rt ON rt.id=r.root_id WHERE EXISTS(SELECT 1 FROM resource_files f WHERE f.resource_id=r.id) ORDER BY r.rowid DESC";
/// Volumes and discs repeat the name of the first.
const MAX_NAMES: usize = 40;

pub(super) struct Name {
    pub text: Arc<str>,
    key: Box<str>,
}
pub(super) struct Group {
    pub id: Arc<str>,
    pub title: Arc<str>,
    pub path: Arc<str>,
    pub source: Arc<str>,
    pub works: Vec<Arc<str>>,
    /// The folders on its path from the innermost, then the archives in it.
    names: Vec<Name>,
}
impl Group {
    /// The innermost folder that carries the words, or else an archive.
    fn named(&self, wanted: &str) -> Option<&Name> {
        self.names.iter().find(|name| name.key.contains(wanted))
    }
}
#[derive(Default)]
pub(super) struct Files {
    revision: Option<i64>,
    /// Newest first.
    list: Arc<Vec<Group>>,
}
pub(super) struct Hit<'a> {
    pub group: &'a Group,
    pub name: &'a Arc<str>,
}

pub(super) fn all(a: &App) -> R<Arc<Vec<Group>>> {
    let c = a.db.read();
    let mut state = a.finder.files.lock_or_recover();
    let revision =
        c.query_row("SELECT revision FROM smart_catalog_state WHERE singleton=1", [], |r| r.get(0))?;
    if state.revision != Some(revision) {
        *state = Files { revision: Some(revision), list: Arc::new(read(&c)?) };
    }
    Ok(state.list.clone())
}
fn read(c: &Connection) -> R<Vec<Group>> {
    let mut archives = HashMap::<String, Vec<String>>::new();
    let mut statement = c.prepare_cached(ARCHIVES)?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let names = archives.entry(row.get(0)?).or_default();
        if names.len() < MAX_NAMES {
            names.push(row.get(1)?);
        }
    }
    let mut works = HashMap::<String, Vec<Arc<str>>>::new();
    let mut statement = c.prepare_cached("SELECT resource_id,work_id FROM resource_bindings")?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        works
            .entry(row.get(0)?)
            .or_default()
            .push(row.get_ref(1)?.as_str().map_err(rusqlite::Error::from)?.into());
    }
    let mut statement = c.prepare_cached(GROUPS)?;
    let mut rows = statement.query([])?;
    let mut list = Vec::new();
    while let Some(row) = rows.next()? {
        let (id, path): (String, String) = (row.get(0)?, row.get(2)?);
        let mut names = Vec::<Name>::new();
        let mut add = |text: &str| {
            let key = plain(text);
            if !key.is_empty() && names.iter().all(|known| *known.key != *key) {
                names.push(Name { text: text.into(), key: key.into() });
            }
        };
        path.rsplit(['/', '\\']).for_each(&mut add);
        for archive in archives.remove(&id).unwrap_or_default() {
            add(archive.rsplit(['/', '\\']).next().unwrap_or_default());
        }
        list.push(Group {
            works: works.remove(&id).unwrap_or_default(),
            id: id.into(),
            title: row.get_ref(1)?.as_str().map_err(rusqlite::Error::from)?.into(),
            path: path.into(),
            source: row.get_ref(3)?.as_str().map_err(rusqlite::Error::from)?.into(),
            names,
        });
    }
    Ok(list)
}
/// What carries the words in its name, spelled as they were typed: a guess helps nobody with a file.
pub(super) fn look<'a>(all: &'a [Group], wanted: &Wanted) -> Vec<Hit<'a>> {
    if !wanted.telling() {
        return Vec::new();
    }
    let words = wanted.text();
    all.iter().filter_map(|group| group.named(words).map(|name| Hit { group, name: &name.text })).collect()
}
/// The works among them, each with the name that led to it.
pub(super) fn works<'a>(hits: &[Hit<'a>]) -> HashMap<&'a str, &'a Arc<str>> {
    let mut found = HashMap::new();
    for hit in hits {
        for work in &hit.group.works {
            found.entry(&**work).or_insert(hit.name);
        }
    }
    found
}
/// Those that still wait for a work.
pub(super) fn waiting(hits: &[Hit], most: usize) -> Value {
    let open = hits.iter().filter(|hit| hit.group.works.is_empty()).collect::<Vec<_>>();
    let items = open.iter().take(most).map(|hit| {
        let group = hit.group;
        json!({"id":group.id,"title":group.title,"path":group.path,"source":group.source})
    });
    json!({"total":open.len(),"items":items.collect::<Vec<_>>()})
}
