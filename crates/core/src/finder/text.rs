//! How alike a query and a name are, across scripts and spellings.
//!
//! Names are compared as keys: [`fold`]ed, without spaces, and with every form of a Han character replaced by
//! one of them, so 「樱之诗」 finds 「櫻之詩」 and 「桜之詩」. A second key holds the romanized reading, so
//! 「さとうしの」 and `sato shino` find `Satou Shino`.
use crate::collection_query::fold;
use std::{collections::HashMap, sync::OnceLock};
use unicode_normalization::UnicodeNormalization;

/// At least this alike is what was asked for; anything below is a guess, shown when there is nothing better.
pub(super) const SURE: u32 = 600;
/// At least this alike begins a name, or a word of it.
pub(super) const BEGINS: u32 = 860;
pub(super) const EXACT: u32 = 1000;
const PREFIX: u32 = 900;
const INSIDE: u32 = 780;
const EVERY_WORD: u32 = 700;
const TYPO: u32 = 500;
const ABBREVIATION: u32 = 300;
/// What a reading counts less than the same match in the spelling itself.
const READING: u32 = 15;
/// Sounds in the middle of a word are mostly chance: `kisaku` is in はつゆきさくら.
const SOUNDS_INSIDE: u32 = SURE - 30;

/// Names of one tier fit equally well, whatever their length: 冬馬 means 冬馬 かずさ before a 冬馬 桂 nobody knows.
pub(super) fn tier(score: u32) -> usize {
    [EXACT, PREFIX, BEGINS, INSIDE, EVERY_WORD, TYPO]
        .iter()
        .filter(|least| score + READING >= **least)
        .count()
}

/// Traditional, simplified and Japanese forms: each line is the form that stands for the others, then those.
/// Made from OpenCC's character tables (Apache-2.0, third-party/supplemental/OpenCC-LICENSE.txt).
fn han(c: char) -> char {
    static FORMS: OnceLock<HashMap<char, char>> = OnceLock::new();
    if c < '\u{3400}' {
        return c;
    }
    let forms = FORMS.get_or_init(|| {
        let mut forms = HashMap::new();
        for line in include_str!("han.txt").lines() {
            let mut line = line.chars();
            if let Some(first) = line.next() {
                forms.extend(line.map(|other| (other, first)));
            }
        }
        forms
    });
    forms.get(&c).copied().unwrap_or(c)
}
/// Words as they are compared. The long-vowel mark is left out, as it is typed in many ways.
fn words(s: &str) -> String {
    let folded = fold(s);
    let kept = folded.split(' ').map(|word| word.chars().filter(|c| *c != 'ー').map(han).collect::<String>());
    kept.filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ")
}

/// The same without spaces: what a name has to contain to carry the words.
pub(super) fn plain(s: &str) -> String {
    words(s).replace(' ', "")
}

/// Kana by their Hepburn reading. Small kana follow the syllable they change.
const KANA: &str = "あa いi うu えe おo かka きki くku けke こko がga ぎgi ぐgu げge ごgo さsa しshi すsu せse そso \
ざza じji ずzu ぜze ぞzo たta ちchi つtsu てte とto だda ぢji づzu でde どdo なna にni ぬnu ねne のno はha ひhi \
ふfu へhe ほho ばba びbi ぶbu べbe ぼbo ぱpa ぴpi ぷpu ぺpe ぽpo まma みmi むmu めme もmo やya ゆyu よyo らra りri \
るru れre ろro わwa ゐi ゑe をo んn ゔvu ゕka ゖke";
fn kana(c: char) -> Option<&'static str> {
    static READINGS: OnceLock<HashMap<char, &str>> = OnceLock::new();
    let readings = READINGS.get_or_init(|| {
        KANA.split_whitespace()
            .filter_map(|pair| pair.chars().next().map(|c| (c, &pair[c.len_utf8()..])))
            .collect()
    });
    readings.get(&c).copied()
}
/// The reading of text written in Latin letters and kana only; other scripts do not tell theirs.
fn reading(s: &str) -> Option<String> {
    let mut out = String::new();
    for c in s.nfkc().flat_map(char::to_lowercase) {
        let c = match c {
            '\u{30a1}'..='\u{30f6}' => char::from_u32(c as u32 - 0x60).unwrap(),
            _ => c,
        };
        let small = match c {
            'ゃ' => "a",
            'ゅ' => "u",
            'ょ' => "o",
            'ぁ' => "a",
            'ぃ' => "i",
            'ぅ' => "u",
            'ぇ' => "e",
            'ぉ' => "o",
            _ => "",
        };
        // A doubled consonant is written once by `simplify`, so っ adds nothing.
        if matches!(c, 'っ' | 'ー' | '\'') {
            continue;
        }
        if !small.is_empty() {
            // き + ゃ = kya, し + ゃ = sha, ふ + ぁ = fa.
            let glide = matches!(c, 'ゃ' | 'ゅ' | 'ょ');
            let cut = out.len().saturating_sub(1);
            if out.ends_with(['i', 'u', 'e', 'o']) {
                out.truncate(cut);
            }
            if glide && !out.ends_with("sh") && !out.ends_with("ch") && !out.ends_with('j') {
                out.push('y');
            }
            out.push_str(small);
        } else if let Some(sound) = kana(c) {
            out.push_str(sound);
        } else if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if c.is_alphanumeric() {
            // An accented letter reads as the plain one.
            let plain = c.nfd().next().filter(char::is_ascii_alphanumeric)?;
            out.push(plain);
        } else {
            out.push(' ');
        }
    }
    Some(out.split_whitespace().map(simplify).collect::<Vec<_>>().join(" ")).filter(|s| !s.is_empty())
}
/// One spelling for the ways to romanize a sound: `Satou`, `Satō`, `Sato` and `Satoh`, or `shi` and `si`.
fn simplify(word: &str) -> String {
    let mut s = word.to_owned();
    for (from, to) in [
        ("sh", "sy"),
        ("tch", "ch"),
        ("cch", "ch"),
        ("ch", "ty"),
        ("ts", "t"),
        ("j", "zy"),
        ("dz", "z"),
        ("yy", "y"),
        ("syi", "si"),
        ("tyi", "ti"),
        ("zyi", "zi"),
        ("fu", "hu"),
        ("mb", "nb"),
        ("mp", "np"),
        ("l", "r"),
        ("v", "b"),
        ("ou", "o"),
    ] {
        if s.contains(from) {
            s = s.replace(from, to);
        }
    }
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if !(c.is_ascii_alphabetic() && out.ends_with(c)) {
            out.push(c);
        }
    }
    if out.len() > 3 && out.ends_with("oh") {
        out.pop();
    }
    out
}

/// One spelling of a name.
pub(super) struct Form {
    text: Box<str>,
    /// The same with spaces, when it has several words.
    spaced: Option<Box<str>>,
    /// Which characters occur, folded into 64 bits: tells most hopeless comparisons apart without making them.
    mask: u64,
}
fn mask(s: &str) -> u64 {
    s.chars().fold(0, |mask, c| mask | 1 << ((c as u32).wrapping_mul(0x9e37_79b1) >> 26))
}
impl Form {
    fn new(words: String) -> Self {
        let spaced = words.contains(' ');
        let text = if spaced { words.replace(' ', "") } else { words.clone() };
        Self { mask: mask(&text), text: text.into(), spaced: spaced.then(|| words.into()) }
    }
}
pub(super) struct Key {
    native: Form,
    reading: Option<Form>,
}
impl Key {
    pub(super) fn new(name: &str) -> Self {
        Self { native: Form::new(words(name)), reading: reading(name).map(Form::new) }
    }
}

/// One spelling of what is looked for.
struct Asked {
    text: String,
    chars: Vec<char>,
    words: Vec<String>,
    mask: u64,
    /// How many characters may be wrong, missing or extra.
    typos: usize,
    /// This is how it sounds, not how it is written.
    sounds: bool,
}
impl Asked {
    fn new(words: String, sounds: bool) -> Self {
        let text = words.replace(' ', "");
        let chars = text.chars().collect::<Vec<_>>();
        // A Latin letter says far less than a kana or a Han character.
        let telling = if text.is_ascii() { (chars.len() + 3) / 2 } else { chars.len() };
        let typos = match telling {
            0..=3 => 0,
            4..=5 => 1,
            6..=8 => 2,
            _ => 3,
        };
        let words = words.split(' ').map(str::to_owned).collect();
        Self { mask: mask(&text), text, words, chars, typos, sounds }
    }
    fn score(&self, form: &Form, scratch: &mut Scratch) -> u32 {
        let name = &*form.text;
        if name.is_empty() || self.text.is_empty() {
            return 0;
        }
        let missing = (self.mask & !form.mask).count_ones() as usize;
        if missing > self.typos.max(usize::from(self.chars.len() == 3)) {
            return 0;
        }
        if missing == 0 {
            // A longer part of the name is a better match.
            let part = (60 * self.text.len() / name.len().max(1)).min(60) as u32;
            let starts_word = |part: &str| {
                form.spaced
                    .as_ref()
                    .map_or(name.starts_with(part), |s| s.split(' ').any(|w| w.starts_with(part)))
            };
            if name == self.text {
                return EXACT;
            }
            // One or two letters are how any number of names sound.
            if self.sounds && self.chars.len() < 3 {
                let whole = form.spaced.as_ref().is_some_and(|s| s.split(' ').any(|w| w == self.text));
                return if whole { BEGINS + part / 2 } else { 0 };
            }
            if name.starts_with(&self.text) {
                return PREFIX + part;
            }
            // A letter or two are inside nearly every romanized name.
            let short = self.text.len() < 3 && self.text.is_ascii();
            if starts_word(&self.text) {
                return BEGINS + part / 2;
            }
            if !short && name.contains(&self.text) {
                return if self.sounds { SOUNDS_INSIDE } else { INSIDE + part };
            }
            // `sato shino` is not in `Nishino Masato`.
            let has = |word: &String| {
                let letters = word.bytes().all(|b| b.is_ascii_alphabetic());
                starts_word(word) || !letters && name.contains(word.as_str())
            };
            if self.words.len() > 1 && self.words.iter().all(has) {
                return EVERY_WORD + part;
            }
            if short {
                return 0;
            }
        }
        scratch.name.clear();
        scratch.name.extend(name.chars());
        // Three characters are too few for a typo inside a longer name, but enough for a whole one.
        if self.chars.len() == 3 && scratch.name.len() == 3 && !self.text.is_ascii() {
            let same = self.chars.iter().zip(&scratch.name).filter(|(a, b)| a == b).count();
            return if same == 2 { TYPO - 60 } else { 0 };
        }
        if self.typos > 0 {
            let wrong = distance(&self.chars, scratch, self.typos);
            if wrong <= self.typos {
                let apart = scratch.name.len().abs_diff(self.chars.len()).min(40) as u32;
                return TYPO + 40 - apart - 60 * wrong as u32;
            }
        }
        if missing == 0 && self.chars.len() >= 3 && abbreviates(&self.chars, &scratch.name) {
            return ABBREVIATION + (60 * self.chars.len() / scratch.name.len()).min(60) as u32;
        }
        0
    }
}
#[derive(Default)]
pub(super) struct Scratch {
    name: Vec<char>,
    rows: [Vec<usize>; 3],
}
/// The fewest edits that turn the query into some part of the name. Swapped neighbours are one edit.
fn distance(query: &[char], scratch: &mut Scratch, limit: usize) -> usize {
    let name = &scratch.name;
    let [older, previous, row] = &mut scratch.rows;
    // Starting anywhere in the name is free.
    previous.clear();
    previous.resize(name.len() + 1, 0);
    older.clone_from(previous);
    for i in 1..=query.len() {
        row.clear();
        row.resize(name.len() + 1, i);
        for j in 1..=name.len() {
            row[j] = (previous[j] + 1)
                .min(row[j - 1] + 1)
                .min(previous[j - 1] + usize::from(query[i - 1] != name[j - 1]));
            if i > 1 && j > 1 && query[i - 1] == name[j - 2] && query[i - 2] == name[j - 1] {
                row[j] = row[j].min(older[j - 2] + 1);
            }
        }
        if row.iter().min().is_none_or(|least| *least > limit) {
            return limit + 1;
        }
        std::mem::swap(older, previous);
        std::mem::swap(previous, row);
    }
    previous.iter().min().copied().unwrap_or(limit + 1)
}
/// Whether the query picks characters from the name in order, starting with its first: 「白相簿2」 for 「白色相簿2」.
fn abbreviates(query: &[char], name: &[char]) -> bool {
    if query.first() != name.first() {
        return false;
    }
    let mut at = 0;
    for c in query {
        match name[at..].iter().position(|n| n == c) {
            Some(skipped) => at += skipped + 1,
            None => return false,
        }
    }
    at <= query.len() * 3
}

/// A query, prepared once for all names.
pub(super) struct Wanted {
    native: Asked,
    reading: Option<Asked>,
}
impl Wanted {
    /// None when nothing is left to look for.
    pub(super) fn new(query: &str) -> Option<Self> {
        let native = words(query);
        (!native.is_empty()).then(|| Self {
            native: Asked::new(native, false),
            reading: reading(query).map(|reading| Asked::new(reading, true)),
        })
    }
    /// Long enough to say that someone's works are meant, not just any name that starts like this.
    pub(super) fn telling(&self) -> bool {
        self.native.chars.len() >= if self.native.text.is_ascii() { 3 } else { 2 }
    }
    /// What was typed as [`plain`] text.
    pub(super) fn text(&self) -> &str {
        &self.native.text
    }
    /// 0 for no likeness, up to 1000 for the name itself.
    pub(super) fn score(&self, key: &Key, scratch: &mut Scratch) -> u32 {
        let native = self.native.score(&key.native, scratch);
        if native >= PREFIX {
            return native;
        }
        match (&self.reading, &key.reading) {
            (Some(asked), Some(form)) => native.max(asked.score(form, scratch).saturating_sub(READING)),
            _ => native,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn score(name: &str, query: &str) -> u32 {
        Wanted::new(query).map_or(0, |q| q.score(&Key::new(name), &mut Scratch::default()))
    }
    #[test]
    fn one_name_is_found_in_every_script_and_spelling() {
        for (name, query) in [
            ("佐藤 詩乃", "佐藤詩乃"),
            ("佐藤 詩乃", "佐藤诗乃"),
            ("佐藤 詩乃", "詩乃"),
            ("佐藤 詩乃", "詩乃 佐藤"),
            ("Satou Shino", "さとうしの"),
            ("Satou Shino", "サトウ シノ"),
            ("Satou Shino", "sato shino"),
            ("Satou Shino", "satō"),
            ("Satou Shino", "shino satou"),
            ("Satou Shino", "satoh sino"),
            ("Oohashi Junko", "ohashi"),
            ("Shinjou Mitsuki", "sinjo"),
            ("Ichijou Hikari", "いちじょうひかり"),
            ("Kyouko", "きょうこ"),
            ("Hatsuyuki Sakura", "はつゆきさくら"),
            ("桜の詩", "樱の诗"),
            ("櫻之詩", "桜之詩"),
            ("広瀬 まこと", "廣瀨"),
            ("白色相簿2 幸福的彼端", "白色相簿２"),
            ("白色相簿2 幸福的彼端", "幸福的彼端"),
            ("マガルミナ", "まがるみな"),
            ("WHITE ALBUM2", "white album 2"),
            ("ＷＨＩＴＥ　ＡＬＢＵＭ２", "whitealbum"),
            ("スーパーメカ", "スーパメカ"),
        ] {
            assert!(score(name, query) >= SURE, "{name} / {query}: {}", score(name, query));
        }
    }
    #[test]
    fn typos_and_abbreviations_are_guesses_below_every_sure_match() {
        for (name, query) in [
            ("佐藤 詩乃", "佐藤詩野"),
            ("佐藤 詩乃", "佐藤乃詩"),
            ("サクラノ詩", "サクラノ歌"),
            ("Steins;Gate", "stiens gate"),
            ("白色相簿2 幸福的彼端", "白相簿2"),
            ("Umineko no Naku Koro ni", "uminako"),
            ("はつゆきさくら", "kisaku"),
        ] {
            let found = score(name, query);
            assert!(found > 0 && found < SURE, "{name} / {query}: {found}");
        }
        for (name, query) in [
            ("佐藤 詩乃", "鈴木"),
            ("佐藤 詩乃", "佐藤美"),
            ("Nishino Masato", "satou shino"),
            ("Moon", "sun"),
            ("Kanon", "ai"),
            ("Hikari", "ka"),
            ("Triangle", "ts"),
            ("White like the moon", "type-moon"),
            ("星空", "！？"),
        ] {
            assert_eq!(score(name, query), 0, "{name} / {query}");
        }
    }
    #[test]
    fn closer_names_score_higher() {
        let order = ["Clover", "Clover Garden", "Blue Clover", "Cloverleaf Inn", "Fourclover"];
        assert_eq!(score("Clover", "clover"), EXACT);
        assert!(score(order[1], "clover") > score(order[2], "clover"));
        assert!(score(order[2], "clover") > score(order[4], "clover"));
        assert!(score("遺作", "遺作") > score("遺作 リメイク", "遺作"));
        assert!(score("さくら", "さくら") > score("Sakura", "さくら"));
    }
    #[test]
    fn any_text_can_be_compared() {
        for text in ["", " ", "ー", "っ", "ゃ", "っっa", "\u{3099}", "🎮", "ß", "İ", "々", "ﾊﾟ", "a\u{0}b"]
        {
            for other in ["", "ゃゅょ", "sho", "🎮", "ﾊﾟ", text] {
                score(text, other);
            }
        }
    }
}
