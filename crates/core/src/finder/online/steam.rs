//! Steam's store. Its search knows a game only by the title of the asked country, so two are asked; VNDB then says
//! which visual novels the pages belong to.
use super::*;
use crate::steam_links::{app_id, rank};

/// Chinese and western titles, and Japanese ones. Some games are sold in only one of the two.
const STORES: [(&str, &str); 2] = [("schinese", "US"), ("japanese", "JP")];
const BATCH: usize = 20;
async fn hits(
    a: &App,
    base: &str,
    words: &str,
    (language, country): (&str, &str),
) -> Result<Arc<Value>, String> {
    let cache = &a.finder.online;
    let key = format!("steam/{country}:{words}");
    if let Some(answer) = cache.get(&key) {
        return Ok(answer);
    }
    let found = crate::steam::search_in(base, words, language, country)
        .await
        .map_err(|_| String::from(say::STEAM_SEARCH_FAILED))?;
    Ok(cache.put(key, found.iter().map(|hit| json!({"id":hit.id,"name":hit.name})).collect()))
}
pub(in crate::finder) async fn search(a: &App, vndb: &Vndb, base: &str, words: &str) -> R<Value> {
    if Wanted::new(words).is_none() {
        return Ok(answer(a, "steam", Vec::new(), None));
    }
    let (chinese, japanese) = tokio::join!(hits(a, base, words, STORES[0]), hits(a, base, words, STORES[1]));
    let mut failed = [&chinese, &japanese].into_iter().find_map(|part| part.as_ref().err().cloned());
    if let (Some(error), Err(_), Err(_)) = (&failed, &chinese, &japanese) {
        return Err(ApiError(error.clone()));
    }
    let mut found = Vec::<Value>::new();
    for hit in [chinese, japanese].iter().flatten().flat_map(|part| rows(part)) {
        if !found.iter().any(|known| known["id"] == hit["id"]) {
            found.push(hit.clone());
        }
    }

    let mut releases = Vec::new();
    for batch in found.chunks(BATCH) {
        let mut any = vec![json!("or")];
        any.extend(batch.iter().map(|hit| json!(["extlink", "=", ["steam", hit["id"]]])));
        let filters = if any.len() == 2 { any.remove(1) } else { json!(any) };
        let fields =
            format!("official,patch,released,extlinks{{name,id}},vns.rtype,vns{{id,{}}}", super::vndb::WORK);
        for page in 1u32.. {
            let body = json!({"filters":filters,"fields":fields,"results":100,"page":page});
            match vndb.ask(&a.finder.online, "release", body).await {
                Ok(answer) => {
                    releases.extend(rows(&answer["results"]).cloned());
                    if answer["more"] != true {
                        break;
                    }
                }
                Err(error) => {
                    failed = failed.or(Some(error));
                    break;
                }
            }
        }
    }
    let (a, words) = (a.clone(), words.to_owned());
    crate::off_thread(move || {
        let c = a.db.read();
        let mut items = Vec::new();
        if let Some(mut shelf) = Shelf::new(&a, &c, &words)? {
            items = works(&mut shelf, &found, &releases)?;
        }
        Ok(answer(&a, "steam", vec![Group { kind: None, more: false, items }], failed))
    })
    .await
}
fn works(shelf: &mut Shelf, found: &[Value], releases: &[Value]) -> R<Items> {
    let mut works = Vec::<(u32, Value)>::new();
    let mut games = Vec::new();
    for hit in found {
        let (Some(id), Some(name)) = (hit["id"].as_u64(), hit["name"].as_str()) else { continue };
        let of = releases.iter().filter(|r| rows(&r["extlinks"]).any(|link| app_id(link) == Some(id)));
        let of = of.collect::<Vec<_>>();
        let page = format!("https://store.steampowered.com/app/{id}/");
        if of.is_empty() {
            // Not a visual novel VNDB knows. The store puts others among them, so only the name itself counts.
            let (score, _) = shelf.best(&[&hit["name"]], Vec::new());
            if score >= super::super::text::SURE {
                games.push((score, json!({"vndb_id":null,"title":name,"alttitle":null,"released":null,"image":{"url":crate::steam::header(id)},"developers":null,"matched":null,"owned":null,"steam_id":id,"page":page})));
            }
            continue;
        }
        for release in of {
            for row in rows(&release["vns"]) {
                // A trial leads to the work, but is not its page.
                let whole = rank(release, row).is_some();
                if let Some((_, known)) = works.iter_mut().find(|(_, known)| known["vndb_id"] == row["id"]) {
                    if whole && known["steam_id"].is_null() {
                        known["steam_id"] = json!(id);
                        known["page"] = json!(page);
                    }
                    continue;
                }
                let Some((score, mut item)) = shelf.work(row, &[name])? else { continue };
                item["steam_id"] = json!(whole.then_some(id));
                item["page"] = json!(page);
                works.push((score, item));
            }
        }
    }
    works.extend(games);
    Ok(works)
}
