//! What the statistics page shows, for the whole collection or for the part a query selects.
//!
//! Every chart leaves out the filter it sets itself: with 2018 chosen, the years still count all years, and
//! everything else counts 2018. The counts come from the shared index; only file sizes are read each time.
use super::{
    index::{Index, Terms, Work, STATES},
    run_observed, with_names, Request, Reuse, Roots,
};
use crate::{collection_query::Query, finder::Credits, ApiError, App};
use axum::{
    extract::{Query as HttpQuery, State},
    http::HeaderMap,
};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    cmp::Reverse,
    collections::{BTreeMap, HashMap, HashSet},
};

mod taste;

type R<T> = Result<T, ApiError>;

/// Options for the analysis only. The collection query and its members stay unchanged.
#[derive(Default, Deserialize, serde::Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct StatisticsRequest {
    #[serde(skip_serializing)]
    query: Option<String>,
    favorites_only: bool,
    distribution: bool,
    spoilers: bool,
}

/// What is known about a group of works.
#[derive(Clone, Default)]
struct Tally {
    count: usize,
    bytes: i64,
    completed: usize,
    rated: usize,
    points: i64,
    /// How long VNDB's readers took, where they said so, and the part of it that has been played.
    minutes: i64,
    played: i64,
    sites: [Average; 2],
}
/// The public scores of one site, on a scale of 1 to 10.
#[derive(Clone, Default)]
struct Average {
    count: usize,
    points: f64,
}
impl Average {
    fn add(&mut self, score: Option<f64>) {
        if let Some(score) = score {
            self.count += 1;
            self.points += score;
        }
    }
    fn mean(&self) -> Option<f64> {
        (self.count > 0).then(|| self.points / self.count as f64)
    }
}
impl Tally {
    fn add(&mut self, work: &Work, facts: &Facts) {
        self.count += 1;
        self.bytes += facts.bytes(work);
        let completed = facts.completed == Some(work.status);
        self.completed += usize::from(completed);
        if let Some(public) = facts.public.get(&*work.id) {
            let minutes = public.minutes.unwrap_or(0);
            self.minutes += minutes;
            self.played += if completed { minutes } else { 0 };
            for (site, average) in self.sites.iter_mut().enumerate() {
                average.add(public.scores[site]);
            }
        }
        if let Some(rating) = work.rating.filter(|r| *r > 0) {
            self.rated += 1;
            self.points += rating;
        }
    }
    /// On the scale of 1 to 10 that ratings are shown in.
    fn average(&self) -> Option<f64> {
        (self.rated > 0).then(|| self.points as f64 / self.rated as f64 / 10.0)
    }
    fn json(&self) -> Value {
        json!({"count":self.count,"bytes":self.bytes,"completed":self.completed,"rated":self.rated,"average":self.average(),"minutes":self.minutes,"played":self.played,"vndb":self.sites[VNDB].mean(),"bangumi":self.sites[BANGUMI].mean()})
    }
    fn pair(&self) -> Value {
        json!([self.count, self.bytes])
    }
}
/// The sites whose readers' scores are shown, as places in the arrays below.
const VNDB: usize = 0;
const BANGUMI: usize = 1;
const SITES: [&str; 2] = ["vndb", "bangumi"];
/// What VNDB and Bangumi say about one work. Everything here has been fetched before; nothing is asked for now.
#[derive(Default)]
struct Public {
    linked: [bool; 2],
    scores: [Option<f64>; 2],
    minutes: Option<i64>,
    votes: Option<i64>,
    rank: Option<i64>,
    /// VNDB has not been asked yet.
    awaited: bool,
    tags_complete: bool,
    unavailable: bool,
    vndb: Option<String>,
    /// VNDB's own tags by number, and who speaks whom.
    tags: Vec<u32>,
    voices: Vec<[u32; 2]>,
}
/// What `vndb_scores` keeps for a work.
#[derive(Default, Deserialize)]
#[serde(default)]
struct Kept {
    rating: Option<f64>,
    votes: Option<i64>,
    minutes: Option<i64>,
    tags: Option<Vec<u32>>,
    all_tags: Option<Vec<u32>>,
    unavailable: bool,
    voices: Vec<[u32; 2]>,
}
/// Bangumi's part is the snapshot of the person's own list, or what the search for a Chinese title found.
const PUBLIC: &str = "SELECT w.id,nullif(w.vndb_id,''),s.value,l.subject_id IS NOT NULL OR json_extract(t.value,'$.subject') IS NOT NULL,coalesce(CASE WHEN json_valid(r.subject) THEN json_extract(r.subject,'$.score') END,json_extract(t.value,'$.score')),coalesce(CASE WHEN json_valid(r.subject) THEN json_extract(r.subject,'$.rank') END,json_extract(t.value,'$.rank')) FROM works w LEFT JOIN settings s ON s.key='vndb.score.'||w.vndb_id LEFT JOIN bangumi_links l ON l.work_id=w.id LEFT JOIN bangumi_remote r ON r.subject_id=l.subject_id LEFT JOIN settings t ON t.key='bangumi.title.'||w.id WHERE w.merged_into IS NULL";
/// What the index does not know.
#[derive(Default)]
struct Facts {
    completed: Option<u32>,
    unplayed: [Option<u32>; 2],
    /// The files of each work with their sizes. Several works can share a file.
    files: HashMap<String, Vec<(i64, i64)>>,
    public: HashMap<String, Public>,
}
impl Facts {
    fn read(c: &Connection, index: &Index, spoilers: bool, cancelled: &dyn Fn() -> bool) -> R<Self> {
        let mut files = HashMap::<String, Vec<(i64, i64)>>::new();
        let mut statement = c.prepare_cached("SELECT DISTINCT b.work_id,f.rowid,f.size FROM resource_bindings b JOIN resource_files rf ON rf.resource_id=b.resource_id JOIN files f ON f.id=rf.file_id WHERE f.availability<>'missing'")?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            super::check(cancelled)?;
            let id = row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?;
            let file = (row.get(1)?, row.get(2)?);
            match files.get_mut(id) {
                Some(files) => files.push(file),
                None => drop(files.insert(id.to_owned(), vec![file])),
            }
        }
        let mut public = HashMap::new();
        let mut statement = c.prepare_cached(PUBLIC)?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            // Another program's numbers: one that is none is left out.
            let score = |at| row.get::<_, Option<f64>>(at).unwrap_or(None).filter(|score| *score > 0.0);
            let whole = |at| row.get::<_, Option<i64>>(at).unwrap_or(None).filter(|n| *n > 0);
            let vndb: Option<String> = row.get(1)?;
            let value: Option<String> = row.get(2)?;
            let kept = value.and_then(|v| serde_json::from_str::<Kept>(&v).ok());
            let awaited = vndb.is_some() && kept.is_none();
            let kept = kept.unwrap_or_default();
            let some = |n: Option<i64>| n.filter(|n| *n > 0);
            let facts = Public {
                linked: [vndb.is_some(), row.get(3)?],
                scores: [kept.rating.filter(|r| *r > 0.0).map(|rating| rating / 10.0), score(4)],
                minutes: some(kept.minutes),
                votes: some(kept.votes),
                rank: whole(5),
                awaited,
                unavailable: kept.unavailable,
                tags_complete: !kept.unavailable
                    && if spoilers { kept.all_tags.is_some() } else { kept.tags.is_some() },
                vndb,
                tags: if spoilers { kept.all_tags.or(kept.tags) } else { kept.tags }.unwrap_or_default(),
                voices: kept.voices,
            };
            public.insert(row.get(0)?, facts);
        }
        let terms = index.terms();
        let [completed, none, backlog] = ["completed", "none", "backlog"].map(|status| terms.find(status));
        Ok(Self { completed, unplayed: [none, backlog], files, public })
    }
    fn bytes(&self, work: &Work) -> i64 {
        self.files.get(&*work.id).map_or(0, |files| files.iter().map(|(_, size)| size).sum())
    }
    /// Of all these works together, with a shared file counted once.
    fn total(&self, works: &[&Work]) -> i64 {
        let mut seen = HashSet::new();
        let files = works.iter().filter_map(|work| self.files.get(&*work.id)).flatten();
        files.filter(|(file, _)| seen.insert(*file)).map(|(_, size)| size).sum()
    }
}

/// Send every row so sorting and searching use the same population.
fn ranking<K>(rows: impl IntoIterator<Item = (K, Tally)>, row: impl Fn(K, &Tally) -> Value) -> Value {
    let mut rows = rows.into_iter().filter(|(_, t)| t.count > 0).collect::<Vec<_>>();
    rows.sort_by_key(|(_, t)| Reverse(t.count));
    json!({"total":rows.len(),"rows":rows.into_iter().map(|(key,tally)| row(key, &tally)).collect::<Vec<_>>()})
}
/// A ranking of filter values, each with the label the filter menu gives it.
fn values(
    index: &Index,
    terms: &Terms,
    facts: &Facts,
    custom: &HashMap<String, String>,
    facet: &str,
    works: &[&Work],
    keys: impl Fn(&Work) -> &[u32],
) -> Value {
    let mut tallies = HashMap::<u32, Tally>::new();
    for work in works {
        for (at, key) in keys(work).iter().enumerate() {
            // Two spellings of one language are one language.
            if !keys(work)[..at].contains(key) {
                tallies.entry(*key).or_default().add(work, facts);
            }
        }
    }
    let labels = index.labels(facet);
    let named = tallies.into_iter().filter_map(|(key, tally)| {
        let value = terms.name(key);
        Some(((value, labels.get(value).copied().or_else(|| custom.get(value).map(String::as_str))?), tally))
    });
    let mut named = named.collect::<Vec<_>>();
    named.sort_by(|a, b| a.0.cmp(&b.0));
    ranking(named, |(value, label), tally| {
        let mut row = tally.json();
        row["value"] = json!(value);
        row["label"] = json!(label);
        row
    })
}
fn years(index: &Index, terms: &Terms, facts: &Facts, works: &[&Work]) -> Value {
    #[derive(Default)]
    struct Year {
        all: Tally,
        statuses: BTreeMap<u32, Tally>,
        /// January first; works without a month are only in `all`.
        months: [Tally; 12],
    }
    let mut years = BTreeMap::<u32, Year>::new();
    let mut undated = Tally::default();
    for work in works {
        let Some(key) = work.keys.year else {
            undated.add(work, facts);
            continue;
        };
        let year = years.entry(key).or_default();
        year.all.add(work, facts);
        year.statuses.entry(work.status).or_default().add(work, facts);
        let month = work.released.get(5..7).and_then(|m| m.parse::<usize>().ok());
        if let Some(month) = month.and_then(|m| year.months.get_mut(m.wrapping_sub(1))) {
            month.add(work, facts);
        }
    }
    let labels = index.labels("year");
    let mut rows = years
        .into_iter()
        .filter_map(|(key, year)| {
            let value = terms.name(key);
            let mut row = year.all.json();
            row["value"] = json!(value);
            row["label"] = json!(labels.get(value)?);
            row["statuses"] = year
                .statuses
                .iter()
                .map(|(s, t)| (terms.name(*s).to_owned(), t.pair()))
                .collect::<Map<_, _>>()
                .into();
            row["months"] = year.months.iter().map(Tally::pair).collect();
            Some(row)
        })
        .collect::<Vec<_>>();
    rows.sort_by(|a, b| a["label"].as_str().cmp(&b["label"].as_str()));
    // The axis stays as long as the whole collection, so that columns keep their place under any filter.
    let all = labels.values().filter_map(|label| label.parse::<i64>().ok());
    let span = all.fold(None, |span: Option<(i64, i64)>, year| {
        Some(span.map_or((year, year), |(first, last)| (first.min(year), last.max(year))))
    });
    json!({"rows":rows,"undated":undated.json(),"span":span})
}
/// Voices and the main crafts, by how many of these works they had a part in.
fn people(facts: &Facts, credits: &Credits, works: &[&Work]) -> Value {
    let selected = works.iter().map(|work| (&*work.id, *work)).collect::<HashMap<_, _>>();
    let mut out = Map::new();
    for (craft, people) in &credits.crafts {
        let rows = people.iter().map(|person| {
            let mut tally = Tally::default();
            for work in person.works.iter().filter_map(|id| selected.get(&**id)) {
                tally.add(work, facts);
            }
            (person, tally)
        });
        let row = ranking(rows, |person, tally| {
            let mut row = tally.json();
            row["id"] = json!(person.id);
            row["name"] = json!(person.name);
            row["original"] = json!(person.original);
            row
        });
        out.insert((*craft).into(), row);
    }
    out.insert("pending".into(), json!(credits.pending));
    out.into()
}
/// The public scores of the chosen works next to the person's own.
fn sites(c: &Connection, facts: &Facts, works: &[&Work]) -> R<Value> {
    /// Limit only the full work cards in the high-score preview.
    const GEMS: usize = 12;
    const LOVED: f64 = 7.0;
    let known =
        works.iter().filter_map(|work| Some((*work, facts.public.get(&*work.id)?))).collect::<Vec<_>>();
    let mut out = Map::new();
    for (site, name) in SITES.iter().enumerate() {
        let mut ratings = BTreeMap::<String, Tally>::new();
        let mut average = Average::default();
        // Only over works that both have scored; the averages of different works say nothing about taste.
        let (mut mine, mut theirs) = (Average::default(), Average::default());
        for (work, public) in &known {
            let Some(score) = public.scores[site] else { continue };
            average.add(Some(score));
            ratings.entry((score.round() as i64).clamp(1, 10).to_string()).or_default().add(work, facts);
            if let Some(rating) = work.rating.filter(|r| *r > 0) {
                mine.add(Some(rating as f64 / 10.0));
                theirs.add(Some(score));
            }
        }
        let mut gems = known
            .iter()
            .filter(|(work, _)| facts.unplayed.contains(&Some(work.status)))
            .filter_map(|(work, public)| Some((public.scores[site].filter(|s| *s >= LOVED)?, public, *work)))
            .collect::<Vec<_>>();
        gems.sort_by(|a, b| {
            b.0.total_cmp(&a.0).then(b.1.votes.cmp(&a.1.votes)).then(b.2.added.cmp(&a.2.added))
        });
        let mut best = Vec::new();
        for (score, public, work) in gems.into_iter().take(GEMS) {
            let Some(body) = crate::work_catalog::one(c, &work.id)? else { continue };
            best.push(json!({"work":body,"score":score,"votes":public.votes,"rank":public.rank,"minutes":public.minutes}));
        }
        let site = json!({
            "linked":known.iter().filter(|(_, p)| p.linked[site]).count(),
            "scored":average.count,
            "average":average.mean(),
            "ratings":ratings.into_iter().map(|(score, t)| (score, t.pair())).collect::<Map<_, _>>(),
            "shared":{"count":mine.count,"mine":mine.mean(),"theirs":theirs.mean()},
            "unplayed":best,
        });
        out.insert((*name).into(), site);
    }
    // Full lists use compact references. Only the preview above loads complete work records.
    let unplayed = known.iter().filter(|(work, _)| facts.unplayed.contains(&Some(work.status))).map(|(work, public)| {
        json!({"id":work.id,"title":work.title,"original_title":work.original,"vndb":public.scores[VNDB],"bangumi":public.scores[BANGUMI]})
    });
    out.insert("unplayed_all".into(), unplayed.collect());
    let points = known.iter().filter_map(|(work, public)| {
        let rating = work.rating.filter(|r| *r > 0)?;
        let [vndb, bangumi] = public.scores;
        (vndb.is_some() || bangumi.is_some()).then(|| {
            json!({"id":work.id,"title":work.title,"original_title":work.original,"mine":rating as f64 / 10.0,"vndb":vndb,"bangumi":bangumi})
        })
    });
    out.insert("points".into(), points.collect());
    out.insert("pending".into(), json!(known.iter().filter(|(_, p)| p.awaited).count()));
    Ok(out.into())
}
/// The one work at each end of a scale.
fn records(c: &Connection, facts: &Facts, works: &[&Work]) -> R<Value> {
    // A year alone says too little to call a work the first or the latest.
    let dated = || works.iter().filter(|w| w.released.len() >= 7);
    let rating = |w: &Work| w.rating.filter(|r| *r > 0);
    let found = [
        (
            "best",
            works.iter().filter(|w| rating(w).is_some()).max_by_key(|w| (rating(w), w.favorite, w.added)),
        ),
        ("largest", works.iter().filter(|w| facts.bytes(w) > 0).max_by_key(|w| (facts.bytes(w), w.added))),
        ("newest", dated().max_by_key(|w| (&w.released, w.added))),
        ("oldest", dated().min_by_key(|w| (&w.released, w.added))),
    ];
    let mut out = Vec::new();
    for (kind, work) in found {
        let Some(work) = work else { continue };
        let Some(body) = crate::work_catalog::one(c, &work.id)? else { continue };
        out.push(json!({"kind":kind,"work":body,"bytes":facts.bytes(work)}));
    }
    Ok(out.into())
}

fn read(
    c: &Connection,
    roots: &Roots,
    q: &Query,
    credits: &Credits,
    options: &StatisticsRequest,
    reuse: Option<Reuse<'_>>,
    cancelled: &dyn Fn() -> bool,
) -> R<Value> {
    q.validate().map_err(ApiError)?;
    let index = super::index(c, roots, reuse, cancelled)?;
    let mut facts = Facts::read(c, &index, options.spoilers, cancelled)?;
    for work in facts.public.values_mut() {
        if let Some(tags) = work.vndb.as_ref().and_then(|id| credits.pages.tags.get(id)) {
            work.tags.clone_from(tags);
            work.tags_complete = true;
        }
    }
    super::check(cancelled)?;
    let found = index.matching(q);
    // The works a chart counts: as if its own filter were not set.
    let without = |set: bool, clear: &dyn Fn(&mut Query)| {
        if !set {
            return found.clone();
        }
        let mut open = q.clone();
        clear(&mut open);
        index.matching(&open)
    };
    let f = &q.filters;
    let any_status = without(q.status != "all", &|q| q.status = "all".into());
    let any_year = without(!f.year.is_empty(), &|q| q.filters.year.clear());
    let any_studio = without(!f.studio.is_empty(), &|q| q.filters.studio.clear());
    let any_language = without(!f.language.is_empty(), &|q| q.filters.language.clear());
    let any_state = without(!f.availability.is_empty(), &|q| q.filters.availability.clear());

    let mut all = Tally::default();
    let mut ratings = BTreeMap::<String, Tally>::new();
    for work in &found {
        all.add(work, &facts);
        if let Some(rating) = work.rating.filter(|r| *r > 0) {
            ratings.entry(((rating + 5) / 10).clamp(1, 10).to_string()).or_default().add(work, &facts);
        }
    }
    all.bytes = facts.total(&found);
    // Counting the labels reads the terms itself, so that has to be done before they are held here.
    index.facets();
    let terms = index.terms();
    let mut statuses = BTreeMap::<&str, Tally>::new();
    let mut favorites = Tally::default();
    for work in &any_status {
        statuses.entry(terms.name(work.status)).or_default().add(work, &facts);
        if work.favorite {
            favorites.add(work, &facts);
        }
    }
    let mut states = BTreeMap::<&str, Tally>::new();
    for work in &any_state {
        for (bit, state) in STATES.iter().enumerate() {
            if work.states & (1 << bit) != 0 {
                states.entry(state).or_default().add(work, &facts);
            }
        }
    }
    let pairs = |tallies: BTreeMap<&str, Tally>| {
        tallies.into_iter().map(|(key, t)| (key.to_owned(), t.pair())).collect::<Map<_, _>>()
    };
    let custom = c
        .prepare_cached("SELECT 'custom:'||id,name FROM custom_tags WHERE deleted=0")?
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;
    let ranked = |facet, works: &[&Work], keys: fn(&Work) -> &[u32]| {
        values(&index, &terms, &facts, &custom, facet, works, keys)
    };
    let selection =
        taste::Selection { index: &index, terms: &terms, works: &found, custom: &custom, options };
    Ok(json!({
        "library_id":crate::context::library(c)?.id,
        "total":index.len(),
        "found":all.json(),
        "statuses":pairs(statuses),
        "favorites":favorites.pair(),
        "availability":pairs(states),
        "ratings":ratings.into_iter().map(|(score, t)| (score, t.pair())).collect::<Map<_, _>>(),
        "years":years(&index, &terms, &facts, &any_year),
        "studios":ranked("studio", &any_studio, |w| w.keys.studio.as_slice()),
        // A work has many tags, so with one chosen these are the ones it comes with.
        "tags":ranked("tag", &found, |w| &w.tag_keys),
        "languages":ranked("language", &any_language, |w| &w.keys.languages),
        "people":people(&facts, credits, &found),
        "sites":sites(c, &facts, &found)?,
        "taste":taste::read(c, &facts, credits, selection)?,
        "records":records(c, &facts, &found)?,
    }))
}
pub async fn get(
    State(app): State<App>,
    headers: HeaderMap,
    HttpQuery(mut request): HttpQuery<StatisticsRequest>,
) -> crate::Result<Value> {
    crate::auth(&app, &headers)?;
    let status = app.statistics.looked_at();
    let collection = Request { query: request.query.take(), ..Default::default() };
    let query = with_names(&app, collection.query()?).await?;
    let names = app.clone();
    let spoilers = request.spoilers;
    let credits = crate::off_thread(move || crate::finder::credits(&names, spoilers)).await?;
    let (instance, db) = (app.instance_id.clone(), app.db.clone());
    run_observed(app, move |c, roots, cancelled| {
        let reuse = Reuse { instance: &instance, index: Some(db.collection()) };
        let mut data = read(c, roots, &query, &credits, &request, Some(reuse), cancelled)?;
        if let Some(code) = status {
            data["sites"]["vndb_error"] = json!(code);
        }
        Ok(data)
    })
    .await
}

#[cfg(test)]
#[path = "statistics_tests.rs"]
mod tests;
