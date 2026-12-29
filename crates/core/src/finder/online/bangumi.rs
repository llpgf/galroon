//! Bangumi, which has the Chinese names. Three requests with the connected account, and one to VNDB for the games that
//! do not name their page there. Without an account Bangumi leaves adult games out, and the answer says so.
use super::*;
use crate::bangumi::{client_for_search, picture, vndb_page, Client, Decision, Subject};
use rusqlite::OptionalExtension;

/// Its search is loose, so what has nothing of the words in any name is dropped, and more is asked for.
const ASKED: usize = 20;
/// It takes from one second to well over ten.
const PATIENCE: Duration = Duration::from_secs(20);

pub(in crate::finder) struct Bangumi {
    pub client: Client,
    /// Who asks: an account is shown more than a stranger.
    pub account: Option<String>,
}
impl Bangumi {
    pub(super) fn connect(a: &App) -> R<Self> {
        let (client, account) = client_for_search(a)?;
        Ok(Self { client, account })
    }
    async fn ask(&self, cache: &Cache, what: &str, words: &str, page: u32) -> Result<Arc<Value>, String> {
        let key = format!("bangumi/{}/{what}/{page}:{words}", self.account.as_deref().unwrap_or(""));
        if let Some(answer) = cache.get(&key) {
            return Ok(answer);
        }
        let found =
            tokio::time::timeout(PATIENCE, self.client.find(what, words, ASKED, (page - 1) as usize * ASKED))
                .await;
        let found = found.map_err(|_| String::from(say::BANGUMI_SEARCH_FAILED))?.map_err(|error| error.0)?;
        Ok(cache.put(key, found))
    }
}

/// Every further name an entry lists for itself.
fn further(entry: &Value) -> Vec<&str> {
    let named = |entry: &&Value| matches!(entry["key"].as_str(), Some("简体中文名" | "中文名" | "别名"));
    let mut names = entry["name_cn"].as_str().into_iter().collect::<Vec<_>>();
    for entry in rows(&entry["infobox"]).filter(named) {
        names.extend(entry["value"].as_str());
        names.extend(rows(&entry["value"]).filter_map(|name| name["v"].as_str()));
    }
    names.retain(|name| !name.trim().is_empty());
    names
}
fn chinese(entry: &Value) -> Option<String> {
    let names = further(entry);
    let name = rows(&entry["infobox"]).find(|e| e["key"] == "简体中文名").and_then(|e| e["value"].as_str());
    let name = entry["name_cn"].as_str().filter(|n| !n.is_empty()).or(name);
    name.filter(|name| names.contains(name) && entry["name"] != **name).map(str::to_owned)
}

pub(in crate::finder) async fn search(
    a: &App,
    vndb: &Vndb,
    bangumi: &Bangumi,
    words: &str,
    page: u32,
) -> R<Value> {
    let limited = bangumi.account.is_none();
    let done = |mut answer: Value| {
        answer["limited"] = json!(limited);
        answer
    };
    let Some(wanted) = Wanted::new(words) else { return Ok(done(answer(a, "bangumi", Vec::new(), None))) };
    let cache = &a.finder.online;
    let (subjects, characters, persons) = tokio::join!(
        bangumi.ask(cache, "subjects", words, page),
        bangumi.ask(cache, "characters", words, page),
        bangumi.ask(cache, "persons", words, page),
    );
    let mut failed =
        [&subjects, &characters, &persons].into_iter().find_map(|part| part.as_ref().err().cloned());
    if let (Some(error), Err(_), Err(_), Err(_)) = (&failed, &subjects, &characters, &persons) {
        return Err(ApiError(error.clone()));
    }
    let more = [&subjects, &characters, &persons]
        .iter()
        .any(|answer| answer.as_ref().is_ok_and(|a| rows(a).count() == ASKED));
    // Only what has one of the words' names; its search readily returns others.
    let fitting = |part: &Result<Arc<Value>, String>| {
        let mut scratch = Scratch::default();
        let mut fits = |entry: &&Value| {
            let names = entry["name"].as_str().into_iter().chain(further(entry));
            names.map(|name| wanted.score(&Key::new(name), &mut scratch)).max().unwrap_or(0) > 0
        };
        let part = part.as_deref().unwrap_or(&Value::Null);
        rows(part).filter(&mut fits).cloned().collect::<Vec<_>>()
    };
    let games = fitting(&subjects)
        .into_iter()
        .filter_map(|entry| Some((serde_json::from_value::<Subject>(entry.clone()).ok()?, entry)))
        .collect::<Vec<_>>();
    let characters = fitting(&characters);
    let persons = fitting(&persons);

    let known = {
        let c = a.db.read();
        let own = |(subject, entry): &(Subject, Value)| -> R<Page> {
            if let Some(work) = own(&c, subject.id)? {
                return Ok(Page::Own(work));
            }
            Ok(vndb_page(entry, 'v').map_or(Page::Unknown, Page::Named))
        };
        games.iter().map(own).collect::<R<Vec<_>>>()?
    };
    // The pages on VNDB, for those that name one and those that may have one.
    let mut any = vec![json!("or")];
    for (page, (subject, _)) in known.iter().zip(&games) {
        match page {
            Page::Named(id) => any.push(json!(["id", "=", id])),
            Page::Unknown if !subject.name.trim().is_empty() => {
                any.push(json!(["search", "=", subject.name]))
            }
            _ => {}
        }
    }
    let mut pages = Vec::new();
    if any.len() > 1 {
        let filters = if any.len() == 2 { any.remove(1) } else { json!(any) };
        let body = json!({"filters":filters,"fields":super::vndb::WORK,"results":100});
        match vndb.ask(cache, "vn", body).await {
            Ok(answer) => pages.extend(rows(&answer["results"]).cloned()),
            // They still open on Bangumi.
            Err(error) => failed = failed.or(Some(error)),
        }
    }
    let (a, words) = (a.clone(), words.to_owned());
    let answer = crate::off_thread(move || {
        let c = a.db.read();
        let Some(mut shelf) = Shelf::new(&a, &c, &words)? else {
            return Ok(answer(&a, "bangumi", Vec::new(), failed));
        };
        let mut works = Vec::new();
        for ((subject, entry), page) in games.iter().zip(known) {
            works.push(work(&mut shelf, subject, entry, page, &pages)?);
        }
        let mut people = [Kind::Person, Kind::Company].map(|kind| (kind, Vec::new()));
        for person in &persons {
            // 1 is an individual; companies and groups are studios here.
            let (kind, items) = &mut people[usize::from(person["type"] != 1)];
            items.push(entity(&mut shelf, *kind, person)?);
        }
        let mut figures = Vec::new();
        for character in &characters {
            figures.push(entity(&mut shelf, Kind::Character, character)?);
        }
        let mut groups = vec![Group { kind: None, more: false, items: works }];
        groups.extend(people.map(|(kind, items)| Group { kind: Some(kind), more: false, items }));
        groups.push(Group { kind: Some(Kind::Character), more: false, items: figures });
        Ok(answer(&a, "bangumi", groups, failed))
    });
    let mut result = done(answer.await?);
    if more {
        result["next"] = json!(page + 1);
    }
    Ok(result)
}

enum Page {
    /// A work of the collection is known to be this one.
    Own(String),
    /// The entry itself says which page on VNDB is the same.
    Named(String),
    Unknown,
}
fn own(c: &Connection, subject: i64) -> R<Option<String>> {
    Ok(c.prepare_cached("SELECT w.id FROM works w WHERE w.merged_into IS NULL AND (w.id=(SELECT work_id FROM bangumi_links WHERE subject_id=?1 AND NOT hidden) OR w.id IN (SELECT substr(key,15) FROM settings WHERE key>='bangumi.title.' AND key<'bangumi.title/' AND json_valid(value) AND json_extract(value,'$.subject')=?1)) LIMIT 1")?.query_row([subject], |r| r.get(0)).optional()?)
}
fn work(shelf: &mut Shelf, subject: &Subject, entry: &Value, page: Page, pages: &[Value]) -> R<(u32, Value)> {
    let names = further(entry);
    let vndb = match &page {
        Page::Named(id) => Some(id.clone()),
        Page::Unknown => match crate::bangumi::decide(subject, pages, &|_| false) {
            Decision::Link(id) => Some(id),
            _ => None,
        },
        Page::Own(_) => None,
    };
    let row = vndb.and_then(|id| pages.iter().find(|row| row["id"] == *id));
    let (score, mut item) = match row.map(|row| shelf.work(row, &names)).transpose()?.flatten() {
        Some(found) => found,
        None => {
            let (score, matched) = shelf.best(&[&entry["name"]], names);
            let owned = match &page {
                Page::Own(work) => json!(crate::work_catalog::one(shelf.c, work)?),
                _ => Value::Null,
            };
            let cover = Some(subject.cover()).filter(|url| !url.is_empty());
            // What Bangumi marks as adult is treated like VNDB's explicit pictures.
            let sexual = if entry["nsfw"] == true { 2 } else { 0 };
            let image = cover.map(|url| json!({"url":url,"sexual":sexual,"violence":0}));
            (
                score,
                json!({"vndb_id":owned["vndb_id"],"title":subject.name,"alttitle":null,"released":subject.date,"image":image,"developers":null,"matched":matched,"owned":owned}),
            )
        }
    };
    if item["matched"].is_null() {
        // The Chinese title is what Bangumi is asked for.
        item["matched"] = json!(chinese(entry));
    }
    item["bangumi_id"] = json!(subject.id);
    item["page"] = json!(format!("https://bgm.tv/subject/{}", subject.id));
    Ok((score, item))
}
/// Someone Bangumi knows, with their page on VNDB when it is certain.
fn entity(shelf: &mut Shelf, kind: Kind, entry: &Value) -> R<(u32, Value)> {
    let remote = entry["id"].as_i64().unwrap_or(0);
    let (prefix, there) = match kind {
        Kind::Person => ('s', "person"),
        Kind::Company => ('p', "person"),
        Kind::Character => ('c', "character"),
    };
    let page = format!("https://bgm.tv/{there}/{remote}");
    let id = match vndb_page(entry, prefix) {
        Some(id) => Some(id),
        None => paired(shelf.c, there, remote, &page)?.filter(|id| exploration::valid_id(id, prefix)),
    };
    let (score, matched) = shelf.best(&[&entry["name"]], further(entry));
    let matched = matched.or_else(|| chinese(entry));
    let image = picture(&entry["images"]).map(|url| json!({"url":url}));
    let known = id.as_deref().and_then(|id| shelf.entity(id));
    let (name, original) = match known {
        Some(known) => (json!(known.name), json!(known.original)),
        None => (entry["name"].clone(), Value::Null),
    };
    Ok((
        score,
        json!({"id":id,"name":name,"original":original,"image":image,"matched":matched,"works":shelf.works_of(known),"title":null,"alttitle":null,"bangumi_id":remote,"page":page}),
    ))
}
/// Paired for the favourites, or recognised for their photograph.
fn paired(c: &Connection, kind: &str, remote: i64, page: &str) -> R<Option<String>> {
    let linked = c
        .prepare_cached("SELECT entity_id FROM bangumi_entity_links WHERE kind=?1 AND remote_id=?2")?
        .query_row((kind, remote), |r| r.get(0))
        .optional()?;
    if linked.is_some() || kind != "person" {
        return Ok(linked);
    }
    Ok(c.prepare_cached("SELECT substr(key,25) FROM settings WHERE key>='exploration.v1.portrait.' AND key<'exploration.v1.portrait/' AND json_valid(value) AND json_extract(value,'$.source')=?1 LIMIT 1")?.query_row([page], |r| r.get(0)).optional()?)
}
