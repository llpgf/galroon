//! What someone likes, read from what they marked: which tags, studios, people and traits are more common among their
//! favourites than in the rest of the collection, and which erotic themes the collection is made of.
use super::{Credits, Facts, Index, StatisticsRequest, Tally, Terms, Work, R};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// A tag or trait, by its name on VNDB.
#[derive(Deserialize)]
struct Term {
    name: Option<String>,
    group: Option<String>,
    #[serde(default)]
    sexual: bool,
}
/// Identity, age where VNDB knows it, and traits.
#[derive(Deserialize)]
struct Character(u32, serde::de::IgnoredAny, Vec<u32>);
#[derive(Deserialize)]
struct Cast {
    characters: Vec<Character>,
    all_characters: Option<Vec<Character>>,
}
type Traits = BTreeMap<u32, BTreeSet<u32>>;
#[derive(Default)]
struct Known {
    tags: HashMap<u32, Term>,
    traits: HashMap<u32, Term>,
    /// By work, or by the character itself for favourites.
    casts: HashMap<String, Vec<Character>>,
    /// The selected scope needs appearances or traits absent from this cache.
    incomplete: HashSet<String>,
    /// Works and characters that VNDB has not been asked about.
    pending: i64,
}
impl Known {
    fn read(c: &Connection, spoilers: bool) -> R<Self> {
        let mut known = Self::default();
        let rows = |prefix: &str, each: &mut dyn FnMut(&str, &str)| -> R<()> {
            let mut statement =
                c.prepare_cached("SELECT substr(key,11),value FROM settings WHERE key>=?1 AND key<?1||'~'")?;
            let mut rows = statement.query([prefix])?;
            while let Some(row) = rows.next()? {
                let text = |at| row.get_ref(at).and_then(|v| v.as_str().map_err(rusqlite::Error::from));
                each(text(0)?, text(1)?);
            }
            Ok(())
        };
        rows("vndb.term.", &mut |id, value| {
            let (Some(kind), Some(Ok(at))) = (id.get(..1), id.get(1..).map(str::parse)) else { return };
            let Ok(term) = serde_json::from_str::<Term>(value) else { return };
            if kind == "g" { &mut known.tags } else { &mut known.traits }.insert(at, term);
        })?;
        rows("vndb.cast.", &mut |id, value| {
            if let Ok(cast) = serde_json::from_str::<Cast>(value) {
                if spoilers && cast.all_characters.is_none() {
                    known.incomplete.insert(id.to_owned());
                }
                let characters =
                    if spoilers { cast.all_characters.unwrap_or(cast.characters) } else { cast.characters };
                known.casts.insert(id.to_owned(), characters);
            }
        })?;
        known.pending = c.prepare_cached("SELECT count(*) FROM (SELECT vndb_id id FROM works WHERE merged_into IS NULL AND vndb_id GLOB 'v[0-9]*' UNION SELECT entity_id FROM entity_favourites WHERE entity_id GLOB 'c[0-9]*') w WHERE NOT EXISTS(SELECT 1 FROM settings s WHERE s.key='vndb.cast.'||w.id)")?.query_row([], |r| r.get(0))?;
        Ok(known)
    }
    fn prefer_pages(&mut self, pages: &crate::collection_profiles::PageTerms) {
        for (id, label) in &pages.labels {
            let at = label.at;
            let terms = if id.starts_with('g') { &mut self.tags } else { &mut self.traits };
            let term = terms.entry(at).or_insert_with(|| Term {
                name: None,
                group: None,
                sexual: crate::translation::terms::erotic_tag(id),
            });
            term.name = Some(label.name.clone());
            if let Some(group) = &label.group {
                term.group = Some(group.clone());
            }
            if let Some(sexual) = label.sexual {
                term.sexual = sexual;
            }
        }
        for cast in self.casts.values_mut() {
            for character in cast {
                if let Some(ids) = pages.traits.get(&character.0) {
                    character.2.clone_from(ids);
                }
            }
        }
        for (work, ids) in &pages.cast {
            let mut original = self
                .casts
                .remove(work)
                .unwrap_or_default()
                .into_iter()
                .map(|ch| (ch.0, ch))
                .collect::<HashMap<_, _>>();
            let cached_all = !self.incomplete.remove(work);
            let cast = ids
                .iter()
                .filter_map(|id| {
                    if !pages.traits.contains_key(id) && (!cached_all || !original.contains_key(id)) {
                        self.incomplete.insert(work.clone());
                    }
                    original.remove(id).or_else(|| {
                        Some(Character(*id, serde::de::IgnoredAny, pages.traits.get(id)?.clone()))
                    })
                })
                .collect();
            self.casts.insert(work.clone(), cast);
        }
    }
    fn trait_name(&self, at: u32) -> String {
        self.traits
            .get(&at)
            .and_then(|t| t.name.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("i{at}"))
    }
    fn group(&self, at: u32) -> &str {
        self.traits.get(&at).and_then(|t| t.group.as_deref()).unwrap_or_default()
    }
}

/// How often something occurs among what is liked, and among everything.
#[derive(Clone, Copy, Default)]
struct Pair {
    liked: usize,
    all: usize,
}
impl Pair {
    fn add(&mut self, liked: bool) {
        self.all += 1;
        self.liked += usize::from(liked);
    }
    /// How far from chance the share among the liked is, in standard deviations: a tag that all of three liked works
    /// have beats one that a single work has, and one that everything has says nothing.
    fn surprise(&self, liked: usize, all: usize) -> f64 {
        let share = self.all as f64 / all.max(1) as f64;
        let expected = liked as f64 * share;
        (self.liked as f64 - expected) / (expected * (1.0 - share) + 0.5).sqrt()
    }
    fn json(&self) -> Value {
        json!({"liked":self.liked,"all":self.all})
    }
}
/// Once is no pattern.
const PATTERN: usize = 2;
fn preferred<K>(
    rows: impl IntoIterator<Item = (K, Pair)>,
    liked: usize,
    all: usize,
    distribution: bool,
) -> Vec<(K, Pair)> {
    if distribution {
        let mut rows = rows.into_iter().filter(|(_, pair)| pair.all > 0).collect::<Vec<_>>();
        rows.sort_by_key(|(_, pair)| std::cmp::Reverse((pair.liked, pair.all)));
        return rows;
    }
    let rows = rows.into_iter().filter(|(_, pair)| pair.liked >= PATTERN);
    let mut rows = rows.map(|(key, pair)| (pair.surprise(liked, all), key, pair)).collect::<Vec<_>>();
    rows.retain(|(surprise, ..)| *surprise > 0.3);
    rows.sort_by(|a, b| b.0.total_cmp(&a.0).then(b.2.liked.cmp(&a.2.liked)));

    rows.into_iter().map(|(_, key, pair)| (key, pair)).collect()
}
fn with(mut row: Value, pair: &Pair) -> Value {
    row["liked"] = json!(pair.liked);
    row["all"] = json!(pair.all);
    row
}

/// The same works, in the same order, for every distribution and its links back to the collection.
pub(super) struct Selection<'a> {
    pub index: &'a Index,
    pub terms: &'a Terms,
    pub works: &'a [&'a Work],
    pub custom: &'a HashMap<String, String>,
    pub options: &'a StatisticsRequest,
}

pub(super) fn read(c: &Connection, facts: &Facts, credits: &Credits, selection: Selection<'_>) -> R<Value> {
    let Selection { index, terms, works, options, .. } = selection;
    let mut known = Known::read(c, options.spoilers)?;
    known.prefer_pages(&credits.pages);
    let liked = |work: &Work| {
        work.favorite || (!options.favorites_only && work.rating.is_some_and(|rating| rating >= 80))
    };
    let count = works.iter().filter(|work| liked(work)).count();
    let full = options.distribution;
    let mut cast = Traits::new();
    let mut linked = 0;
    let mut incomplete = 0;
    let mut unavailable = 0;
    for work in works {
        let Some(public) = facts.public.get(&*work.id) else { continue };
        let Some(id) = public.vndb.as_deref() else { continue };
        linked += 1;
        if public.unavailable && !public.tags_complete {
            unavailable += 1;
        } else if !public.tags_complete || !known.casts.contains_key(id) || known.incomplete.contains(id) {
            incomplete += 1;
        }
        for ch in known.casts.get(id).into_iter().flatten() {
            cast.entry(ch.0).or_default().extend(&ch.2);
        }
    }
    let kinks = kinks(index, terms, facts, &known, works, &liked, &cast);
    let mut likes = json!({
        "works":Pair { liked: count, all: works.len() }.json(),
        "tags":values(&selection, "tag", &liked, count, |w| &w.tag_keys),
        "studios":values(&selection, "studio", &liked, count, |w| w.keys.studio.as_slice()),
        "people":people(credits, works, &liked, full),
        "voices":voices(c, facts, &known, works, full, &cast)?,
        "characters":characters(c, facts, &known, &selection, cast, &credits.pages)?,
    });
    if full {
        likes["titles"] = works
            .iter()
            .map(|work| json!({"id":&*work.id,"title":&*work.title,"original":&*work.original}))
            .collect();
    }
    Ok(json!({"pending":known.pending,"kinks":kinks,"likes":likes,"options":options,
        "coverage":{"linked":linked,"incomplete":incomplete,"unavailable":unavailable}}))
}
/// Count tags per work and traits per distinct character in the same selection.
fn kinks(
    index: &Index,
    terms: &Terms,
    facts: &Facts,
    known: &Known,
    works: &[&Work],
    liked: &dyn Fn(&Work) -> bool,
    cast: &Traits,
) -> Value {
    let mut tags = BTreeMap::<u32, Pair>::new();
    let mut by_id = HashMap::<u32, Vec<usize>>::new();
    let mut by_filter = HashMap::<u32, Vec<usize>>::new();
    let mut tagged = Pair::default();
    let mut groups = BTreeMap::<&str, BTreeMap<u32, usize>>::new();
    for (position, work) in works.iter().enumerate() {
        for key in &work.tag_keys {
            by_filter.entry(*key).or_default().push(position);
        }
        let Some(public) = facts.public.get(&*work.id) else { continue };
        let mut erotic = false;
        for at in public.tags.iter().collect::<BTreeSet<_>>() {
            erotic |= known.tags.get(at).is_some_and(|term| term.sexual);
            tags.entry(*at).or_default().add(liked(work));
            by_id.entry(*at).or_default().push(position);
        }
        if erotic {
            tagged.add(liked(work));
        }
    }
    for traits in cast.values() {
        for &at in traits {
            *groups.entry(known.group(at)).or_default().entry(at).or_default() += 1;
        }
    }
    let mut tags = tags.into_iter().collect::<Vec<_>>();
    tags.sort_by(|a, b| b.1.all.cmp(&a.1.all).then(b.1.liked.cmp(&a.1.liked)));
    // Most of them are a filter of the collection as well.
    let filters = index.labels("tag").into_iter().map(|(value, label)| (label.to_lowercase(), value));
    let filters = filters.collect::<HashMap<_, _>>();
    let (mut erotic, mut other) = (Vec::new(), Vec::new());
    for (at, pair) in tags {
        let term = known.tags.get(&at);
        let id = format!("g{at}");
        let name = term.and_then(|term| term.name.as_deref()).filter(|name| !name.is_empty());
        let value = name.and_then(|label| filters.get(&label.to_lowercase()));
        let rows = if term.is_some_and(|term| term.sexual) { &mut erotic } else { &mut other };
        let mut row = with(json!({"id":id,"label":name.unwrap_or(&id),"value":value}), &pair);
        if term.and_then(|t| t.group.as_deref()).unwrap_or_default().is_empty() {
            row["unclassified"] = json!(true);
        }
        // A local name can be absent, renamed, or attached to different works.
        let matches = &by_id[&at];
        if value.and_then(|key| terms.find(key)).and_then(|key| by_filter.get(&key)) != Some(matches) {
            row["matches"] = matches
                .iter()
                .map(|&pos| {
                    let work = works[pos];
                    json!({"id":&*work.id,"title":&*work.title,"original":&*work.original})
                })
                .collect();
        }
        rows.push(row);
    }
    let groups = groups.into_iter().map(|(group, counts)| {
        let mut rows = counts.into_iter().collect::<Vec<_>>();
        rows.sort_by_key(|(_, all)| std::cmp::Reverse(*all));
        let rows = rows
            .into_iter()
            .map(|(at, all)| json!({"id":format!("i{at}"),"label":known.trait_name(at),"all":all}));
        json!({"group":group,"rows":rows.collect::<Vec<_>>()})
    });
    let characters = cast.values().filter(|traits| !traits.is_empty()).count();
    json!({"works":tagged.json(),"tags":erotic,"other_tags":other,"characters":characters,"groups":groups.collect::<Vec<_>>()})
}
/// Values of a filter that the liked works have more often.
fn values(
    selection: &Selection<'_>,
    facet: &str,
    liked: &dyn Fn(&Work) -> bool,
    count: usize,
    keys: impl Fn(&Work) -> &[u32],
) -> Value {
    let Selection { index, terms, custom, works, options } = *selection;
    let mut pairs = BTreeMap::<u32, Pair>::new();
    for work in works {
        for key in keys(work).iter().collect::<HashSet<_>>() {
            pairs.entry(*key).or_default().add(liked(work));
        }
    }
    let labels = index.labels(facet);
    let rows = preferred(pairs, count, works.len(), options.distribution);
    let rows = rows.iter().filter_map(|(key, pair)| {
        let value = terms.name(*key);
        let label = labels.get(value).copied().or_else(|| custom.get(value).map(String::as_str))?;
        Some(with(json!({"value":value,"label":label}), pair))
    });
    rows.collect()
}
/// People whose work turns up among the favourites more than elsewhere.
fn people(credits: &Credits, works: &[&Work], liked: &dyn Fn(&Work) -> bool, distribution: bool) -> Value {
    let by_id =
        works.iter().enumerate().map(|(i, work)| (&*work.id, (i, liked(work)))).collect::<HashMap<_, _>>();
    let count = by_id.values().filter(|(_, liked)| *liked).count();
    let mut out = serde_json::Map::new();
    for (craft, people) in &credits.crafts {
        let rows = people.iter().map(|person| {
            let mut pair = Pair::default();
            person.works.iter().filter_map(|id| by_id.get(&**id)).for_each(|(_, liked)| pair.add(*liked));
            (person, pair)
        });
        let rows = preferred(rows, count, works.len(), distribution);
        let rows = rows.iter().map(|(person, pair)| {
            let mut row = with(json!({"id":person.id,"label":person.name,"original":person.original}), pair);
            if distribution {
                row["matches"] =
                    person.works.iter().filter_map(|id| by_id.get(&**id)).map(|(i, _)| json!(i)).collect();
            }
            row
        });
        out.insert((*craft).into(), rows.collect());
    }
    out.into()
}
/// Traits that the favourite characters have more often than the characters of these works.
fn characters(
    c: &Connection,
    facts: &Facts,
    known: &Known,
    selection: &Selection<'_>,
    mut all: Traits,
    pages: &crate::collection_profiles::PageTerms,
) -> R<Value> {
    let works = selection.works;
    let distribution = selection.options.distribution;
    let mut favourites = HashSet::new();
    let mut statement = c.prepare_cached(
        "SELECT CAST(substr(entity_id,2) AS INTEGER) FROM entity_favourites WHERE entity_id GLOB 'c[0-9]*'",
    )?;
    for id in statement.query_map([], |r| r.get::<_, u32>(0))? {
        favourites.insert(id?);
    }
    let mut incomplete = 0;
    if works.len() == selection.index.len() {
        // A favourite need not belong to any work in this collection.
        for id in &favourites {
            if all.contains_key(id) {
                continue;
            }
            if let Some(traits) = pages.traits.get(id) {
                all.insert(*id, traits.iter().copied().collect());
                continue;
            }
            let key = format!("c{id}");
            let cached = known.casts.get(&key).and_then(|cast| cast.iter().find(|ch| ch.0 == *id));
            if cached.is_none() || known.incomplete.contains(&key) {
                incomplete += 1;
            }
            if let Some(ch) = cached {
                all.insert(*id, ch.2.iter().copied().collect());
            }
        }
    }
    let mut pairs = BTreeMap::<u32, Pair>::new();
    let mut count = Pair::default();
    for (id, traits) in all.iter().filter(|(_, ids)| !ids.is_empty()) {
        let liked = favourites.contains(id);
        count.add(liked);
        for &at in traits {
            pairs.entry(at).or_default().add(liked);
        }
    }
    // A trait counts characters, while its drill-down lists distinct works.
    let mut matches = HashMap::<u32, Vec<usize>>::new();
    if distribution {
        for (i, work) in works.iter().enumerate() {
            let id = facts.public.get(&*work.id).and_then(|public| public.vndb.as_deref());
            let Some(cast) = id.and_then(|id| known.casts.get(id)) else { continue };
            let traits = cast.iter().flat_map(|ch| &all[&ch.0]).collect::<BTreeSet<_>>();
            for at in traits {
                matches.entry(*at).or_default().push(i);
            }
        }
    }
    let rows = preferred(pairs, count.liked, count.all, distribution).into_iter().map(|(at, pair)| {
        let mut row =
            with(json!({"id":format!("i{at}"),"label":known.trait_name(at),"group":known.group(at)}), &pair);
        if distribution {
            row["matches"] = json!(matches.remove(&at).unwrap_or_default());
        }
        row
    });
    Ok(json!({"characters":count.json(),"marked":favourites.len(),"incomplete":incomplete,
        "traits":rows.collect::<Vec<_>>()}))
}
/// The favourite voices: where they are heard, and what kind of characters they speak.
fn voices(
    c: &Connection,
    facts: &Facts,
    known: &Known,
    works: &[&Work],
    distribution: bool,
    cast: &Traits,
) -> R<Value> {
    let mut heard = HashMap::<u32, (Tally, HashSet<u32>)>::new();
    let mut matches = HashMap::<u32, Vec<usize>>::new();
    for (i, work) in works.iter().enumerate() {
        let Some(public) = facts.public.get(&*work.id) else { continue };
        let mut here = HashSet::new();
        for [person, character] in &public.voices {
            let (tally, characters) = heard.entry(*person).or_default();
            characters.insert(*character);
            if here.insert(*person) {
                tally.add(work, facts);
                if distribution {
                    matches.entry(*person).or_default().push(i);
                }
            }
        }
    }
    let traits_of = |characters: &mut dyn Iterator<Item = &u32>| {
        let mut counts = BTreeMap::<u32, usize>::new();
        for &at in characters.filter_map(|id| cast.get(id)).flatten() {
            *counts.entry(at).or_default() += 1;
        }
        counts
    };
    let everyone = traits_of(&mut cast.keys());
    let cast_size = cast.values().filter(|traits| !traits.is_empty()).count();
    let mut statement = c.prepare_cached(
        "SELECT CAST(substr(entity_id,2) AS INTEGER),data FROM entity_favourites WHERE entity_id GLOB 's[0-9]*'",
    )?;
    let mut rows = Vec::new();
    for row in statement.query_map([], |r| Ok((r.get::<_, u32>(0)?, r.get::<_, String>(1)?)))? {
        let (id, data) = row?;
        let Some((tally, characters)) = heard.get(&id) else { continue };
        let card: Value = serde_json::from_str(&data).unwrap_or_default();
        let mine = traits_of(&mut characters.iter());
        let with_traits =
            characters.iter().filter_map(|id| cast.get(id)).filter(|traits| !traits.is_empty()).count();
        let pairs = mine.into_iter().map(|(at, liked)| (at, Pair { liked, all: everyone[&at] }));
        let traits = preferred(pairs, with_traits, cast_size, distribution);
        let mut value = tally.json();
        value["id"] = json!(format!("s{id}"));
        value["name"] = card["name"].clone();
        value["original"] = card["original"].clone();
        value["characters"] = json!(characters.len());
        value["trait_ids"] = traits.iter().map(|(at, _)| json!(format!("i{at}"))).collect();
        value["trait_groups"] = traits.iter().map(|(at, _)| json!(known.group(*at))).collect();
        value["traits"] = traits.iter().map(|(at, _)| json!(known.trait_name(*at))).collect();
        if distribution {
            value["trait_counts"] = traits.iter().map(|(_, pair)| pair.json()).collect();
            value["with_traits"] = json!(with_traits);
            value["cast_size"] = json!(cast_size);
            value["matches"] = json!(matches.remove(&id).unwrap_or_default());
        }
        rows.push((tally.count, value));
    }
    rows.sort_by_key(|(count, _)| std::cmp::Reverse(*count));
    Ok(rows.into_iter().map(|(_, value)| value).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pattern_beats_a_coincidence_and_what_everything_has() {
        let pair = |liked, all| Pair { liked, all };
        let rows = [
            ("all", pair(10, 100)),
            ("once", pair(1, 1)),
            ("often", pair(8, 20)),
            ("rare", pair(3, 4)),
            ("less", pair(2, 60)),
        ];
        let found = preferred(rows, 10, 100, false).into_iter().map(|(name, _)| name).collect::<Vec<_>>();
        assert_eq!(found, ["often", "rare"]);
    }
}
