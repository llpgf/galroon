//! Bounded Steam store lookups used to fill a work's empty metadata when VNDB and DLsite have nothing.
//! Read-only public store endpoints; never guesses: callers must confirm the name before using a result.
use serde_json::Value;
use std::{sync::OnceLock, time::Duration};

const DEFAULT_API: &str = "https://store.steampowered.com";
const CDN: &str = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps";
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Hit {
    pub id: u64,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct App {
    pub id: u64,
    pub name: String,
    pub developers: Vec<String>,
    pub released: Option<String>,
    pub description: Option<String>,
    pub tags: Vec<String>,
    /// The store's wide header image; [`portrait`] may find the taller library cover.
    pub header: Option<String>,
}

/// Steam store base URL. `GALROON_STEAM_API` overrides it for deterministic tests (HTTPS or loopback HTTP only).
pub fn api_base() -> Result<String, String> {
    match std::env::var("GALROON_STEAM_API").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        None => Ok(DEFAULT_API.into()),
        Some(raw) => validate_base_url(&raw),
    }
}
pub fn is_default(base: &str) -> bool {
    base == DEFAULT_API
}
pub fn validate_base_url(raw: &str) -> Result<String, String> {
    crate::dlsite::validate_base_url(raw).map_err(|e| e.replace("DLsite", "Steam"))
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(8))
            .user_agent(concat!("Galroon/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("steam http client")
    })
}

async fn get_json(url: reqwest::Url) -> Result<Value, String> {
    let mut response = client().get(url).send().await.map_err(|e| {
        if e.is_timeout() {
            "Steam request timed out".to_string()
        } else {
            "Steam could not be reached".to_string()
        }
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(crate::say::STEAM_FAILED.with(&[("status", &status)]));
    }
    if response.content_length().is_some_and(|n| n > MAX_BODY_BYTES as u64) {
        return Err("Steam response exceeds size limit".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Steam response stream failed".to_string())? {
        if chunk.len() > MAX_BODY_BYTES - body.len() {
            return Err("Steam response exceeds size limit".into());
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| "Steam returned unreadable JSON".to_string())
}

fn text(v: &Value, limit: usize) -> Option<String> {
    v.as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= limit && !s.chars().any(|c| c.is_control() && c != '\n'))
        .map(str::to_owned)
}

/// Store search for `term` (Japanese store names first). Apps only.
pub async fn search_at(base: &str, term: &str) -> Result<Vec<Hit>, String> {
    search_in(base, term, "japanese", "JP").await
}
/// The same with the titles of one language, among what is sold in one country.
pub async fn search_in(base: &str, term: &str, language: &str, country: &str) -> Result<Vec<Hit>, String> {
    let term = term.trim();
    if term.is_empty() || term.len() > 256 {
        return Ok(vec![]);
    }
    let base = validate_base_url(base)?;
    let mut url = reqwest::Url::parse(&format!("{base}/api/storesearch/"))
        .map_err(|_| "Invalid Steam API URL".to_string())?;
    url.query_pairs_mut().append_pair("term", term).append_pair("l", language).append_pair("cc", country);
    Ok(parse_hits(&get_json(url).await?))
}
fn parse_hits(v: &Value) -> Vec<Hit> {
    let mut out: Vec<Hit> = Vec::new();
    for item in v["items"].as_array().into_iter().flatten().take(50) {
        if item["type"].as_str().is_some_and(|t| t != "app") {
            continue;
        }
        let (Some(id), Some(name)) = (item["id"].as_u64(), text(&item["name"], 512)) else {
            continue;
        };
        if !out.iter().any(|h| h.id == id) {
            out.push(Hit { id, name });
        }
    }
    out
}

/// Store details for one app. Only games are accepted, so DLC, soundtracks and tools never fill a work.
pub async fn details_at(base: &str, id: u64) -> Result<Option<App>, String> {
    let base = validate_base_url(base)?;
    let mut url = reqwest::Url::parse(&format!("{base}/api/appdetails"))
        .map_err(|_| "Invalid Steam API URL".to_string())?;
    url.query_pairs_mut().append_pair("appids", &id.to_string()).append_pair("l", "japanese");
    Ok(parse_app(&get_json(url).await?, id))
}
fn parse_app(v: &Value, id: u64) -> Option<App> {
    let entry = &v[id.to_string()];
    if entry["success"] != true {
        return None;
    }
    let data = &entry["data"];
    if data["type"].as_str() != Some("game") {
        return None;
    }
    if data["steam_appid"].as_u64().is_some_and(|got| got != id) {
        return None;
    }
    let name = text(&data["name"], 512)?;
    let developers = data["developers"]
        .as_array()
        .map(|a| a.iter().filter_map(|d| text(d, 256)).take(8).collect())
        .unwrap_or_default();
    let released = if data["release_date"]["coming_soon"] == true {
        None
    } else {
        data["release_date"]["date"].as_str().and_then(parse_date)
    };
    let description = text(&data["short_description"], 8000).map(|s| s.chars().take(4000).collect());
    let tags = data["genres"]
        .as_array()
        .map(|a| a.iter().filter_map(|g| text(&g["description"], 64)).take(20).collect())
        .unwrap_or_default();
    let header = data["header_image"]
        .as_str()
        .map(|u| u.split(['?', '#']).next().unwrap_or("").to_owned())
        .filter(|u| crate::artwork::allowed(u));
    Some(App { id, name, developers, released, description, tags, header })
}

/// `YYYY-MM-DD` from Steam's localized release text ("2019年3月29日", "21 Aug, 2012", "Aug 21, 2012").
/// A month-only date keeps `YYYY-MM`; anything else is dropped rather than guessed.
pub fn parse_date(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let month = |m: &str| {
        ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
            .iter()
            .position(|n| m.to_ascii_lowercase().starts_with(n))
            .map(|i| i as u32 + 1)
    };
    let out = |y: &str, m: u32, d: Option<u32>| -> Option<String> {
        let y: u32 = y.parse().ok()?;
        if !(1970..=2100).contains(&y) || !(1..=12).contains(&m) {
            return None;
        }
        match d {
            Some(d) if (1..=31).contains(&d) => Some(format!("{y:04}-{m:02}-{d:02}")),
            Some(_) => None,
            None => Some(format!("{y:04}-{m:02}")),
        }
    };
    if let Some(c) = crate::re!(r"^(\d{4})\s*年\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*日)?$").captures(raw) {
        return out(&c[1], c[2].parse().ok()?, c.get(3).and_then(|d| d.as_str().parse().ok()));
    }
    if let Some(c) = crate::re!(r"^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$").captures(raw) {
        return out(&c[3], month(&c[2])?, c[1].parse().ok());
    }
    if let Some(c) = crate::re!(r"^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$").captures(raw) {
        return out(&c[3], month(&c[1])?, c[2].parse().ok());
    }
    None
}

/// The wide picture of the store page, which most games have at this address.
pub fn header(id: u64) -> String {
    format!("{CDN}/{id}/header.jpg")
}

/// The tall library cover when the CDN has one, else `None` (the caller keeps the header image).
pub async fn portrait(id: u64) -> Option<String> {
    for name in ["library_600x900_2x.jpg", "library_600x900.jpg"] {
        let url = format!("{CDN}/{id}/{name}");
        if !crate::artwork::allowed(&url) {
            continue;
        }
        if client().head(&url).send().await.is_ok_and(|r| r.status().is_success()) {
            return Some(url);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn dates_are_parsed_only_when_unambiguous() {
        assert_eq!(parse_date("2019年3月29日").as_deref(), Some("2019-03-29"));
        assert_eq!(parse_date("2019年 12月").as_deref(), Some("2019-12"));
        assert_eq!(parse_date("21 Aug, 2012").as_deref(), Some("2012-08-21"));
        assert_eq!(parse_date("Aug 21, 2012").as_deref(), Some("2012-08-21"));
        for bad in ["", "近日登場", "Q3 2026", "2019年13月1日", "32 Aug, 2012", "To be announced"] {
            assert_eq!(parse_date(bad), None, "{bad}");
        }
    }
    #[test]
    fn details_accept_games_only_and_clean_the_header() {
        let id = 1069730;
        let body = json!({"1069730":{"success":true,"data":{"type":"game","steam_appid":id,"name":"Super Naughty Maid 2","developers":["KENZsoft"],"release_date":{"coming_soon":false,"date":"2019年7月19日"},"short_description":"Maid","genres":[{"id":"1","description":"カジュアル"}],"header_image":"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1069730/0123456789abcdef0123456789abcdef01234567/header.jpg?t=1700000000"}}});
        let app = parse_app(&body, id).unwrap();
        assert_eq!(app.developers, vec!["KENZsoft"]);
        assert_eq!(app.released.as_deref(), Some("2019-07-19"));
        assert_eq!(app.tags, vec!["カジュアル"]);
        assert_eq!(app.header.as_deref(),Some("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1069730/0123456789abcdef0123456789abcdef01234567/header.jpg"));
        let mut dlc = body.clone();
        dlc["1069730"]["data"]["type"] = json!("dlc");
        assert!(parse_app(&dlc, id).is_none());
        assert!(parse_app(&json!({"1069730":{"success":false}}), id).is_none());
        let mut other = body.clone();
        other["1069730"]["data"]["steam_appid"] = json!(5);
        assert!(parse_app(&other, id).is_none());
        let mut foreign = body;
        foreign["1069730"]["data"]["header_image"] = json!("https://evil.example/header.jpg");
        assert!(parse_app(&foreign, id).unwrap().header.is_none());
    }
    #[test]
    fn search_keeps_unique_apps() {
        let hits = parse_hits(
            &json!({"total":3,"items":[{"type":"app","id":1,"name":"A"},{"type":"sub","id":2,"name":"B"},{"type":"app","id":1,"name":"A"},{"type":"app","name":"No id"}]}),
        );
        assert_eq!(hits, vec![Hit { id: 1, name: "A".into() }]);
    }
}
