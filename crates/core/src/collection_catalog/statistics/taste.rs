//! What someone likes, read from what they marked: which tags, studios, people and traits are more common among their
//! favourites than in the rest of the collection, and which erotic themes the collection is made of.
use super::{Credits, Facts, Index, Tally, Terms, Work, R};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

/// A tag or trait, by its name on VNDB.
#[derive(Deserialize)]
struct Term {
    name: Option<String>,
    group: Option<String>,
    #[serde(default)]
    sexual: bool,
    /// Whether the name speaks of minors. Worked out once: thousands of characters share the same few hundred terms.
    #[serde(skip)]
    young: bool,
}
/// Identity, age where VNDB knows it, and traits.
#[derive(Deserialize)]
struct Character(u32, Option<i64>, Vec<u32>);
#[derive(Deserialize)]
struct Cast {
    #[serde(default)]
    characters: Vec<Character>,
}
#[derive(Default)]
struct Known {
    tags: HashMap<u32, Term>,
    traits: HashMap<u32, Term>,
    /// By work, or by the character itself for favourites.
    casts: HashMap<String, Vec<Character>>,
    /// Works and characters that VNDB has not been asked about.
    pending: i64,
}
impl Known {
    fn read(c: &Connection) -> R<Self> {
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
            let Ok(mut term) = serde_json::from_str::<Term>(value) else { return };
            term.young = term.name.as_deref().is_none_or(young);
            if kind == "g" { &mut known.tags } else { &mut known.traits }.insert(at, term);
        })?;
        rows("vndb.cast.", &mut |id, value| {
            if let Ok(cast) = serde_json::from_str::<Cast>(value) {
                known.casts.insert(id.to_owned(), cast.characters);
            }
        })?;
        known.pending = c.prepare_cached("SELECT count(*) FROM (SELECT vndb_id id FROM works WHERE merged_into IS NULL AND vndb_id GLOB 'v[0-9]*' UNION SELECT entity_id FROM entity_favourites WHERE entity_id GLOB 'c[0-9]*') w WHERE NOT EXISTS(SELECT 1 FROM settings s WHERE s.key='vndb.cast.'||w.id)")?.query_row([], |r| r.get(0))?;
        Ok(known)
    }
    fn trait_names<'a>(&'a self, character: &'a Character) -> impl Iterator<Item = (u32, &'a Term)> {
        character.2.iter().filter_map(|at| Some((*at, self.traits.get(at)?)))
    }
}

fn speaks_of(name: &str, words: &[&str]) -> bool {
    name.split(|c: char| !c.is_alphanumeric()).any(|word| words.contains(&word.to_lowercase().as_str()))
}
/// Names that speak of children. They are left out of everything here, also of the themes someone likes.
pub(crate) fn childlike(name: &str) -> bool {
    const WORDS: &[&str] = &[
        "loli",
        "lolis",
        "lolicon",
        "shota",
        "shotas",
        "shotacon",
        "kid",
        "kids",
        "child",
        "children",
        "childish",
        "teen",
        "teens",
        "teenage",
        "teenager",
        "preteen",
        "infant",
        "infantilism",
        "toddler",
        "baby",
        "underage",
        "minor",
        "minors",
        "kindergarten",
        "elementary",
    ];
    // Tags from Bangumi, and those people write themselves.
    const PARTS: &[&str] = &[
        "萝莉",
        "蘿莉",
        "ロリ",
        "正太",
        "ショタ",
        "幼女",
        "幼児",
        "幼兒",
        "幼儿",
        "幼稚園",
        "幼稚园",
        "未成年",
        "小学",
        "小學",
        "中学",
        "中學",
        "Younger Appearance",
    ];
    speaks_of(name, WORDS) || PARTS.iter().any(|part| name.contains(part))
}
/// Names that say someone is a minor or may well be one, or set a scene among them. The erotic statistics and the traits
/// of characters have no place for these. Checked against every erotic tag and every trait on VNDB in December 2026.
fn young(name: &str) -> bool {
    const WORDS: &[&str] =
        &["school", "schoolgirl", "schoolboy", "student", "students", "pupil", "grader", "classmate"];
    const PARTS: &[&str] =
        &["高校", "高中", "学生", "學生", "女子校生", "制服", "Class President", "Class Vice President"];
    childlike(name) || speaks_of(name, WORDS) || PARTS.iter().any(|part| name.contains(part))
}
/// Known to be of age, and not drawn or described as a child whatever the profile says.
fn grown(known: &Known, character: &Character) -> bool {
    character.1.is_some_and(|age| age >= 18) && !known.trait_names(character).any(|(_, t)| t.young)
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
    most: usize,
) -> Vec<(K, Pair)> {
    let rows = rows.into_iter().filter(|(_, pair)| pair.liked >= PATTERN);
    let mut rows = rows.map(|(key, pair)| (pair.surprise(liked, all), key, pair)).collect::<Vec<_>>();
    rows.retain(|(surprise, ..)| *surprise > 0.3);
    rows.sort_by(|a, b| b.0.total_cmp(&a.0).then(b.2.liked.cmp(&a.2.liked)));
    rows.truncate(most);
    rows.into_iter().map(|(_, key, pair)| (key, pair)).collect()
}
fn with(mut row: Value, pair: &Pair) -> Value {
    row["liked"] = json!(pair.liked);
    row["all"] = json!(pair.all);
    row
}

pub(super) fn read(
    c: &Connection,
    index: &Index,
    terms: &Terms,
    facts: &Facts,
    credits: &Credits,
    works: &[&Work],
) -> R<Value> {
    let known = Known::read(c)?;
    let liked = |work: &Work| work.favorite || work.rating.is_some_and(|rating| rating >= 80);
    let count = works.iter().filter(|work| liked(work)).count();
    let kinks = kinks(index, facts, &known, works, &liked);
    let likes = json!({
        "works":Pair { liked: count, all: works.len() }.json(),
        "tags":values(index, terms, "tag", works, &liked, |w| &w.tag_keys, 12),
        "studios":values(index, terms, "studio", works, &liked, |w| w.keys.studio.as_slice(), 6),
        "people":people(credits, works, &liked),
        "characters":characters(c, facts, &known, works, works.len() == index.len())?,
        "voices":voices(c, facts, &known, works)?,
    });
    Ok(json!({"pending":known.pending,"kinks":kinks,"likes":likes}))
}
/// The erotic tags of the works, and what their grown-up characters are like.
fn kinks(
    index: &Index,
    facts: &Facts,
    known: &Known,
    works: &[&Work],
    liked: &dyn Fn(&Work) -> bool,
) -> Value {
    const TAGS: usize = 16;
    const TRAITS: usize = 8;
    let mut tags = BTreeMap::<u32, Pair>::new();
    let mut tagged = Pair::default();
    let mut groups = BTreeMap::<&str, BTreeMap<u32, usize>>::new();
    let mut seen = HashSet::new();
    for work in works {
        let Some(public) = facts.public.get(&*work.id) else { continue };
        let erotic = public.tags.iter().filter(|at| {
            let term = known.tags.get(at);
            term.is_some_and(|t| t.sexual && !t.young)
        });
        let erotic = erotic.collect::<Vec<_>>();
        if !erotic.is_empty() {
            tagged.add(liked(work));
        }
        for at in erotic {
            tags.entry(*at).or_default().add(liked(work));
        }
        for character in public.vndb.as_deref().and_then(|id| known.casts.get(id)).into_iter().flatten() {
            if !grown(known, character) || !seen.insert(character.0) {
                continue;
            }
            for (at, term) in known.trait_names(character) {
                if let Some(group) = term.group.as_deref() {
                    *groups.entry(group).or_default().entry(at).or_default() += 1;
                }
            }
        }
    }
    let mut tags = tags.into_iter().collect::<Vec<_>>();
    tags.sort_by(|a, b| b.1.all.cmp(&a.1.all).then(b.1.liked.cmp(&a.1.liked)));
    // Most of them are a filter of the collection as well.
    let filters = index.labels("tag").into_iter().map(|(value, label)| (label.to_lowercase(), value));
    let filters = filters.collect::<HashMap<_, _>>();
    let tags = tags.iter().take(TAGS).filter_map(|(at, pair)| {
        let label = known.tags[at].name.as_deref()?;
        let value = filters.get(&label.to_lowercase());
        Some(with(json!({"id":format!("g{at}"),"label":label,"value":value}), pair))
    });
    const GROUPS: [&str; 6] =
        ["Body", "Clothes", "Personality", "Hair", "Engages in (Sexual)", "Subject of (Sexual)"];
    let groups = GROUPS.iter().filter_map(|group| {
        let mut rows = groups.get(group)?.iter().collect::<Vec<_>>();
        rows.sort_by(|a, b| b.1.cmp(a.1));
        let rows = rows.into_iter().take(TRAITS);
        let rows =
            rows.map(|(at, all)| json!({"id":format!("i{at}"),"label":known.traits[at].name,"all":all}));
        Some(json!({"group":group,"rows":rows.collect::<Vec<_>>()}))
    });
    json!({"works":tagged.json(),"tags":tags.collect::<Vec<_>>(),"characters":seen.len(),"groups":groups.collect::<Vec<_>>()})
}
/// Values of a filter that the liked works have more often.
fn values(
    index: &Index,
    terms: &Terms,
    facet: &str,
    works: &[&Work],
    liked: &dyn Fn(&Work) -> bool,
    keys: impl Fn(&Work) -> &[u32],
    most: usize,
) -> Value {
    let mut pairs = BTreeMap::<u32, Pair>::new();
    for work in works {
        for key in keys(work).iter().collect::<HashSet<_>>() {
            pairs.entry(*key).or_default().add(liked(work));
        }
    }
    let count = works.iter().filter(|work| liked(work)).count();
    let labels = index.labels(facet);
    let rows = preferred(pairs, count, works.len(), most);
    let rows = rows.iter().filter_map(|(key, pair)| {
        let value = terms.name(*key);
        let label = labels.get(value)?;
        (facet != "tag" || !childlike(label)).then(|| with(json!({"value":value,"label":label}), pair))
    });
    rows.collect()
}
/// People whose work turns up among the favourites more than elsewhere.
fn people(credits: &Credits, works: &[&Work], liked: &dyn Fn(&Work) -> bool) -> Value {
    const EACH: usize = 5;
    let by_id = works.iter().map(|work| (&*work.id, liked(work))).collect::<HashMap<_, _>>();
    let count = by_id.values().filter(|liked| **liked).count();
    let mut out = serde_json::Map::new();
    for (craft, people) in &credits.crafts {
        let rows = people.iter().map(|person| {
            let mut pair = Pair::default();
            person.works.iter().filter_map(|id| by_id.get(&**id)).for_each(|liked| pair.add(*liked));
            (person, pair)
        });
        let rows = preferred(rows, count, works.len(), EACH);
        let rows = rows.iter().map(|(person, pair)| {
            with(json!({"id":person.id,"label":person.name,"original":person.original}), pair)
        });
        out.insert((*craft).into(), rows.collect());
    }
    out.into()
}
/// What a person can like about a character without it being about sex. Bodies are left to the erotic part, which only
/// counts adults.
fn harmless(term: &Term) -> bool {
    !term.sexual
        && !term.young
        && matches!(
            term.group.as_deref(),
            Some("Hair" | "Eyes" | "Clothes" | "Personality" | "Role" | "Engages in")
        )
}
/// Traits that the favourite characters have more often than the characters of these works.
fn characters(c: &Connection, facts: &Facts, known: &Known, works: &[&Work], whole: bool) -> R<Value> {
    let mut favourites = HashSet::new();
    let mut statement = c.prepare_cached(
        "SELECT CAST(substr(entity_id,2) AS INTEGER) FROM entity_favourites WHERE entity_id GLOB 'c[0-9]*'",
    )?;
    for id in statement.query_map([], |r| r.get::<_, u32>(0))? {
        favourites.insert(id?);
    }
    let mut all = HashMap::<u32, &Character>::new();
    for work in works {
        let id = facts.public.get(&*work.id).and_then(|public| public.vndb.as_deref());
        for character in id.and_then(|id| known.casts.get(id)).into_iter().flatten() {
            all.insert(character.0, character);
        }
    }
    // Under a filter the others have nothing to do with the works on the page.
    if whole {
        for character in favourites.iter().filter_map(|id| known.casts.get(&format!("c{id}"))).flatten() {
            all.entry(character.0).or_insert(character);
        }
    }
    let mut pairs = BTreeMap::<u32, Pair>::new();
    let mut count = Pair::default();
    for character in all.values().filter(|character| !character.2.is_empty()) {
        let liked = favourites.contains(&character.0);
        count.add(liked);
        for (at, _) in known.trait_names(character).filter(|(_, term)| harmless(term)) {
            pairs.entry(at).or_default().add(liked);
        }
    }
    let rows = preferred(pairs, count.liked, count.all, 14).into_iter().map(|(at, pair)| {
        let term = &known.traits[&at];
        with(json!({"id":format!("i{at}"),"label":term.name,"group":term.group}), &pair)
    });
    Ok(json!({"characters":count.json(),"marked":favourites.len(),"traits":rows.collect::<Vec<_>>()}))
}
/// The favourite voices: where they are heard, and what kind of characters they speak.
fn voices(c: &Connection, facts: &Facts, known: &Known, works: &[&Work]) -> R<Value> {
    const VOICES: usize = 12;
    const TRAITS: usize = 4;
    let mut heard = HashMap::<u32, (Tally, HashSet<u32>)>::new();
    let mut cast = HashMap::<u32, &Character>::new();
    for work in works {
        let Some(public) = facts.public.get(&*work.id) else { continue };
        let mut here = HashSet::new();
        for [person, character] in &public.voices {
            let (tally, characters) = heard.entry(*person).or_default();
            characters.insert(*character);
            if here.insert(*person) {
                tally.add(work, facts);
            }
        }
        for character in public.vndb.as_deref().and_then(|id| known.casts.get(id)).into_iter().flatten() {
            cast.insert(character.0, character);
        }
    }
    let traits_of = |characters: &mut dyn Iterator<Item = &u32>| {
        let mut counts = BTreeMap::<u32, usize>::new();
        for character in characters.filter_map(|id| cast.get(id)) {
            let traits = known.trait_names(character);
            let telling = traits
                .filter(|(_, t)| harmless(t) && matches!(t.group.as_deref(), Some("Personality" | "Role")));
            telling.for_each(|(at, _)| *counts.entry(at).or_default() += 1);
        }
        counts
    };
    let everyone = traits_of(&mut cast.keys());
    let mut statement = c.prepare_cached(
        "SELECT CAST(substr(entity_id,2) AS INTEGER),data FROM entity_favourites WHERE entity_id GLOB 's[0-9]*'",
    )?;
    let mut rows = Vec::new();
    for row in statement.query_map([], |r| Ok((r.get::<_, u32>(0)?, r.get::<_, String>(1)?)))? {
        let (id, data) = row?;
        let Some((tally, characters)) = heard.get(&id) else { continue };
        let card: Value = serde_json::from_str(&data).unwrap_or_default();
        let mine = traits_of(&mut characters.iter());
        let pairs = mine.into_iter().map(|(at, liked)| (at, Pair { liked, all: everyone[&at] }));
        let traits = preferred(pairs, characters.len(), cast.len(), TRAITS);
        let mut value = tally.json();
        value["id"] = json!(format!("s{id}"));
        value["name"] = card["name"].clone();
        value["original"] = card["original"].clone();
        value["characters"] = json!(characters.len());
        value["trait_ids"] = traits.iter().map(|(at, _)| json!(format!("i{at}"))).collect();
        value["traits"] = traits.iter().map(|(at, _)| json!(known.traits[at].name)).collect();
        rows.push((tally.count, value));
    }
    rows.sort_by_key(|(count, _)| std::cmp::Reverse(*count));
    Ok(rows.into_iter().take(VOICES).map(|(_, value)| value).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_said_of_minors_is_recognised() {
        for name in [
            "Loli Heroine",
            "Kid",
            "Teen",
            "Sex with Children",
            "Sexual Child Abuse",
            "Straight Shotacon",
            "ロリ",
            "中学生",
            "Paraphilic Infantilism",
            "Younger Appearance",
            "Kindergarten Uniform",
            "幼女",
        ] {
            assert!(childlike(name) && young(name), "{name}");
        }
        // Ordinary themes of a story, but nothing to build erotic statistics on.
        for name in [
            "School Life",
            "High School Student",
            "Student Council",
            "Sex at School",
            "Sixth Grader",
            "Classmate",
            "Class President",
        ] {
            assert!(!childlike(name) && young(name), "{name}");
        }
        for name in [
            "Gothic Lolita",
            "Childbirth",
            "Young-adult",
            "Outdoor Sex",
            "Kidnapping",
            "幼馴染",
            "High-class Prostitute",
        ] {
            assert!(!young(name), "{name}");
        }
    }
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
        let found = preferred(rows, 10, 100, 9).into_iter().map(|(name, _)| name).collect::<Vec<_>>();
        assert_eq!(found, ["often", "rare"]);
    }
}
