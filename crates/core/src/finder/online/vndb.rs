//! VNDB: up to four requests a search, ahead of everything that is downloaded in the background.
use super::*;

/// More than are shown: names of one person and hidden characters are taken out here.
const ASKED: usize = 20;
/// For a turn, when others have used up what VNDB allows in five minutes.
const PATIENCE: Duration = Duration::from_secs(20);

pub(super) const WORK: &str = "title,alttitle,titles.title,aliases,released,image.url,image.sexual,image.violence,developers.id,developers.name,developers.original";
const PERSON: &str = "name,original,ismain,aliases.name,aliases.latin,aliases.ismain";
const CHARACTER: &str = "name,original,aliases,image.url,image.sexual,image.violence,vns.id,vns.title,vns.alttitle,vns.role,vns.spoiler";
const COMPANY: &str = "name,original,aliases";

pub(in crate::finder) struct Vndb {
    pub base: String,
    /// Zero for a stand-in, which has no budget to share.
    pub spacing: Duration,
}
impl Vndb {
    pub(super) async fn ask(&self, cache: &Cache, endpoint: &str, body: Value) -> Result<Arc<Value>, String> {
        let key = format!("vndb/{endpoint}:{body}");
        if let Some(answer) = cache.get(&key) {
            return Ok(answer);
        }
        let live = !self.spacing.is_zero();
        if live && exploration::resting() {
            return Err(say::VNDB_COOLING_DOWN.into());
        }
        let turn = tokio::time::timeout(PATIENCE, crate::vndb_rate::wait(self.spacing));
        turn.await.map_err(|_| String::from(say::VNDB_COOLING_DOWN))?;
        let response = reqwest::Client::new()
            .post(format!("{}/{endpoint}", self.base))
            .timeout(Duration::from_secs(8))
            .json(&body)
            .send()
            .await
            .map_err(|_| String::from(say::VNDB_UNREACHABLE))?;
        let status = response.status();
        // Nothing is left of these words once VNDB has dropped what it does not search by.
        let answer = if status.as_u16() == 400 {
            json!({"results":[],"more":false})
        } else if status.is_success() {
            response.json::<Value>().await.map_err(|_| String::from(say::VNDB_UNREADABLE))?
        } else {
            if live {
                exploration::rest(status.as_u16());
            }
            return Err(say::VNDB_REFUSED.with(&[("status", &status)]));
        };
        if !answer["results"].is_array() {
            return Err(say::VNDB_NO_RESULTS.into());
        }
        Ok(cache.put(key, answer))
    }
    async fn named(
        &self,
        cache: &Cache,
        endpoint: &str,
        fields: &str,
        words: &str,
        page: u32,
    ) -> Result<Arc<Value>, String> {
        let body = json!({"filters":["search","=",words],"fields":fields,"sort":"searchrank","results":ASKED,"page":page});
        self.ask(cache, endpoint, body).await
    }
}

pub(in crate::finder) async fn search(a: &App, vndb: &Vndb, words: &str, page: u32) -> R<Value> {
    if Wanted::new(words).is_none() {
        return Ok(answer(a, "vndb", Vec::new(), None));
    }
    let cache = &a.finder.online;
    // Joined, not spawned: a task of its own would no longer count as something a person waits for.
    let (works, people, characters, companies) = tokio::join!(
        vndb.named(cache, "vn", WORK, words, page),
        vndb.named(cache, "staff", PERSON, words, page),
        vndb.named(cache, "character", CHARACTER, words, page),
        vndb.named(cache, "producer", COMPANY, words, page),
    );
    let mut found = Vec::new();
    let mut failed = None;
    for (kind, part) in [
        (None, works),
        (Some(Kind::Person), people),
        (Some(Kind::Character), characters),
        (Some(Kind::Company), companies),
    ] {
        match part {
            Ok(part) => found.push((kind, part)),
            Err(error) => failed = failed.or(Some(error)),
        }
    }
    if let (Some(error), true) = (&failed, found.is_empty()) {
        return Err(ApiError(error.clone()));
    }
    let (a, words) = (a.clone(), words.to_owned());
    crate::off_thread(move || {
        let c = a.db.read();
        let mut groups = Vec::new();
        if let Some(mut shelf) = Shelf::new(&a, &c, &words)? {
            for (kind, part) in found {
                let mut items = Vec::new();
                match kind {
                    None => {
                        for row in rows(&part["results"]) {
                            items.extend(shelf.work(row, &[])?);
                        }
                    }
                    Some(kind) => items = entities(&mut shelf, kind, &part)?,
                }
                groups.push(Group { kind, more: part["more"] == true, items });
            }
        }
        let more = groups.iter().any(|g| g.more);
        let mut result = answer(&a, "vndb", groups, failed);
        if more {
            result["next"] = json!(page + 1);
        }
        Ok(result)
    })
    .await
}

fn entities(shelf: &mut Shelf, kind: Kind, part: &Value) -> R<Items> {
    let prefix = match kind {
        Kind::Person => 's',
        Kind::Character => 'c',
        Kind::Company => 'p',
    };
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for row in rows(&part["results"]) {
        let Some(id) = row["id"].as_str().filter(|id| exploration::valid_id(id, prefix)) else { continue };
        // Someone found by several names comes once for each.
        if !seen.insert(id) {
            continue;
        }
        let (mut name, mut original) = (row["name"].clone(), row["original"].clone());
        let mut others = rows(&row["aliases"]).filter_map(Value::as_str).collect::<Vec<_>>();
        let mut appearance = Value::Null;
        if kind == Kind::Person {
            // VNDB answers with the name that fits, not with the one the person goes by.
            if let Some(main) = rows(&row["aliases"]).find(|alias| alias["ismain"] == true) {
                (name, original) = match main["latin"].as_str() {
                    Some(latin) => (json!(latin), main["name"].clone()),
                    None => (main["name"].clone(), Value::Null),
                };
            }
            // The original spelling first, which is shown when both fit equally well.
            let every = rows(&row["aliases"]).flat_map(|alias| [&alias["name"], &alias["latin"]]);
            let every = [&row["original"], &row["name"]].into_iter().chain(every);
            others = every.filter_map(Value::as_str).collect();
        }
        if kind == Kind::Character {
            let Some(work) = appears_in(shelf.c, id, row)? else { continue };
            appearance = work;
        }
        let (score, matched) = shelf.best(&[&name, &original], others);
        if let Some(own) = crate::entity_overrides::read(shelf.c, id)?.1.name {
            name = json!(own);
        }
        let known = shelf.entity(id);
        let image = known.and_then(|e| e.image.clone()).unwrap_or(row["image"].clone());
        out.push((score, json!({"id":id,"name":name,"original":original,"image":image,"matched":matched,"works":shelf.works_of(known),"title":appearance["title"],"alttitle":appearance["alttitle"]})));
    }
    Ok(out)
}
/// The work a character matters most in. None when every appearance is a spoiler or hidden here.
fn appears_in(c: &Connection, id: &str, row: &Value) -> R<Option<Value>> {
    let page = json!({"character":row,"works":[]});
    let page = crate::relation_projection::visible_profile_page(c, &page, "character", id, false)?;
    let part = |work: &&Value| match work["role"].as_str() {
        Some("main") => 0,
        Some("primary") => 1,
        Some("side") => 2,
        _ => 3,
    };
    let visible = rows(&page["character"]["vns"]).filter(|work| work["spoiler"] == 0);
    Ok(visible.min_by_key(part).cloned())
}
