use super::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Subject {
    pub id: i64,
    pub name: String,
    #[serde(default)]
    pub name_cn: String,
    #[serde(default)]
    pub images: Value,
    #[serde(default)]
    pub date: Option<String>,
    #[serde(default, alias = "short_summary")]
    pub summary: String,
    #[serde(rename = "type", default)]
    pub kind: i64,
    /// What Bangumi's readers give it, and its place among all games. Zero for both when too few have voted. Lists
    /// carry them like this, searches inside `rating`; an odd value must not stop a sync, so neither is checked here.
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub score: Value,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub rank: Value,
    #[serde(default, skip_serializing)]
    pub rating: Value,
}
impl Subject {
    pub fn score(&self) -> Option<f64> {
        [&self.score, &self.rating["score"]].into_iter().find_map(Value::as_f64).filter(|score| *score > 0.0)
    }
    pub fn rank(&self) -> Option<i64> {
        [&self.rank, &self.rating["rank"]].into_iter().find_map(Value::as_i64).filter(|rank| *rank > 0)
    }
    pub fn title(&self) -> &str {
        if self.name_cn.is_empty() {
            &self.name
        } else {
            &self.name_cn
        }
    }
    pub fn cover(&self) -> &str {
        self.images
            .get("large")
            .or_else(|| self.images.get("common"))
            .and_then(Value::as_str)
            .filter(|v| crate::artwork::allowed(v))
            .unwrap_or("")
    }
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Collection {
    pub subject_id: i64,
    pub subject_type: i64,
    #[serde(rename = "type")]
    pub status: i64,
    pub subject: Subject,
}
#[derive(Deserialize)]
struct Page {
    total: usize,
    data: Vec<Collection>,
}
#[derive(Clone, Deserialize, Serialize)]
pub struct User {
    pub id: i64,
    pub username: String,
    #[serde(default)]
    pub nickname: String,
}

/// Someone who took part in works, as Bangumi describes them.
#[derive(Debug, Deserialize)]
pub struct Person {
    pub id: i64,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: i64,
    #[serde(default)]
    pub career: Vec<String>,
    pub gender: Option<String>,
    #[serde(default)]
    pub images: Value,
    #[serde(default)]
    infobox: Value,
}
impl Person {
    /// The further names listed for them. One entry may hold several, set apart by a sign.
    pub fn names(&self) -> Vec<&str> {
        self.infobox
            .as_array()
            .into_iter()
            .flatten()
            .filter(|entry| entry["key"] == "别名")
            .flat_map(|entry| match &entry["value"] {
                Value::String(name) => vec![name.as_str()],
                Value::Array(names) => names.iter().filter_map(|name| name["v"].as_str()).collect(),
                _ => vec![],
            })
            .flat_map(|names| names.split(['＝', '=', '、', '，', ',', '/', '／']))
            .collect()
    }
}

/// Bangumi keeps two lists besides games: characters, and persons, which includes companies.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    Character,
    Person,
}
impl Kind {
    pub const BOTH: [Kind; 2] = [Kind::Character, Kind::Person];
    /// As it stands in the address of its page.
    pub fn name(self) -> &'static str {
        match self {
            Kind::Character => "character",
            Kind::Person => "person",
        }
    }
    pub fn named(name: &str) -> Option<Self> {
        Self::BOTH.into_iter().find(|kind| kind.name() == name)
    }
}
/// A character or person as every list and search gives them.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Figure {
    pub id: i64,
    pub name: String,
    /// For persons: 1 an individual, 2 a company, 3 a group.
    #[serde(rename = "type")]
    pub kind: i64,
    #[serde(default)]
    pub images: Value,
}
/// The picture 400 pixels wide. The query only tells versions apart, and the address changes with it anyway.
pub fn picture(images: &Value) -> Option<String> {
    let url = images["medium"].as_str()?.split('?').next()?.to_owned();
    crate::artwork::allowed(&url).then_some(url)
}
/// A work someone took part in, by its two names.
pub struct Credit {
    pub subject_id: i64,
    pub names: [String; 2],
}

pub struct Client {
    http: reqwest::Client,
    token: String,
    base: String,
}
impl Client {
    pub fn new(token: String) -> Result<Self> {
        Self::at(token, "https://api.bgm.tv".into())
    }
    pub fn public() -> Result<Self> {
        // GALROON_BANGUMI_API points tests at a stand-in, as GALROON_VNDB_API does for VNDB.
        let base = std::env::var("GALROON_BANGUMI_API").ok().filter(|v| !v.is_empty());
        Self::at(String::new(), base.unwrap_or_else(|| "https://api.bgm.tv".into()))
    }
    pub(crate) fn at(token: String, base: String) -> Result<Self> {
        let http = reqwest::Client::builder()
            .user_agent(concat!(
                "llpgf/Galroon/",
                env!("CARGO_PKG_VERSION"),
                " (https://github.com/llpgf/galroon)"
            ))
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(60))
            .build()
            .map_err(|_| Error("Cannot create Bangumi connection".into()))?;
        Ok(Self { http, token, base })
    }
    async fn send(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<reqwest::Response> {
        let mut request = self.http.request(method, format!("{}{path}", self.base));
        if !self.token.is_empty() {
            request = request.bearer_auth(&self.token);
        }
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.map_err(|_| Error(crate::say::BANGUMI_UNREACHABLE.into()))?;
        match response.status().as_u16() {
            200..=299 | 404 => Ok(response),
            401 | 403 => Err(Error(crate::say::BANGUMI_REJECTED.into())),
            429 => Err(Error(crate::say::BANGUMI_RATE_LIMIT.into())),
            code => Err(Error(crate::say::BANGUMI_FAILED.with(&[("status", &code)]))),
        }
    }
    async fn json<T: serde::de::DeserializeOwned>(response: reqwest::Response) -> Result<T> {
        if response.status() == 404 {
            return Err(Error(crate::say::BANGUMI_NOT_FOUND.into()));
        }
        response.json().await.map_err(|_| Error("Bangumi returned an invalid response".into()))
    }
    fn user_segment(user: &str) -> String {
        let mut url = reqwest::Url::parse("https://api.bgm.tv/").unwrap();
        url.path_segments_mut().unwrap().push(user);
        url.path().trim_start_matches('/').to_owned()
    }
    pub async fn me(&self) -> Result<User> {
        Self::json(self.send(reqwest::Method::GET, "/v0/me", None).await?).await
    }
    /// Voice actors whose name resembles this one, most alike first.
    pub async fn voices(&self, name: &str) -> Result<Vec<Person>> {
        #[derive(Deserialize)]
        struct Found {
            data: Option<Vec<Person>>,
        }
        let body = json!({"keyword":name,"filter":{"career":["seiyu"]}});
        let found: Found =
            Self::json(self.send(reqwest::Method::POST, "/v0/search/persons?limit=20", Some(body)).await?)
                .await?;
        Ok(found.data.unwrap_or_default())
    }
    /// Games this search finds, most alike first. Bangumi leaves adult ones out unless the account may see them.
    pub async fn search(&self, title: &str) -> Result<Vec<Subject>> {
        #[derive(Deserialize)]
        struct Found {
            data: Option<Vec<Subject>>,
        }
        let body = json!({"keyword":title,"sort":"match","filter":{"type":[4]}});
        let found: Found =
            Self::json(self.send(reqwest::Method::POST, "/v0/search/subjects?limit=10", Some(body)).await?)
                .await?;
        Ok(found.data.unwrap_or_default())
    }
    /// What a person's search finds among `subjects` (games only), `characters` or `persons`, as Bangumi sends it.
    pub async fn find(&self, what: &str, words: &str, most: usize, offset: usize) -> Result<Value> {
        let mut body = json!({"keyword":words});
        if what == "subjects" {
            body["sort"] = json!("match");
            body["filter"] = json!({"type":[4]});
        }
        let path = format!("/v0/search/{what}?limit={most}&offset={offset}");
        let sent = self.send(reqwest::Method::POST, &path, Some(body)).await;
        let sent = sent.map_err(|error| match error {
            // The others speak of a sync that is retried by itself.
            Error(text) if text != crate::say::BANGUMI_REJECTED.text => {
                Error(crate::say::BANGUMI_SEARCH_FAILED.into())
            }
            rejected => rejected,
        })?;
        let mut found: Value = Self::json(sent).await?;
        Ok(match found["data"].take() {
            Value::Array(data) => data.into(),
            _ => json!([]),
        })
    }
    pub async fn subject(&self, id: i64) -> Result<Subject> {
        let subject: Subject =
            Self::json(self.send(reqwest::Method::GET, &format!("/v0/subjects/{id}"), None).await?).await?;
        if subject.kind != 4 {
            return Err(Error(crate::say::BANGUMI_SUBJECT_INVALID.into()));
        }
        Ok(subject)
    }
    pub async fn collections(&self, user: &str) -> Result<Vec<Collection>> {
        let user = Self::user_segment(user);
        let mut rows = Vec::new();
        loop {
            let page: Page = Self::json(
                self.send(
                    reqwest::Method::GET,
                    &format!("/v0/users/{user}/collections?subject_type=4&limit=100&offset={}", rows.len()),
                    None,
                )
                .await?,
            )
            .await?;
            if page.data.is_empty() {
                if rows.len() < page.total {
                    return Err(Error(crate::say::BANGUMI_CHANGED_PAGING.into()));
                }
                break;
            }
            rows.extend(page.data);
            if rows.len() >= page.total {
                break;
            }
        }
        for row in &rows {
            if !(1..=5).contains(&row.status) {
                return Err(Error("Invalid Bangumi collection status".into()));
            }
            if row.subject_type != 4 || row.subject.id != row.subject_id {
                return Err(Error("Bangumi returned an invalid game collection".into()));
            }
        }
        Ok(rows)
    }
    pub async fn status(&self, user: &str, id: i64) -> Result<Option<i64>> {
        let user = Self::user_segment(user);
        let response =
            self.send(reqwest::Method::GET, &format!("/v0/users/{user}/collections/{id}"), None).await?;
        if response.status() == 404 {
            return Ok(None);
        }
        #[derive(Deserialize)]
        struct Status {
            #[serde(rename = "type")]
            status: i64,
        }
        let value: Status = Self::json(response).await?;
        if !(1..=5).contains(&value.status) {
            return Err(Error("Invalid Bangumi collection status".into()));
        }
        Ok(Some(value.status))
    }
    pub async fn set_status(&self, id: i64, status: i64, exists: bool) -> Result<()> {
        crate::trial::account().map_err(Error)?;
        if !(1..=5).contains(&status) {
            return Err(Error(crate::say::BANGUMI_CANNOT_CLEAR.into()));
        }
        // Only status is patched. Existing ratings, comments, tags and visibility are untouched.
        let body = if exists { json!({"type":status}) } else { json!({"type":status,"private":true}) };
        let method = if exists { reqwest::Method::PATCH } else { reqwest::Method::POST };
        let response = self.send(method, &format!("/v0/users/-/collections/{id}"), Some(body)).await?;
        if !response.status().is_success() {
            return Err(Error(crate::say::BANGUMI_COLLECTION_CHANGED.into()));
        }
        Ok(())
    }
    /// Everything of one kind the user marked as a favourite.
    pub async fn favourites(&self, user: &str, kind: Kind) -> Result<Vec<Figure>> {
        #[derive(Deserialize)]
        struct Page {
            total: usize,
            data: Option<Vec<Figure>>,
        }
        let user = Self::user_segment(user);
        let mut rows: Vec<Figure> = Vec::new();
        loop {
            let path =
                format!("/v0/users/{user}/collections/-/{}s?limit=50&offset={}", kind.name(), rows.len());
            let page: Page = Self::json(self.send(reqwest::Method::GET, &path, None).await?).await?;
            let data = page.data.unwrap_or_default();
            // A list that changes while it is read would look as if something had been removed.
            if data.iter().any(|new| rows.iter().any(|old| old.id == new.id))
                || (data.is_empty() && rows.len() < page.total)
            {
                return Err(Error(crate::say::BANGUMI_CHANGED_PAGING.into()));
            }
            rows.extend(data);
            if rows.len() >= page.total {
                return Ok(rows);
            }
        }
    }
    pub async fn is_favourite(&self, user: &str, kind: Kind, id: i64) -> Result<bool> {
        let user = Self::user_segment(user);
        let path = format!("/v0/users/{user}/collections/-/{}s/{id}", kind.name());
        Ok(self.send(reqwest::Method::GET, &path, None).await?.status() != 404)
    }
    /// False when Bangumi has no such entry.
    pub async fn set_favourite(&self, kind: Kind, id: i64, favourite: bool) -> Result<bool> {
        crate::trial::account().map_err(Error)?;
        let method = if favourite { reqwest::Method::POST } else { reqwest::Method::DELETE };
        let response = self.send(method, &format!("/v0/{}s/{id}/collect", kind.name()), None).await?;
        Ok(response.status() != 404)
    }
    pub async fn figure(&self, kind: Kind, id: i64) -> Result<Figure> {
        Self::json(self.send(reqwest::Method::GET, &format!("/v0/{}s/{id}", kind.name()), None).await?).await
    }
    /// Whoever's name resembles this one, most alike first.
    pub async fn figures(&self, kind: Kind, name: &str) -> Result<Vec<Figure>> {
        #[derive(Deserialize)]
        struct Found {
            data: Option<Vec<Figure>>,
        }
        let path = format!("/v0/search/{}s?limit=20", kind.name());
        let body = json!({"keyword":name});
        let found: Found = Self::json(self.send(reqwest::Method::POST, &path, Some(body)).await?).await?;
        Ok(found.data.unwrap_or_default())
    }
    /// The works a character is in, or that a person made or gave a voice to.
    pub async fn credits(&self, kind: Kind, id: i64) -> Result<Vec<Credit>> {
        #[derive(Deserialize)]
        struct Work {
            id: i64,
            name: String,
            #[serde(default)]
            name_cn: String,
        }
        #[derive(Deserialize)]
        struct Voice {
            subject_id: i64,
            subject_name: String,
            #[serde(default)]
            subject_name_cn: String,
        }
        let list = |what: &str| format!("/v0/{}s/{id}/{what}", kind.name());
        let works: Vec<Work> =
            Self::json(self.send(reqwest::Method::GET, &list("subjects"), None).await?).await?;
        let mut credits: Vec<Credit> =
            works.into_iter().map(|w| Credit { subject_id: w.id, names: [w.name, w.name_cn] }).collect();
        if kind == Kind::Person {
            let voices: Vec<Voice> =
                Self::json(self.send(reqwest::Method::GET, &list("characters"), None).await?).await?;
            credits.extend(
                voices
                    .into_iter()
                    .map(|v| Credit { subject_id: v.subject_id, names: [v.subject_name, v.subject_name_cn] }),
            );
        }
        Ok(credits)
    }
}
