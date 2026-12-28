//! Collection filtering shared by bounded catalog reads. Keep parity with src/library.ts.
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Filters {
    pub studio: String,
    pub year: String,
    pub language: String,
    pub tag: String,
    pub availability: String,
    pub tags: Vec<String>,
    pub excluded_tags: Vec<String>,
    /// Works need every selected tag instead of any of them. Exclusions are unaffected.
    pub all_tags: bool,
    pub favorites: bool,
    /// What a work's files on disk have to include, all of it: `main`, `patch`, `extra` and the other roles.
    pub kinds: Vec<String>,
    /// What none of its files may be.
    pub without_kinds: Vec<String>,
    /// The month a work joined the collection, as `2026-12`, or `unknown`.
    pub added: String,
    /// Hide works whose only local files are bonus material ("bonus only").
    pub hide_bonus_only: bool,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Query {
    pub filters: Filters,
    pub query: String,
    pub status: String,
    pub sort: String,
    pub title_mode: String,
    pub locale: String,
    /// Minutes ahead of UTC where the question is asked: it decides which month an evening belongs to.
    pub utc_offset: i32,
    /// Works that Core finds by other names, such as who voices them (`finder`). They match besides `query`.
    #[serde(skip_deserializing, skip_serializing_if = "BTreeSet::is_empty")]
    pub also: BTreeSet<String>,
}
impl Default for Query {
    fn default() -> Self {
        Self {
            filters: Filters::default(),
            query: String::new(),
            status: "all".into(),
            sort: "added".into(),
            title_mode: "display".into(),
            locale: "en".into(),
            utc_offset: 0,
            also: BTreeSet::new(),
        }
    }
}
impl Query {
    pub fn validate(&self) -> Result<(), String> {
        if self.query.encode_utf16().count() > 200 || self.locale.len() > 64 {
            return Err(crate::say::COLLECTION_SEARCH_TOO_LONG.into());
        }
        if !["all", "favorite", "none", "backlog", "playing", "completed", "on_hold", "dropped"]
            .contains(&self.status.as_str())
            || !["added", "title", "newest", "oldest", "status_changed", "released", "rating"]
                .contains(&self.sort.as_str())
            || !["display", "original"].contains(&self.title_mode.as_str())
        {
            return Err("Invalid collection view".into());
        }
        let f = &self.filters;
        if !["", "has_resources", "available", "missing", "unverified", "offline", "unknown", "no_resources"]
            .contains(&f.availability.as_str())
        {
            return Err("Invalid availability filter".into());
        }
        if f.kinds.iter().chain(&f.without_kinds).any(|kind| !KINDS.contains(&kind.as_str()))
            || f.kinds.len().max(f.without_kinds.len()) > KINDS.len()
            || !(f.added.is_empty() || f.added == "unknown" || is_month(&f.added))
            || !(-24 * 60..=24 * 60).contains(&self.utc_offset)
        {
            return Err("Invalid collection filter".into());
        }
        if f.tags.len() > 100
            || f.excluded_tags.len() > 100
            || [&f.studio, &f.year, &f.language, &f.tag]
                .into_iter()
                .chain(f.tags.iter())
                .chain(f.excluded_tags.iter())
                .any(|s| s.len() > 1024)
        {
            return Err("Too many or oversized collection filters".into());
        }
        Ok(())
    }
}
#[derive(Default)]
pub struct Entry {
    pub id: String,
    pub title: String,
    pub original: String,
    pub studio: String,
    pub year: String,
    pub tags: Vec<String>,
    pub custom_tags: BTreeSet<String>,
    pub languages: BTreeSet<String>,
    pub states: BTreeSet<String>,
    pub search: String,
    pub status: String,
    pub favorite: bool,
    pub added: i64,
    pub bonus_only: bool,
    pub rating: Option<i64>,
    /// Full release date when it starts with a year (`2004`, `2004-04`, `2004-04-28`), else empty.
    pub released: String,
    /// When the work first got a play status; None for works that had one before schema 54.
    pub status_since: Option<i64>,
    /// When the work joined the collection.
    pub added_at: Option<i64>,
    /// The roles of its files that are indexed.
    pub kinds: BTreeSet<String>,
}
impl Entry {
    pub fn title(&self, mode: &str) -> &str {
        let (first, fallback) =
            if mode == "original" { (&self.original, &self.title) } else { (&self.title, &self.original) };
        if first.is_empty() {
            fallback
        } else {
            first
        }
    }
}
/// The roles a file group can have, in the order people look for them.
pub const KINDS: [&str; 7] = ["main", "patch", "save", "extra", "soundtrack", "drama", "unknown"];
fn is_month(s: &str) -> bool {
    s.len() == 7
        && s.bytes().enumerate().all(|(i, b)| if i == 4 { b == b'-' } else { b.is_ascii_digit() })
        && ("01"..="12").contains(&&s[5..])
}
/// The month a moment falls in, as `2026-12`, for someone so many minutes ahead of UTC.
pub fn month(at: i64, utc_offset: i32) -> String {
    // Days to a civil date, after Howard Hinnant's `civil_from_days`.
    let days = (at + i64::from(utc_offset) * 60).div_euclid(86_400) + 719_468;
    let era = days.div_euclid(146_097);
    let day = days.rem_euclid(146_097);
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let of_year = day - (365 * year + year / 4 - year / 100);
    let shifted = (5 * of_year + 2) / 153;
    let month = if shifted < 10 { shifted + 3 } else { shifted - 9 };
    format!("{:04}-{month:02}", year + era * 400 + i64::from(month <= 2))
}
/// The heading a work stands under when sorted this way: the month it was added, or the year it came out. Empty
/// when that is not known, None for sorts without headings.
pub fn heading(sort: &str, added_at: Option<i64>, released: &str, utc_offset: i32) -> Option<String> {
    match sort {
        "added" => Some(added_at.map(|at| month(at, utc_offset)).unwrap_or_default()),
        "newest" | "oldest" | "released" => Some(released.get(..4).unwrap_or_default().to_owned()),
        _ => None,
    }
}
pub fn normalized(s: &str) -> String {
    if s.is_ascii() {
        return s.trim().to_ascii_lowercase();
    }
    s.nfkc().collect::<String>().trim().to_lowercase()
}
pub fn tag_names(value: &serde_json::Value) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(tags) = value.as_array() {
        for tag in tags {
            if let Some(s) = tag.as_str().or_else(|| tag.get("name").and_then(|v| v.as_str())) {
                let s = s.trim();
                if !s.is_empty() && !out.iter().any(|v| v == s) {
                    out.push(s.to_owned());
                }
            }
        }
    }
    out
}
/// Characters every Unicode version agrees are letters: the bulk of Japanese and Chinese titles.
fn common_letter(c: char) -> bool {
    matches!(c, 'a'..='z' | 'A'..='Z' | 'ぁ'..='ゖ' | 'ァ'..='ヺ' | '\u{4e00}'..='\u{9fff}')
}
fn is_mark(c: char) -> bool {
    c >= '\u{300}' && !common_letter(c) && crate::re!(r"\p{M}").is_match(c.encode_utf8(&mut [0; 4]))
}
fn is_word(c: char) -> bool {
    if c.is_ascii() {
        return c.is_ascii_alphanumeric();
    }
    common_letter(c) || crate::re!(r"[\p{L}\p{N}]").is_match(c.encode_utf8(&mut [0; 4]))
}
/// Katakana folds to hiragana so 「まがるみな」 finds 「マガルミナ」. Keep parity with src/search.ts.
fn hiragana(c: char) -> char {
    match c {
        '\u{30a1}'..='\u{30f6}' => char::from_u32(c as u32 - 0x60).unwrap(),
        _ => c,
    }
}
/// Text as search compares it: compatibility forms, accents, case and kana unified, and everything that is
/// neither a letter nor a number turned into single spaces. Folding pieces and joining them with a space
/// gives the same result as folding the joined text, which lets the collection index reuse folded tags.
pub fn fold(s: &str) -> String {
    // Whole-string lowercasing, because a final sigma depends on its neighbours.
    let lower = if s.is_ascii() {
        s.to_ascii_lowercase()
    } else {
        s.nfkd().filter(|c| !is_mark(*c)).collect::<String>().to_lowercase()
    };
    let mut out = String::with_capacity(lower.len());
    let mut gap = false;
    for c in lower.chars().map(hiragana) {
        if is_word(c) {
            if gap && !out.is_empty() {
                out.push(' ');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out
}
/// Finds words within a small edit distance of one search word.
/// JS uses UTF-16 units, including the length thresholds and transpositions.
pub(crate) struct CloseTo {
    word: Vec<u16>,
    limit: usize,
    other: Vec<u16>,
    rows: [Vec<usize>; 3],
}
impl CloseTo {
    /// None for words too short to be matched loosely.
    pub(crate) fn new(word: &str) -> Option<Self> {
        let word = word.encode_utf16().collect::<Vec<_>>();
        let limit = if word.len() >= 8 { 2 } else { 1 };
        (word.len() >= 4).then(|| Self { word, limit, other: Vec::new(), rows: Default::default() })
    }
    pub(crate) fn matches(&mut self, candidate: &str) -> bool {
        let (a, b, limit) = (&self.word, &mut self.other, self.limit);
        b.clear();
        b.extend(candidate.encode_utf16());
        if a.len().abs_diff(b.len()) > limit {
            return false;
        }
        let [older, previous, row] = &mut self.rows;
        previous.clear();
        previous.extend(0..=b.len());
        older.clone_from(previous);
        for i in 1..=a.len() {
            row.clear();
            row.resize(b.len() + 1, i);
            for j in 1..=b.len() {
                row[j] = (previous[j] + 1)
                    .min(row[j - 1] + 1)
                    .min(previous[j - 1] + usize::from(a[i - 1] != b[j - 1]));
                if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                    row[j] = row[j].min(older[j - 2] + 1);
                }
            }
            if *row.iter().min().unwrap() > limit {
                return false;
            }
            std::mem::swap(older, previous);
            std::mem::swap(previous, row);
        }
        previous[b.len()] <= limit
    }
}
pub fn fuzzy_folded(hay: &str, q: &str) -> bool {
    if q.is_empty() || hay.contains(q) || hay.replace(' ', "").contains(&q.replace(' ', "")) {
        return true;
    }
    q.split(' ').all(|w| {
        hay.contains(w) || CloseTo::new(w).is_some_and(|mut w| hay.split(' ').any(|word| w.matches(word)))
    })
}
fn value_matches<'a>(filter: &str, values: impl IntoIterator<Item = &'a str>) -> bool {
    if filter.is_empty() {
        return true;
    }
    let mut empty = true;
    for value in values {
        empty = false;
        if filter == format!("value:{}", normalized(value)) {
            return true;
        }
    }
    empty && filter == "unknown"
}
/// The definition of the collection filters. Catalog queries decide the same over their index, which tests
/// compare with this.
pub fn matches(e: &Entry, q: &Query, folded_query: &str) -> bool {
    let f = &q.filters;
    if f.hide_bonus_only && e.bonus_only
        || f.favorites && !e.favorite
        || q.status != "all" && if q.status == "favorite" { !e.favorite } else { e.status != q.status }
    {
        return false;
    }
    if !f.kinds.iter().all(|kind| e.kinds.contains(kind))
        || f.without_kinds.iter().any(|kind| e.kinds.contains(kind))
    {
        return false;
    }
    if !f.added.is_empty() {
        let month = e.added_at.map(|at| month(at, q.utc_offset));
        if month.as_deref().unwrap_or("unknown") != f.added {
            return false;
        }
    }
    let tagged = |tag: &str| {
        if tag.starts_with("custom:") {
            e.custom_tags.contains(tag)
        } else {
            value_matches(tag, e.tags.iter().map(String::as_str))
        }
    };
    let excluded = |tag: &String| f.excluded_tags.contains(tag);
    if f.tags.iter().filter(|tag| excluded(tag)).any(|tag| tagged(tag)) {
        return false;
    }
    let included = f.tags.iter().filter(|tag| !excluded(tag)).collect::<Vec<_>>();
    let enough = if f.all_tags {
        included.iter().all(|tag| tagged(tag))
    } else {
        included.is_empty() || included.iter().any(|tag| tagged(tag))
    };
    if !enough {
        return false;
    }
    (fuzzy_folded(&e.search, folded_query) || q.also.contains(&e.id))
        && value_matches(&f.studio, (!e.studio.is_empty()).then_some(e.studio.as_str()))
        && value_matches(&f.year, (!e.year.is_empty()).then_some(e.year.as_str()))
        && value_matches(&f.language, e.languages.iter().map(String::as_str))
        && value_matches(&f.tag, e.tags.iter().map(String::as_str))
        && (f.availability.is_empty() || e.states.contains(&f.availability))
}

#[cfg(test)]
mod tests {
    use super::*;
    /// The definition `fold` must keep matching, as src/search.ts writes it.
    fn fold_with_regexes(s: &str) -> String {
        let marks = crate::re!(r"\p{M}");
        let other = crate::re!(r"[^\p{L}\p{N}]+");
        let decomposed = s.nfkd().collect::<String>();
        let lower =
            marks.replace_all(&decomposed, "").to_lowercase().chars().map(hiragana).collect::<String>();
        other.replace_all(&lower, " ").trim().to_owned()
    }
    #[test]
    fn folding_every_character_matches_the_regex_definition() {
        // Everything up to plane 2; beyond it are more ideographs and tags, which are only sampled.
        let all = (0..0x20000u32).chain((0x20000..=0x10ffff).step_by(97)).filter_map(char::from_u32);
        for block in all.collect::<Vec<_>>().chunks(2048) {
            let text = block.iter().map(|c| format!("a{c}b")).collect::<String>();
            assert_eq!(fold(&text), fold_with_regexes(&text), "block at {:?}", block[0]);
        }
        for text in ["", " ", "ΟΔΥΣΣΕΥΣ ΟΔΟΣ", "İstanbul ß Straße", "が か\u{3099} ｶﾞ", "\u{301}a\u{301}"]
        {
            assert_eq!(fold(text), fold_with_regexes(text), "{text:?}");
        }
    }
    #[test]
    fn folding_pieces_equals_folding_the_joined_text() {
        let pieces = [
            "ΟΔΟΣ",
            "\u{301}Σ",
            "",
            "  ",
            "Ｓｔｅｉｎｓ;Gate",
            "マガルミナ -",
            "\u{3099}か",
            "Café",
            "2 & 3",
        ];
        for a in pieces {
            for b in pieces {
                let joined =
                    [fold(a), fold(b)].into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ");
                assert_eq!(joined, fold(&format!("{a} {b}")), "{a:?} + {b:?}");
            }
        }
    }
    #[test]
    fn fuzzy_search_preserves_accents_width_spacing_transposition_and_short_queries() {
        for (text, q, yes) in [
            ("Café Ｓｔｅｉｎｓ Gate", "cafe steinsgate", true),
            ("Steins Gate", "stiens", true),
            ("Umineko", "uminako", true),
            ("A title", "tix", false),
            ("日本語作品", "日本 語", true),
            ("星空", "", true),
            ("Moon", "noon", true),
            ("Moon", "sun", false),
            ("マガルミナ", "まがるみな", true),
            ("やりなおしクランクイン", "ヤリナオシ", true),
        ] {
            assert_eq!(fuzzy_folded(&fold(text), &fold(q)), yes, "{text} / {q}");
        }
    }
    #[test]
    fn a_moment_belongs_to_the_month_it_is_there() {
        for (at, offset, expected) in [
            (0, 0, "1970-01"),
            (0, -1, "1969-12"),
            (951_782_400, 0, "2000-02"), // 29 February
            (951_868_800, 0, "2000-03"),
            (1_798_761_599, 0, "2026-12"),
            (1_798_761_600, 0, "2027-01"),
            // An evening in December in London is a morning in January in Hong Kong.
            (1_798_740_000, 0, "2026-12"),
            (1_798_740_000, 480, "2027-01"),
            (4_107_542_400, 0, "2100-03"),
        ] {
            assert_eq!(month(at, offset), expected, "{at} {offset}");
        }
        let query = |change: fn(&mut Query)| {
            let mut q = Query::default();
            change(&mut q);
            q.validate().is_ok()
        };
        assert!(query(|q| q.filters.added = "2026-12".into()));
        assert!(query(|q| q.filters.added = "unknown".into()));
        assert!(query(|q| q.filters.kinds = vec!["soundtrack".into()]));
        for bad in ["2026-13", "2026-00", "2026-1", "20261-2", "abcd-ef", "２０２６"] {
            let mut q = Query::default();
            q.filters.added = bad.into();
            assert!(q.validate().is_err(), "{bad}");
        }
        assert!(!query(|q| q.filters.without_kinds = vec!["music".into()]));
        assert!(!query(|q| q.utc_offset = 5000));
    }
    #[test]
    fn tags_union_exclusions_identity_unknown_and_status_intersect() {
        let e = Entry {
            tags: vec!["Drama".into()],
            custom_tags: BTreeSet::from(["custom:one".into()]),
            states: BTreeSet::from(["no_resources".into()]),
            status: "backlog".into(),
            ..Default::default()
        };
        let mut q = Query::default();
        q.filters.tags = vec!["custom:absent".into(), "value:drama".into()];
        assert!(matches(&e, &q, ""));
        q.filters.excluded_tags = vec!["custom:absent".into()];
        assert!(matches(&e, &q, ""));
        q.filters.excluded_tags.push("value:drama".into());
        assert!(!matches(&e, &q, ""));
        q.filters.excluded_tags.clear();
        q.filters.all_tags = true;
        assert!(!matches(&e, &q, "")); // One of the two is absent.
        q.filters.tags = vec!["custom:one".into(), "value:drama".into()];
        assert!(matches(&e, &q, ""));
        q.filters.tags.push("custom:absent".into());
        q.filters.excluded_tags = vec!["custom:absent".into()];
        assert!(matches(&e, &q, "")); // An excluded tag is not one that is needed.
        q.filters.excluded_tags = vec!["custom:absent".into(), "value:drama".into()];
        assert!(!matches(&e, &q, ""));
        q.filters.tags.clear();
        assert!(matches(&e, &q, "")); // Unselected exclusions do nothing.
        q.filters.language = "unknown".into();
        assert!(matches(&e, &q, ""));
        q.filters.language = "value:ja".into();
        assert!(!matches(&e, &q, ""));
        q.filters.language.clear();
        q.status = "favorite".into();
        assert!(!matches(&e, &q, ""));
    }
}
