//! Two-way sync of favourite characters, people and companies with the two such lists Bangumi keeps.
//!
//! The lists there are public and have no private entries, so nothing happens until the user turns this on and has
//! looked through the first comparison, which only ever adds. After that, what changed on one side since both last
//! agreed is carried to the other.
//!
//! VNDB and Bangumi share no ids. Two entries are taken for one only when their names are the same, they have a work
//! in common, and no namesake on either side has it too. VNDB often lists a person under the name on their passport
//! and Bangumi under the one on the box, so for people and companies any of VNDB's names will do. Everything else is
//! listed for the user to pair.
use super::{
    client, connected,
    person::{plain, principal},
    remote::{picture, Client, Credit, Figure, Kind},
    store, writable, Error, Result,
};
use crate::{entity_favourites, exploration, ApiError, App};
use axum::{extract::State, http::HeaderMap, Json};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashSet, future::Future, time::Duration};

const KEY: &str = "bangumi.favourites";
/// How long an entry nobody could be found for is left alone.
const AGAIN: i64 = 30 * 86_400;
/// More than this many removals at once look like a list that was lost, not like someone's choice.
const REMOVALS: usize = 10;
/// Namesakes looked into before giving up.
const NAMESAKES: usize = 8;
/// How many of somebody's other names are looked up.
const FURTHER: usize = 24;

pub fn migrate(c: &Connection) -> rusqlite::Result<()> {
    // `base` says whether both sides had it when they last agreed; `data` is the VNDB entry as a favourite keeps it.
    c.execute_batch("CREATE TABLE IF NOT EXISTS bangumi_entity_links(entity_id TEXT PRIMARY KEY,kind TEXT NOT NULL,remote_id INTEGER NOT NULL,base INTEGER NOT NULL DEFAULT 0,skipped INTEGER NOT NULL DEFAULT 0,data TEXT NOT NULL,UNIQUE(kind,remote_id));
    CREATE TABLE IF NOT EXISTS bangumi_entity_remote(kind TEXT NOT NULL,remote_id INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(kind,remote_id));
    CREATE TABLE IF NOT EXISTS bangumi_entity_missed(key TEXT PRIMARY KEY,until INTEGER NOT NULL);")
}
/// Kept only while the sync is on.
#[derive(Clone, Default, Serialize, Deserialize)]
struct Setup {
    /// Changes whenever the sync is turned on, so that an answer still on its way does not count for the next time.
    run: String,
    confirmed: bool,
    /// Removals the user agreed to, however many there are.
    approved: Vec<String>,
    fetched: Option<i64>,
    next: i64,
    retry: i64,
    error: String,
}
fn setup(c: &Connection) -> Result<Option<Setup>> {
    c.query_row("SELECT value FROM settings WHERE key=?1", [KEY], |r| r.get::<_, String>(0))
        .optional()?
        .map(|v| Ok(serde_json::from_str(&v)?))
        .transpose()
}
fn save(c: &Connection, setup: &Setup) -> Result<()> {
    c.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![KEY, serde_json::to_string(setup)?],
    )?;
    Ok(())
}
/// Turns the sync off. Which entries belong together stays known; that both sides ever agreed does not.
pub(super) fn forget(c: &Connection) -> rusqlite::Result<()> {
    c.execute("DELETE FROM settings WHERE key=?1", [KEY])?;
    c.execute_batch("DELETE FROM bangumi_entity_remote;DELETE FROM bangumi_entity_missed;UPDATE bangumi_entity_links SET base=0;")
}
/// Write down what came of a request, unless the sync was turned off or on again meanwhile.
fn record(a: &App, run: &str, write: impl FnOnce(&Transaction, &mut Setup) -> Result<()>) -> Result<()> {
    let mut c = a.db.lock().unwrap();
    let tx = c.transaction()?;
    let Some(mut current) = setup(&tx)?.filter(|s| s.run == run) else { return Ok(()) };
    write(&tx, &mut current)?;
    save(&tx, &current)?;
    tx.commit()?;
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    AddThere,
    RemoveThere,
    AddHere,
    RemoveHere,
}
impl Action {
    fn removes(self) -> bool {
        matches!(self, Action::RemoveThere | Action::RemoveHere)
    }
}
struct Change {
    entity: String,
    kind: Kind,
    remote: i64,
    action: Action,
    skipped: bool,
    data: Value,
}
fn action(here: bool, there: bool, base: bool) -> Option<Action> {
    match (here, there, base) {
        (true, false, false) => Some(Action::AddThere),
        (false, true, true) => Some(Action::RemoveThere),
        (false, true, false) => Some(Action::AddHere),
        (true, false, true) => Some(Action::RemoveHere),
        _ => None,
    }
}
fn changes(c: &Connection) -> Result<Vec<Change>> {
    let mut q = c.prepare("SELECT l.entity_id,l.kind,l.remote_id,l.base,l.skipped,l.data,f.entity_id IS NOT NULL,r.remote_id IS NOT NULL FROM bangumi_entity_links l LEFT JOIN entity_favourites f ON f.entity_id=l.entity_id LEFT JOIN bangumi_entity_remote r ON r.kind=l.kind AND r.remote_id=l.remote_id ORDER BY l.rowid")?;
    let mut rows = q.query([])?;
    let mut out = Vec::new();
    while let Some(r) = rows.next()? {
        let (Some(kind), Some(action)) =
            (Kind::named(&r.get::<_, String>(1)?), action(r.get(6)?, r.get(7)?, r.get(3)?))
        else {
            continue;
        };
        out.push(Change {
            entity: r.get(0)?,
            kind,
            remote: r.get(2)?,
            action,
            skipped: r.get(4)?,
            data: serde_json::from_str(&r.get::<_, String>(5)?)?,
        });
    }
    Ok(out)
}
/// Stands for exactly these changes, so that agreeing to them means agreeing to what was shown.
fn fingerprint(changes: &[Change]) -> String {
    use sha2::{Digest, Sha256};
    let mut lines: Vec<String> = changes
        .iter()
        .filter(|change| !change.skipped)
        .map(|change| format!("{} {} {:?}", change.entity, change.remote, change.action))
        .collect();
    lines.sort();
    hex::encode(Sha256::digest(lines.join("\n")))
}
/// The changes that may be made without asking.
fn allowed<'a>(setup: &Setup, changes: &'a [Change]) -> Vec<&'a Change> {
    if !setup.confirmed {
        return vec![];
    }
    let wanted: Vec<_> = changes.iter().filter(|change| !change.skipped).collect();
    let sudden = |change: &Change| change.action.removes() && !setup.approved.contains(&change.entity);
    let many = wanted.iter().filter(|change| sudden(change)).count() > REMOVALS;
    wanted.into_iter().filter(|change| !(many && sudden(change))).collect()
}

/// Something that is a favourite on one side with nobody known for it on the other.
#[derive(Clone, Debug)]
enum Single {
    Here(String, Value),
    There(Kind, Figure),
}
impl Single {
    fn key(&self) -> String {
        match self {
            Single::Here(id, _) => id.clone(),
            Single::There(kind, figure) => format!("{}:{}", kind.name(), figure.id),
        }
    }
}
/// Those still to look up, and those nobody was found for.
fn singles(c: &Connection) -> Result<(Vec<Single>, Vec<Single>)> {
    let mut all = Vec::new();
    let mut q = c.prepare("SELECT f.entity_id,f.data FROM entity_favourites f WHERE NOT EXISTS(SELECT 1 FROM bangumi_entity_links l WHERE l.entity_id=f.entity_id) ORDER BY f.added DESC,f.rowid DESC")?;
    let mut rows = q.query([])?;
    while let Some(r) = rows.next()? {
        all.push(Single::Here(r.get(0)?, serde_json::from_str(&r.get::<_, String>(1)?)?));
    }
    let mut q = c.prepare("SELECT r.kind,r.data FROM bangumi_entity_remote r WHERE NOT EXISTS(SELECT 1 FROM bangumi_entity_links l WHERE l.kind=r.kind AND l.remote_id=r.remote_id) ORDER BY r.rowid")?;
    let mut rows = q.query([])?;
    while let Some(r) = rows.next()? {
        if let Some(kind) = Kind::named(&r.get::<_, String>(0)?) {
            all.push(Single::There(kind, serde_json::from_str(&r.get::<_, String>(1)?)?));
        }
    }
    let missed: HashSet<String> = c
        .prepare("SELECT key FROM bangumi_entity_missed WHERE until>?1")?
        .query_map([crate::db::now()], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(all.into_iter().partition(|single| !missed.contains(&single.key())))
}
fn miss(c: &Connection, key: &str, until: i64) -> Result<()> {
    c.execute("INSERT OR REPLACE INTO bangumi_entity_missed VALUES(?1,?2)", params![key, until])?;
    Ok(())
}

/// The three kinds of VNDB entry, each with its counterpart on Bangumi.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Side {
    Character,
    Person,
    Company,
}
impl Side {
    fn of(id: &str) -> Option<Self> {
        match entity_favourites::kind(id)? {
            "character" => Some(Side::Character),
            "person" => Some(Side::Person),
            _ => Some(Side::Company),
        }
    }
    fn matching(kind: Kind, figure: &Figure) -> Self {
        match kind {
            Kind::Character => Side::Character,
            Kind::Person if figure.kind == 1 => Side::Person,
            Kind::Person => Side::Company,
        }
    }
    fn kind(self) -> Kind {
        if self == Side::Character {
            Kind::Character
        } else {
            Kind::Person
        }
    }
}
/// A VNDB entry with the works it is part of. Its names start with the principal one.
#[derive(Clone, Debug)]
pub(super) struct Entry {
    data: Value,
    names: Vec<String>,
    works: Vec<(String, Vec<String>)>,
}
impl Entry {
    fn id(&self) -> &str {
        self.data["id"].as_str().unwrap_or("")
    }
    fn named(&self, name: &str) -> bool {
        self.names.iter().any(|own| plain(own) == plain(name))
    }
}
/// The entry as itself rather than as the name it was found by, and all its names.
fn identity(mut entry: Value) -> (Value, Vec<String>) {
    let mut names = Vec::new();
    let aliases = entry["aliases"].as_array().cloned().unwrap_or_default();
    if let Some(main) = aliases.iter().find(|alias| alias["ismain"] == true) {
        let (name, latin) = (&main["name"], &main["latin"]);
        entry["original"] = if latin.is_string() { name.clone() } else { Value::Null };
        entry["name"] = if latin.is_string() { latin.clone() } else { name.clone() };
        names.push(principal(&entry).to_owned());
    } else {
        names.push(principal(&entry).to_owned());
        names.extend(entry["name"].as_str().map(str::to_owned));
    }
    names.extend(aliases.iter().filter_map(|a| a["name"].as_str().or(a.as_str())).map(str::to_owned));
    let mut seen = HashSet::new();
    names.retain(|name| !plain(name).is_empty() && seen.insert(plain(name)));
    (entity_favourites::card(&entry), names)
}
fn works(list: &Value) -> Vec<(String, Vec<String>)> {
    let titles = |work: &Value| {
        ["title", "alttitle"]
            .iter()
            .filter_map(|key| work[*key].as_str())
            .map(plain)
            .filter(|title| !title.is_empty())
            .collect()
    };
    list.as_array()
        .into_iter()
        .flatten()
        .filter_map(|work| Some((work["id"].as_str()?.to_owned(), titles(work))))
        .collect()
}
/// VNDB's entries of exactly this name. A character counts under the principal one only.
pub(super) async fn namesakes(side: Side, name: String) -> Result<Vec<Entry>> {
    let (endpoint, fields, credited) = match side {
        Side::Character => {
            ("character", "name,original,image.url,image.sexual,image.violence,vns.title,vns.alttitle", "")
        }
        Side::Person => ("staff", "name,original,aliases.name,aliases.latin,aliases.ismain", "staff"),
        Side::Company => ("producer", "name,original,aliases", "developer"),
    };
    // The closest names first, so that no namesake is cut off.
    let body = json!({"filters":["search","=",name],"fields":fields,"sort":"searchrank","results":50});
    let found = exploration::query(endpoint, body).await.map_err(Error)?;
    let mut entries: Vec<Entry> = Vec::new();
    for found in found["results"].as_array().into_iter().flatten() {
        let (data, mut names) = identity(found.clone());
        if side == Side::Character {
            names.truncate(1);
        }
        let mut entry = Entry { data, names, works: Vec::new() };
        // A person is found once for each of their names that resembles this one.
        if !entry.named(&name) || entries.iter().any(|other| other.id() == entry.id()) {
            continue;
        }
        entry.works = if side == Side::Character {
            works(&found["vns"])
        } else {
            let filters = json!([credited, "=", ["id", "=", entry.id()]]);
            let body = json!({"filters":filters,"fields":"title,alttitle","sort":"votecount","reverse":true,"results":100});
            works(&exploration::query("vn", body).await.map_err(Error)?["results"])
        };
        entries.push(entry);
        if entries.len() > NAMESAKES {
            break;
        }
    }
    Ok(entries)
}
type Linked = HashSet<(String, i64)>;
/// Have the two a work in common?
fn share(entry: &Entry, credits: &[Credit], linked: &Linked) -> bool {
    entry.works.iter().any(|(id, titles)| {
        credits.iter().any(|credit| {
            linked.contains(&(id.clone(), credit.subject_id))
                || credit.names.iter().any(|name| titles.contains(&plain(name)))
        })
    })
}
/// Which entries on the two sides are one, given everybody of that name. `None` unless there is no doubt.
fn pair<'a>(
    here: &'a [Entry],
    there: &'a [(Figure, Vec<Credit>)],
    linked: &Linked,
    wanted: impl Fn(&Entry, &Figure) -> bool,
) -> Option<(&'a Entry, &'a Figure)> {
    if here.len() > NAMESAKES || there.len() > NAMESAKES {
        return None;
    }
    let pairs: Vec<(&Entry, &Figure)> = here
        .iter()
        .flat_map(|entry| there.iter().map(move |(figure, credits)| (entry, figure, credits)))
        .filter(|(entry, figure, credits)| entry.named(&figure.name) && share(entry, credits, linked))
        .map(|(entry, figure, _)| (entry, figure))
        .collect();
    let found: Vec<_> = pairs.iter().filter(|(entry, figure)| wanted(entry, figure)).collect();
    let [(entry, figure)] = found.as_slice() else { return None };
    // A namesake with a work in common makes both of them doubtful.
    let rivals = pairs.iter().filter(|(e, f)| e.id() == entry.id() || f.id == figure.id).count();
    (rivals == 1).then_some((*entry, *figure))
}
/// Bangumi's entries of exactly this name.
async fn figures(client: &Client, side: Side, name: &str) -> Result<Vec<Figure>> {
    let mut found = client.figures(side.kind(), name).await?;
    found.retain(|f| plain(&f.name) == plain(name) && Side::matching(side.kind(), f) == side);
    Ok(found)
}
async fn look<F, R>(a: &App, client: &Client, single: &Single, find: &F) -> Result<Option<(Value, Figure)>>
where
    F: Fn(Side, String) -> R,
    R: Future<Output = Result<Vec<Entry>>>,
{
    let (side, name) = match single {
        Single::Here(id, data) => (Side::of(id), principal(data)),
        Single::There(kind, figure) => (Some(Side::matching(*kind, figure)), figure.name.as_str()),
    };
    let Some(side) = side.filter(|_| !plain(name).is_empty()) else { return Ok(None) };
    // VNDB first: most of what people mark on Bangumi comes from elsewhere and ends here.
    let mut here = find(side, name.to_owned()).await?;
    if here.is_empty() || here.len() > NAMESAKES {
        return Ok(None);
    }
    let mut same = figures(client, side, name).await?;
    if let Single::There(_, figure) = single {
        if !same.iter().any(|other| other.id == figure.id) {
            same.push(figure.clone());
        }
    }
    if same.len() > NAMESAKES {
        return Ok(None);
    }
    let mut there = Vec::new();
    for figure in same {
        let credits = client.credits(side.kind(), figure.id).await?;
        there.push((figure, credits));
    }
    let linked = a
        .db
        .read()
        .prepare("SELECT w.vndb_id,b.subject_id FROM bangumi_links b JOIN works w ON w.id=b.work_id WHERE w.vndb_id IS NOT NULL")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Linked>>()?;
    let wanted = |entry: &Entry, figure: &Figure| match single {
        Single::Here(id, _) => entry.id() == id,
        Single::There(_, wanted) => figure.id == wanted.id,
    };
    let found = pair(&here, &there, &linked, wanted);
    let entry = match (&found, single) {
        (Some((entry, figure)), _) if plain(principal(&entry.data)) == plain(&figure.name) => {
            return Ok(Some((entry.data.clone(), (*figure).clone())));
        }
        (Some((entry, _)), _) => (*entry).clone(),
        (None, Single::Here(id, _)) => match here.iter().find(|entry| entry.id() == id) {
            Some(entry) => entry.clone(),
            None => return Ok(None),
        },
        (None, Single::There(..)) => return Ok(None),
    };
    // Under another name than the principal one, then: nobody else may answer to any of the names.
    let further = entry.names.iter().filter(|other| plain(other) != plain(name));
    for other in further.take(FURTHER) {
        for figure in figures(client, side, other).await? {
            let credits = client.credits(side.kind(), figure.id).await?;
            if !share(&entry, &credits, &linked) || there.iter().any(|(known, _)| known.id == figure.id) {
                continue;
            }
            for rival in find(side, figure.name.clone()).await? {
                if !here.iter().any(|known| known.id() == rival.id()) {
                    here.push(rival);
                }
            }
            there.push((figure, credits));
        }
    }
    let found = pair(&here, &there, &linked, wanted);
    Ok(found.map(|(entry, figure)| (entry.data.clone(), figure.clone())))
}
/// VNDB has no pictures of people and companies; Bangumi's serves.
fn illustrated(mut data: Value, figure: &Figure) -> Value {
    if data["image"].is_null() {
        if let Some(url) = picture(&figure.images) {
            data["image"] = json!({"url":url});
        }
    }
    data
}

/// Is this the picture of something on Bangumi's lists? They are shown although nothing in the collection has them.
pub fn pictured(c: &Connection, url: &str) -> rusqlite::Result<bool> {
    // Bangumi puts a version behind the address, which `picture` drops.
    c.query_row("SELECT EXISTS(SELECT 1 FROM bangumi_entity_remote WHERE json_extract(data,'$.images.medium')=?1 OR substr(json_extract(data,'$.images.medium'),1,length(?1)+1)=?1||'?')", [url], |r| r.get(0))
}

/// Does the next thing there is to do and says whether there was one.
async fn step<F, R>(a: &App, client: impl FnOnce() -> Result<(Client, String)>, find: &F) -> Result<bool>
where
    F: Fn(Side, String) -> R,
    R: Future<Output = Result<Vec<Entry>>>,
{
    let now = crate::db::now();
    enum Todo {
        Fetch,
        Make(Change),
        Look(Single),
    }
    let (current, todo) = {
        let c = a.db.lock().unwrap();
        let Some(current) = setup(&c)?.filter(|s| s.retry <= now) else { return Ok(false) };
        if current.confirmed {
            // Both sides came to the same by themselves.
            c.execute("UPDATE bangumi_entity_links SET base=1-base WHERE skipped=0 AND base<>EXISTS(SELECT 1 FROM entity_favourites f WHERE f.entity_id=bangumi_entity_links.entity_id) AND base<>EXISTS(SELECT 1 FROM bangumi_entity_remote r WHERE r.kind=bangumi_entity_links.kind AND r.remote_id=bangumi_entity_links.remote_id)", [])?;
        }
        let todo = if current.next <= now {
            Todo::Fetch
        } else {
            let mut changes = changes(&c)?;
            let next = allowed(&current, &changes).first().map(|change| change.entity.clone());
            if let Some(entity) = next {
                Todo::Make(changes.swap_remove(changes.iter().position(|c| c.entity == entity).unwrap()))
            } else if let Some(single) = singles(&c)?.0.into_iter().next() {
                Todo::Look(single)
            } else {
                return Ok(false);
            }
        };
        (current, todo)
    };
    let run = current.run.as_str();
    let (client, user) = client()?;
    match todo {
        Todo::Fetch => {
            let mut lists = Vec::new();
            for kind in Kind::BOTH {
                lists.push((kind, client.favourites(&user, kind).await?));
            }
            record(a, run, |tx, setup| {
                tx.execute("DELETE FROM bangumi_entity_remote", [])?;
                for (kind, figures) in &lists {
                    for figure in figures {
                        keep(tx, *kind, figure)?;
                    }
                }
                let removals: HashSet<String> =
                    changes(tx)?.into_iter().filter(|c| c.action.removes()).map(|c| c.entity).collect();
                setup.approved.retain(|entity| removals.contains(entity));
                setup.fetched = Some(crate::db::now());
                setup.next = crate::db::now() + 300;
                setup.error.clear();
                Ok(())
            })?;
        }
        Todo::Make(change) => make(a, run, &client, &user, &change).await?,
        Todo::Look(single) => {
            let found = match look(a, &client, &single, find).await {
                Ok(found) => found,
                Err(error) => {
                    // One entry that cannot be looked up must not keep the others waiting.
                    record(a, run, |tx, _| miss(tx, &single.key(), now + 3600))?;
                    return Err(error);
                }
            };
            record(a, run, |tx, setup| {
                setup.error.clear();
                let linked = match &found {
                    Some((data, figure)) => {
                        let id = data["id"].as_str().unwrap_or("");
                        let data = illustrated(data.clone(), figure);
                        entity_favourites::illustrate(tx, id, &data)?;
                        let kind =
                            Side::of(id).ok_or_else(|| Error("Invalid entity identity".into()))?.kind();
                        tx.execute(
                            "INSERT OR IGNORE INTO bangumi_entity_links(entity_id,kind,remote_id,data) VALUES(?1,?2,?3,?4)",
                            params![id, kind.name(), figure.id, data.to_string()],
                        )? == 1
                    }
                    None => false,
                };
                if !linked {
                    miss(tx, &single.key(), crate::db::now() + AGAIN)?;
                }
                Ok(())
            })?;
        }
    }
    Ok(true)
}
fn keep(c: &Connection, kind: Kind, figure: &Figure) -> Result<()> {
    c.execute(
        "INSERT OR REPLACE INTO bangumi_entity_remote VALUES(?1,?2,?3)",
        params![kind.name(), figure.id, serde_json::to_string(figure)?],
    )?;
    Ok(())
}
async fn make(a: &App, run: &str, client: &Client, user: &str, change: &Change) -> Result<()> {
    let Change { entity, kind, remote, action, data, .. } = change;
    // Its favourite list may be behind for a moment, or cut short; a favourite is not given up on its word alone.
    let still_there = *action == Action::RemoveHere && client.is_favourite(user, *kind, *remote).await?;
    let known = match action {
        Action::AddThere => client.set_favourite(*kind, *remote, true).await?,
        Action::RemoveThere => {
            client.set_favourite(*kind, *remote, false).await?;
            true
        }
        _ => true,
    };
    record(a, run, |tx, setup| {
        setup.error.clear();
        setup.approved.retain(|approved| approved != entity);
        let agreed = |base: bool| {
            tx.execute(
                "UPDATE bangumi_entity_links SET base=?3 WHERE entity_id=?1 AND remote_id=?2",
                params![entity, remote, base],
            )
        };
        let figure = Figure {
            id: *remote,
            name: principal(data).into(),
            kind: if entity.starts_with('p') { 2 } else { 1 },
            images: Value::Null,
        };
        match action {
            Action::AddThere if !known => {
                tx.execute("DELETE FROM bangumi_entity_links WHERE entity_id=?1", [entity])?;
                miss(tx, entity, crate::db::now() + AGAIN)?;
            }
            Action::AddThere => {
                keep(tx, *kind, &figure)?;
                agreed(true)?;
            }
            Action::RemoveThere => {
                tx.execute(
                    "DELETE FROM bangumi_entity_remote WHERE kind=?1 AND remote_id=?2",
                    params![kind.name(), remote],
                )?;
                agreed(false)?;
            }
            Action::AddHere => {
                entity_favourites::add(tx, entity, data)?;
                agreed(true)?;
            }
            Action::RemoveHere if still_there => keep(tx, *kind, &figure)?,
            Action::RemoveHere => {
                entity_favourites::remove(tx, entity)?;
                agreed(false)?;
            }
        }
        Ok(())
    })
}
/// Looks after the sync for as long as Core runs.
pub(super) async fn run(a: App) {
    loop {
        let account = || {
            let account = connected(&a)?;
            Ok((client(&a, &account)?, account.user.username))
        };
        let wait = match step(&a, account, &namesakes).await {
            Ok(true) => Duration::from_millis(300),
            Ok(false) => Duration::from_secs(3),
            Err(error) => {
                let c = a.db.lock().unwrap();
                if let Ok(Some(mut current)) = setup(&c) {
                    current.error = error.0;
                    current.retry = crate::db::now() + 60;
                    let _ = save(&c, &current);
                }
                Duration::from_secs(3)
            }
        };
        tokio::time::sleep(wait).await;
    }
}

fn state(a: &App) -> Result<Value> {
    let c = a.db.read();
    let connected = store::account(&c)?.is_some();
    let Some(current) = setup(&c)?.filter(|_| connected) else {
        return Ok(json!({"connected":connected,"enabled":false}));
    };
    let changes = changes(&c)?;
    let (waiting, alone) = singles(&c)?;
    let named = |id: &str, data: &Value| -> Result<Value> {
        let name = crate::entity_overrides::read(&c, id).map_err(|e| Error(e.0))?.1.name;
        Ok(
            json!({"id":id,"kind":entity_favourites::kind(id),"name":name.map_or(data["name"].clone(), Value::from),"original":data["original"]}),
        )
    };
    let mut rows = Vec::new();
    for change in &changes {
        rows.push(json!({
            "entity":named(&change.entity, &change.data)?,
            "action":change.action,"skipped":change.skipped,
            "page":format!("https://bgm.tv/{}/{}", change.kind.name(), change.remote),
        }));
    }
    let (mut here, mut there) = (Vec::new(), Vec::new());
    for single in &alone {
        match single {
            Single::Here(id, data) => here.push(named(id, data)?),
            Single::There(kind, figure) => there.push(json!({
                "kind":match Side::matching(*kind, figure) {
                    Side::Character => "character",
                    Side::Person => "person",
                    Side::Company => "company",
                },
                "name":figure.name,"page":format!("https://bgm.tv/{}/{}", kind.name(), figure.id),
                "image":picture(&figure.images).map(|url| json!({"url":url})),
            })),
        }
    }
    let making = allowed(&current, &changes).len();
    let wanted = changes.iter().filter(|change| !change.skipped).count();
    Ok(json!({
        "connected":true,"enabled":true,"confirmed":current.confirmed,"fetched":current.fetched,
        "comparing":if current.fetched.is_none() { 1 } else { waiting.len() },
        "making":making,"held":if current.confirmed { wanted - making } else { 0 },
        "changes":rows,"fingerprint":fingerprint(&changes),
        "alone":{"here":here,"there":there},"error":current.error,
    }))
}
pub async fn get(State(a): State<App>, h: HeaderMap) -> crate::Result<Value> {
    writable(&a, &h)?;
    Ok(Json(state(&a)?))
}
/// Change the setup in one go and answer with how things stand then.
fn change(
    a: &App,
    h: &HeaderMap,
    write: impl FnOnce(&Transaction, &mut Setup) -> Result<()>,
) -> crate::Result<Value> {
    writable(a, h)?;
    {
        let mut c = a.db.lock().unwrap();
        let tx = c.transaction()?;
        let mut current = setup(&tx)?.ok_or_else(|| Error(crate::say::FAVOURITES_CHANGED.into()))?;
        write(&tx, &mut current)?;
        current.retry = 0;
        save(&tx, &current)?;
        tx.commit()?;
    }
    Ok(Json(state(a)?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    enabled: bool,
}
pub async fn settings(
    State(a): State<App>,
    h: HeaderMap,
    Json(input): Json<Settings>,
) -> crate::Result<Value> {
    writable(&a, &h)?;
    {
        let mut c = a.db.lock().unwrap();
        let tx = c.transaction()?;
        if !input.enabled {
            forget(&tx)?;
        } else if setup(&tx)?.is_none() {
            crate::trial::account()?;
            store::account(&tx)?.ok_or_else(|| Error(crate::say::BANGUMI_NOT_CONNECTED.into()))?;
            save(&tx, &Setup { run: crate::db::id(), ..Default::default() })?;
        }
        tx.commit()?;
    }
    Ok(Json(state(&a)?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Confirm {
    fingerprint: String,
}
/// Agrees to the changes that were shown: the first comparison, or many removals at once.
pub async fn confirm(State(a): State<App>, h: HeaderMap, Json(input): Json<Confirm>) -> crate::Result<Value> {
    change(&a, &h, |tx, current| {
        if current.fetched.is_none() || (!current.confirmed && !singles(tx)?.0.is_empty()) {
            return Err(Error(crate::say::FAVOURITES_NOT_READY.into()));
        }
        let changes = changes(tx)?;
        if fingerprint(&changes) != input.fingerprint {
            return Err(Error(crate::say::FAVOURITES_CHANGED.into()));
        }
        current.confirmed = true;
        current.approved = changes
            .into_iter()
            .filter(|change| change.action.removes() && !change.skipped)
            .map(|change| change.entity)
            .collect();
        Ok(())
    })
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Skip {
    entity_id: String,
    skipped: bool,
}
/// Leaves one pair out of the sync, or takes it back in.
pub async fn skip(State(a): State<App>, h: HeaderMap, Json(input): Json<Skip>) -> crate::Result<Value> {
    change(&a, &h, |tx, _| {
        // Taken back in, it starts afresh, so that nothing is removed for what happened in between.
        tx.execute(
            "UPDATE bangumi_entity_links SET skipped=?2,base=CASE WHEN skipped=1 AND ?2=0 THEN 0 ELSE base END WHERE entity_id=?1",
            params![input.entity_id, input.skipped],
        )?;
        Ok(())
    })
}
/// Reads Bangumi's lists again now and tries once more to find those nobody was found for.
pub async fn check(State(a): State<App>, h: HeaderMap) -> crate::Result<Value> {
    change(&a, &h, |tx, current| {
        current.next = 0;
        tx.execute("DELETE FROM bangumi_entity_missed", [])?;
        Ok(())
    })
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    vndb: String,
    bangumi: String,
}
fn addressed(value: &str, hosts: &[&str]) -> Option<Vec<String>> {
    let url = reqwest::Url::parse(value.trim()).ok()?;
    (url.scheme() == "https" && hosts.contains(&url.host_str()?))
        .then(|| url.path().split('/').filter(|part| !part.is_empty()).map(str::to_owned).collect())
}
/// Pairs what the user says is one, from the addresses of the two pages.
pub async fn link(State(a): State<App>, h: HeaderMap, Json(input): Json<Link>) -> crate::Result<Value> {
    writable(&a, &h)?;
    let invalid = || ApiError(crate::say::FAVOURITE_PAIR_INVALID.into());
    let entity = match addressed(&input.vndb, &["vndb.org"]).as_deref() {
        Some([id]) => id.clone(),
        Some(_) => return Err(invalid()),
        None => input.vndb.trim().to_owned(),
    };
    let side = Side::of(&entity).ok_or_else(invalid)?;
    let page = addressed(&input.bangumi, &["bgm.tv", "bangumi.tv", "chii.in"]).ok_or_else(invalid)?;
    let [kind, id] = page.as_slice() else { return Err(invalid()) };
    let id = id.parse::<i64>().ok().filter(|id| *id > 0).ok_or_else(invalid)?;
    if kind != side.kind().name() {
        return Err(invalid());
    }
    let account = connected(&a)?;
    let figure = client(&a, &account)?.figure(side.kind(), id).await?;
    let data = entity_favourites::lookup(&a, &entity).await?;
    change(&a, &h, |tx, _| pair_by_hand(tx, &entity, side.kind(), &illustrated(data, &figure), &figure))
}
fn pair_by_hand(c: &Connection, entity: &str, kind: Kind, data: &Value, figure: &Figure) -> Result<()> {
    let other: Option<String> = c
        .query_row(
            "SELECT data FROM bangumi_entity_links WHERE kind=?1 AND remote_id=?2 AND entity_id<>?3",
            params![kind.name(), figure.id, entity],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(other) = other {
        let other: Value = serde_json::from_str(&other)?;
        return Err(Error(crate::say::FAVOURITE_PAIR_TAKEN.with(&[("name", &principal(&other))])));
    }
    c.execute("INSERT INTO bangumi_entity_links(entity_id,kind,remote_id,data) VALUES(?1,?2,?3,?4) ON CONFLICT(entity_id) DO UPDATE SET base=CASE WHEN remote_id=excluded.remote_id THEN base ELSE 0 END,skipped=0,kind=excluded.kind,remote_id=excluded.remote_id,data=excluded.data",params![entity,kind.name(),figure.id,data.to_string()])?;
    Ok(entity_favourites::illustrate(c, entity, data)?)
}

#[cfg(test)]
#[path = "favourites_tests.rs"]
mod tests;
