//! Bounded candidate retrieval and explainable ranking. Never binds a resource.
use regex::Regex;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::OnceLock,
    time::{Duration, Instant},
};
use unicode_normalization::UnicodeNormalization;
pub const ALGORITHM_VERSION: i64 = 16;

fn replace(text: &str, pattern: &str, with: &str) -> String {
    Regex::new(pattern).unwrap().replace_all(text, with).into_owned()
}
pub fn normalized(text: &str) -> String {
    text.nfkc()
        .flat_map(char::to_lowercase)
        .map(|c| {
            // Katakana and hiragana spellings compare equally; retain long vowel marks.
            if ('\u{30a1}'..='\u{30f6}').contains(&c) {
                char::from_u32(c as u32 - 0x60).unwrap()
            } else {
                c
            }
            // "+" names a different product (アマナツ is not アマナツ＋), so it survives like a letter.
        })
        .filter(|c| c.is_alphanumeric() || *c == '+')
        .collect()
}
fn useful(text: &str) -> bool {
    let n = normalized(text);
    !n.is_empty()
        && !n.chars().all(|c| c.is_ascii_digit())
        && !Regex::new(r"(?i)^(?:rj|vj|dmm)\d+$").unwrap().is_match(&n)
        && !Regex::new(r"^[A-Z]{2,5}[0-9]{3,6}$").unwrap().is_match(text)
        && ![
            "files",
            "game",
            "data",
            "setup",
            "disc",
            "disk",
            "update",
            "patch",
            "crack",
            "soundtrack",
            "metadata",
            "readme",
            "sofmap",
            "ソフマップ",
            "wave",
            "wav",
            "mp3",
            "ogg",
            "flac",
            "voice",
            "sound",
            "bgm",
            "se",
            "html",
            "images",
            "image",
            "plugin",
            "plugins",
            "system",
            "save",
            "savedata",
            "config",
            "log",
            "logs",
            "sjisext",
            "ysbin",
            "updchk",
            "rio",
            "movie",
            "movies",
            "manual",
            "特典",
            "音声特典",
            "バイノーラルドラマ",
        ]
        .contains(&n.as_str())
        && !Regex::new(r"^(?:\d+[. _-]*)?(?:(?:バイノーラル|ボイス|音声)ドラマ|主題歌音源)$")
            .unwrap()
            .is_match(text)
}
fn technical_directory(text: &str) -> bool {
    [
        "html", "images", "image", "plugin", "plugins", "ysbin", "updchk", "sjisext", "rio", "wave", "wav",
        "mp3", "ogg", "flac", "savedata", "bgm", "se",
    ]
    .contains(&normalized(text).as_str())
}
// Recognize runtime layouts, not bare words: a work called "Lib" or "Mono" keeps its identity.
fn runtime_boundary(parts: &[&str]) -> Option<usize> {
    let names: Vec<_> = parts.iter().map(|p| p.to_ascii_lowercase()).collect();
    let file = names.last()?.as_str();
    let runtime_file =
        [".dll", ".exe", ".txt", ".pso", ".pack", ".config", ".map", ".xml", ".browser", ".aspx", ".ini"]
            .iter()
            .any(|ext| file.ends_with(ext))
            || file == "config";
    (1..names.len().saturating_sub(1)).find_map(|i| {
        let parent = names[i - 1].as_str();
        let name = names[i].as_str();
        let next = names[i + 1].as_str();
        if parent == "data"
            && ((name == "lib" && file.ends_with(".dll")) || (name == "pac" && file.ends_with(".ypf")))
        {
            Some(i)
        } else if parent == "setup" && name == "appdata" && runtime_file {
            Some(i)
        } else if parent.ends_with("_data")
            && matches!(name, "monobleedingedge" | "mono" | "managed")
            && runtime_file
        {
            Some(i - 1)
        } else if name == "document" && (next == "copying" || next.ends_with(".chm")) {
            Some(i)
        } else {
            None
        }
    })
}
/// One " + …" part of a release name that lists bundled extras ("Drama CD", "OST", "Update 1.01", "Tokuten x6", "予約特典").
fn extras_segment(part: &str) -> bool {
    static WORDS: OnceLock<Regex> = OnceLock::new();
    let words = WORDS.get_or_init(|| Regex::new(r"(?i)\b(?:op|ed|opening|ending|theme|songs?|voice|vocals?|drama|audio|cd|dvd|disks?|discs?|soundtracks?|ost|original|sound|album|collection|maxi|single|mini|character|special|contents?|bonus|manual|wallpapers?|tokuten|update|patch(?:es)?|fix|crack(?:ed)?|omake|extra|cover|visual|fan|book|artbook|label|transparent|clothes|custom|invisible|harem|amazon|sofmap|getchu|gamers|toranoana|melonbooks|and|ver)\b|特典|予約|初回|同梱|店舗|修正|パッチ|マニュアル|オリジサントラ|サントラ|サウンドトラック|ハーレム|ドラマ|ボイス|壁紙|レーベル|解放|期間限定|DLC|ソフマップ|ボーカル|ヴォーカル|アルバム|主題歌|音声|設定資料|原画集|画集|ビジュアル|ファンブック|マキシ|シングル|おまけ").unwrap());
    let rest = words.replace_all(part, "");
    words.is_match(part)
        && rest
            .chars()
            .all(|c| !c.is_alphanumeric() || c.is_ascii_digit() || c == 'x' || c == 'X' || c == 'v')
}
/// Drop a trailing run of " + extras" parts; a " + " joining two real titles stays.
fn strip_plus_extras(s: &str) -> String {
    let sep = Regex::new(r"\s+\+\s*").unwrap();
    let cuts: Vec<(usize, usize)> = sep.find_iter(s).map(|m| (m.start(), m.end())).collect();
    for (i, &(start, _)) in cuts.iter().enumerate() {
        let tail_ok = cuts[i..].iter().enumerate().all(|(j, &(_, end))| {
            let stop = cuts.get(i + j + 1).map_or(s.len(), |c| c.0);
            let part = &s[end..stop];
            part.trim().is_empty() || extras_segment(part)
        });
        if tail_ok && start > 0 {
            return s[..start].to_string();
        }
    }
    s.to_string()
}
/// Strip distribution labels, not arbitrary title brackets or sequel subtitles.
pub fn clean_name(input: &str) -> String {
    let mut s: String = input.nfkc().collect();
    s = replace(&s, r"(?i)(?:\.part\d+)?\.(?:rar|zip|7z|iso|mdf|mds|bin|cue)(?:\.\d+)?$", "");
    s = replace(&s, r"(?i)^(?:\((?:18禁ゲーム|18禁|一般ゲーム|一般コミック|同人ゲーム|FN輸入)\)\s*)+", "");
    // Uploader tags such as "『girlcelly』" or "│2D.G.F.│"; a Japanese 『title』 survives.
    s = replace(&s, r"^\s*(?:『[\x20-\x7e]+』|│[^│]+│)\s*", "");
    // A run of distribution brackets is metadata. A single meaningful [title] survives.
    let prefix = Regex::new(r"^((?:\[[^\]]+\]\s*)+)").unwrap();
    if let Some(caps) = prefix.captures(&s) {
        let labels = caps[1].matches('[').count();
        let numeric = Regex::new(r"^\[(?:\d{6,8}|(?i:rj|vj)\d+)\]").unwrap().is_match(&caps[1]);
        if labels >= 2 || numeric {
            s = s[caps[0].len()..].to_string();
        }
    }
    // "アマカノ2 ＋ + Tokuten Voice": a doubled "+" means the first one belongs to the title (アマカノ2＋).
    s = replace(&s, r"(\S)\s+\+(\s+\+)", "$1+$2");
    s = strip_plus_extras(&s);
    s = replace(
        &s,
        r"(?i)\s+(?:(?:豪華|予約|初回|特典付き|特装|通常|限定|パッケージ|ダウンロード|DL|多国語)+版|(?:FANZA|Sofmap|ソフマップ|予約|初回|限定)?特典|追加コンテンツ|壁紙セット|Crack(?:\s|$)).*$",
        "",
    );
    s = replace(
        &s,
        r"(?i)\s*\((?:files|mdf|mds|iso|bin|cue|wav|mp3|pdf|jpg|rr\d+)(?:\+(?:files|mdf|mds|iso|bin|cue|wav|mp3|pdf|jpg|rr\d+))*\)\s*$",
        "",
    );
    s = replace(
        &s,
        r"(?i)[\s_]+(?:修正パッチ|修正ファイル|アップデート|patch|update)(?:[\s_]|ver|v?\d|$).*$",
        "",
    );
    s = replace(
        &s,
        r"[\s_]+(?:特典(?:ボイスドラマ|ASMR|音声)|限定版音声特典|主題歌(?:マキシ)?音源|パッケージ\s*&\s*リーフレット).*$",
        "",
    );
    // Bonus and re-release descriptors: "Webアンケート特典", "エッチな音声データ", "フルHDリマスター版", "アニメ追加版".
    s = replace(&s, r"\s+\S*(?:特典|アンケート|音声データ|ボイスデータ)(?:[\s「(]|$).*$", "");
    s = replace(&s, r"\s+\S*(?:リマスター|リニューアル|アニメ追加|新装|廉価|普及)版(?:\s|$).*$", "");
    // A " +" left dangling after its extras were removed is a separator, not part of the title.
    s = replace(&s, r"\s+\+$", "");
    s = replace(&s, r"\s+", " ").trim().to_string();
    // Some release names accidentally repeat the whole title twice.
    for (i, _) in s.match_indices(' ') {
        if normalized(&s[..i]) == normalized(&s[i + 1..]) {
            return s[..i].to_string();
        }
    }
    s
}
#[derive(Debug, Clone)]
pub struct Input {
    pub titles: Vec<String>,
    pub queries: Vec<String>,
    pub direct_id: Option<String>,
    /// Removing runtime noise must not promote a title with an unconfirmed missing subtitle.
    pub runtime_filtered: bool,
    /// Distribution brands and release dates read from [brackets] in the resource and member names.
    /// They only corroborate a title; they never identify a work by themselves.
    pub brands: Vec<String>,
    pub dates: Vec<String>,
    /// Single DLsite product code (VJ/RJ) retained only when local names yield no title queries.
    pub dlsite_code: Option<String>,
    /// Failure note when DLsite product-code title lookup could not resolve a usable title.
    pub dlsite_error: Option<String>,
}
/// Brand and date labels such as `[251219] [しばそふと]`. Store codes and numeric IDs are ignored.
fn labels(raw: &str, brands: &mut Vec<String>, dates: &mut Vec<String>) {
    static RE: OnceLock<Regex> = OnceLock::new();
    static CODE: OnceLock<Regex> = OnceLock::new();
    let code = CODE.get_or_init(|| Regex::new(r"(?i)^(?:rj|vj|dmm)\d+$").unwrap());
    let s: String = raw.nfkc().collect();
    for c in RE.get_or_init(|| Regex::new(r"\[([^\]/\\]+)\]").unwrap()).captures_iter(&s) {
        let label = c[1].trim();
        let date = |y: &str, m: &str, d: &str| format!("{y}-{m}-{d}");
        let digits = label.chars().all(|c| c.is_ascii_digit());
        if digits && label.len() == 6 {
            let v = date(&format!("20{}", &label[..2]), &label[2..4], &label[4..]);
            if !dates.contains(&v) {
                dates.push(v);
            }
        } else if digits && label.len() == 8 {
            let v = date(&label[..4], &label[4..6], &label[6..]);
            if !dates.contains(&v) {
                dates.push(v);
            }
        } else if !digits
            && !code.is_match(label)
            && normalized(label).chars().count() >= 2
            && !brands.contains(&label.to_string())
        {
            brands.push(label.to_string());
        }
    }
}
/// Bonus material such as store or survey extras, drama CDs, soundtracks and wallpapers.
/// Splits a name into the part before its first bonus/crack/patch/artwork word, dropping release labels and format notes.
fn extras_split(name: &str) -> (String, String) {
    let s: String = name.nfkc().collect();
    let s = replace(
        &replace(
            &replace(&strip_plus_extras(&s), r"^(?:\s*(?:\([^)]*\)|\[[^\]]*\]))+\s*", ""),
            r"\([^)]*\)",
            " ",
        ),
        r"※.*$",
        "",
    );
    let words = Regex::new(r"(?i)特典|同梱|予約|初回|限定|豪華|通常版|パッケージ版|pkg|dl版|ダウンロード|アップデート|update|patch|パッチ|修正|プログラム|crack|crak|クラック|認証回避|ヘッダー|アイコン|イラスト|壁紙|wallpaper|サウンドトラック|soundtrack|\bost\b|サントラ|original|オリジナル|ボーカル|vocal|song|album|ドラマ|ボイス|voice|drama|音声|データ|manual|マニュアル|bonus|omake|tokuten|dlc|4コマ|チラシ|ビジュアル|visual ?book|ガイドブック|artbook|メロンブックス|ソフマップ|sofmap|amazon|fanza|\bver\.?\s*\d[\d.]*|\bx\d+\b").unwrap();
    let head = words.find(&s).map_or(s.clone(), |m| s[..m.start()].to_string());
    let rest = words.replace_all(&s, "").into_owned();
    (head, rest)
}
fn ascii_code(text: &str) -> bool {
    let t = text.trim().trim_matches(|c: char| !c.is_alphanumeric());
    !t.is_empty() && t.is_ascii() && !t.contains(char::is_whitespace) && t.len() <= 32
}
// Match the title before interpreting its tail: bonus words can also occur inside a real title.
// Do not normalize the tail away; numbers, product suffixes and unlicensed quotations are evidence.
fn member_tail(name: &str, names: &[&str], brands: &[&str]) -> Option<(String, bool)> {
    static WRAPPERS: OnceLock<(Regex, Regex, Regex, Regex, Regex)> = OnceLock::new();
    let (uploader, distribution, brackets, quoted, reading) = WRAPPERS.get_or_init(|| {
        (
            Regex::new(r"^\s*\S+@\d+-\s*(\[\d{6}\])").unwrap(),
            Regex::new(r"^\s*(?:\(?(?:PD輸入|FN輸入|18禁ゲーム|18禁|一般ゲーム|同人ゲーム)\)\s*)+").unwrap(),
            Regex::new(r"^(?:\s*\[[^\]]+\])+\s*").unwrap(),
            Regex::new(r"^([^\s「『」』]*)[「『]([^「『」』]+)[」』](.*)$").unwrap(),
            Regex::new(r"\([^)]*\)").unwrap(),
        )
    });
    let s: String = name.nfkc().collect();
    let s = uploader.replace(&s, "$1");
    let s = distribution.replace(&s, "");
    let bracketed = brackets.is_match(&s);
    let s = brackets.replace(&s, "");
    let s = s.trim();
    let variants: Vec<String> = names
        .iter()
        .flat_map(|n| {
            let n: String = n.nfkc().collect();
            vec![normalized(&n), normalized(&reading.replace_all(&n, ""))]
        })
        .filter(|n| !n.is_empty())
        .collect();
    if let Some(c) = quoted.captures(s) {
        let prefix = &c[1];
        let maker = prefix.is_empty()
            || prefix == "ゲーム"
            || brands.iter().any(|b| normalized(b) == normalized(prefix));
        if maker && variants.contains(&normalized(&c[2])) {
            return Some((c[3].to_string(), false));
        }
    }
    // A bracketed maker may use '+' as its separator. A '+' after the title still needs a real tail.
    let distribution_plus = bracketed && s.starts_with('+');
    let s = if distribution_plus { s.trim_start_matches('+') } else { s };
    let mut ends: Vec<_> = s.char_indices().map(|(i, c)| i + c.len_utf8()).collect();
    ends.reverse();
    ends.into_iter().find(|&end| variants.contains(&normalized(&s[..end]))).map(|end| {
        let tail = &s[end..];
        let title_plus =
            tail.starts_with('+') && !s[..end].ends_with(char::is_whitespace) && !distribution_plus;
        (tail.to_string(), title_plus)
    })
}
// Balanced Japanese quotations also occur inside song/drama titles.
fn quoted_end(s: &str) -> Option<usize> {
    let mut ends = Vec::new();
    for (i, c) in s.char_indices() {
        match c {
            '「' => ends.push('」'),
            '『' => ends.push('』'),
            '」' | '』' => {
                if ends.pop() != Some(c) {
                    return None;
                }
                if ends.is_empty() {
                    return Some(i + c.len_utf8());
                }
            }
            _ => {}
        }
    }
    None
}
fn media_tail(tail: &str) -> bool {
    static TOKEN: OnceLock<Regex> = OnceLock::new();
    static NOTE: OnceLock<Regex> = OnceLock::new();
    let token=TOKEN.get_or_init(||Regex::new(r"(?i)^(?:オープニング|エンディング|キャラクター|コンプリート|ミニ|サウンドトラック|サウンド|特別限定版|全店舗|げっちゅ屋|とらのあな|メロンブックス|ソフマップ|演出強化|演出調整|R18版|PlayDRM|認証回避|免认证补丁|特典版|(?:[\p{Han}]{1,4})?(?:システムボイス|テーマファイル)|凹んだときに聴きたい励ましCD|\d+週年スペシャルコンテンツ|ゲーム作中歌全\d+曲のFull_ver_音源|OP/ED|主題歌|ソング|ドラマ|ボイス|マキシ|シングル|サントラ|サウンドトラック|アルバム|ボーカル|ヴォーカル|パッチ|オリジナル|予約|同梱|店舗|特典|限定|壁紙|ヘッダー|アイコン|音声|データ|DLC|(?:special|complete|original|mini|character|soundtrack|sound|track|album|collection|vocal|song|drama|voice|cd|dvd|bonus|manual|wallpaper|patch|update|tokuten|amazon|sofmap|getchu|gamers|toranoana|melonbooks)(?-u:\b)|(?:ver\.?\s*|v)\d[\d.]*|vol\.\s*\d+)").unwrap());
    let note=NOTE.get_or_init(||Regex::new(r"(?i)^\((?:flac|tak|wav|mp3|ogg|cue|log|rr\d+|mdf|mds|iso|files)(?:\+(?:flac|tak|wav|mp3|ogg|cue|log|rr\d+|mdf|mds|iso|files))*\)").unwrap());
    let mut s = tail.trim();
    let mut audio = false;
    let mut any = false;
    while !s.is_empty() {
        s = s.trim_start_matches(|c: char| {
            c.is_whitespace() || matches!(c, '+' | '_' | '-' | '&' | '!' | '.')
        });
        if s.is_empty() {
            return any;
        }
        if s.starts_with("(認証回避Patch)") {
            s = &s["(認証回避Patch)".len()..];
            any = true;
            continue;
        }
        if let Some(m) = note.find(s) {
            s = &s[m.end()..];
            any = true;
            continue;
        }
        if audio && (s.starts_with('「') || s.starts_with('『')) {
            let Some(end) = quoted_end(s) else {
                return false;
            };
            s = &s[end..];
            continue;
        }
        // Performers and track/drama names are payload only immediately after an audio label.
        if audio && s.starts_with('/') {
            return !s[1..].trim().is_empty() && !s[1..].contains(['「', '『', '」', '』']);
        }
        if audio && s.to_lowercase().starts_with("feat. ") {
            return !s[6..].trim().is_empty() && !s[6..].contains(['「', '『', '」', '』']);
        }
        let Some(m) = token.find(s) else {
            return false;
        };
        let word = m.as_str().to_lowercase();
        if competing_tail(&word) {
            return false;
        }
        if !word.starts_with("vol.") && word != "dlc" {
            audio = word.contains("ソング")
                || word.contains("主題歌")
                || word.contains("ドラマ")
                || word == "シングル"
                || word.ends_with("cd")
                || ["song", "drama", "cd"].contains(&word.as_str());
        }
        // Edition/modifier words alone are outside this rule; require actual bonus/media content.
        any |= ![
            "special",
            "complete",
            "original",
            "mini",
            "character",
            "オープニング",
            "エンディング",
            "キャラクター",
            "コンプリート",
            "ミニ",
            "特別限定版",
            "全店舗",
            "げっちゅ屋",
            "とらのあな",
            "メロンブックス",
            "ソフマップ",
            "演出強化",
            "演出調整",
            "r18版",
            "playdrm",
            "予約",
            "同梱",
            "店舗",
            "限定",
        ]
        .contains(&word.as_str())
            && !word.starts_with("vol.");
        s = &s[m.end()..];
    }
    any || tail.trim().is_empty()
}
// Exclusions for the new fallback only; do not apply them to legacy bonus/code support.
fn competing_tail(tail: &str) -> bool {
    static RE: OnceLock<(Regex, Regex)> = OnceLock::new();
    let (audio,product)=RE.get_or_init(||(Regex::new(r"(?i)(?:ソング|主題歌|ドラマ|\bsong\b|\bdrama\b|cd)(?:DLC)?\s*(?:vol\.\s*\d+\s*)?[「『]").unwrap(),
        Regex::new(r"(?i)[「『」』]|ファンディスク|ふぁんでぃすく|アペンド|スピンオフ|外伝|リメイク|ミニゲーム|(?:^|[^a-z])(?:fd|after|remake|append|spin[ -]?off)(?:$|[^a-z])").unwrap()));
    let mut plain = String::new();
    let mut copied = 0;
    for m in audio.find_iter(tail) {
        if m.start() < copied {
            continue;
        }
        let start = m.end() - '「'.len_utf8();
        let mut end = start;
        while tail[end..].starts_with(['「', '『']) {
            let Some(n) = quoted_end(&tail[end..]) else {
                break;
            };
            end += n;
        }
        if end > start {
            plain.push_str(&tail[copied..start]);
            copied = end;
        }
    }
    plain.push_str(&tail[copied..]);
    product.is_match(&plain)
}
// Edition and descriptive bonus labels are parsed only after a complete title anchor.
// Keep the rule-1 parser intact: these additions can never veto an earlier admission.
fn edition_bonus_tail(tail: &str) -> bool {
    static RE: OnceLock<(Regex, Regex, Regex, Regex)> = OnceLock::new();
    let (edition,note,head,rest)=RE.get_or_init(||(
        Regex::new(r"(?i)^(?:[ei]初回版|プレミアム(?:エディション|版)|パッケージ販売限定版|特別限定版|特版|ultra\s+edition|R18(?:版)?)(?:$|[\s+(])").unwrap(),
        Regex::new(r"(?i)^\((?:SF認証\s+)?(?:\d*(?:flac|tak|wav|mp3|ogg|cue|log|mdf|mds|iso|files)|rr\d+|マニュアル)(?:\+(?:\d*(?:flac|tak|wav|mp3|ogg|cue|log|mdf|mds|iso|files)|rr\d+|マニュアル))*\)").unwrap(),
        Regex::new(r"(?i)^[^「『」』()\[\]+]*?(?:ドラマCD|ボーカルソングCD|マキシシングルCD|CD|ROM|パッチ|DLC|ボイス集|特典(?:ヂスク|ディスク|disk|disc))").unwrap(),
        Regex::new(r"(?i)^(?:その\d+|スティックポスターデータ|メッセージペーパー|マスターアップ・発売記念イラスト|digital\s+art\s+works|artwork|カウントダウン漫画|ボイス|miniSoundtrack|Soundtrack)").unwrap()));
    static GUARDS: OnceLock<(Regex, Regex, Regex)> = OnceLock::new();
    let (identity, disc, code) = GUARDS.get_or_init(|| {
        (
            Regex::new(r"(?i)^(?:\d|if(?:\s|$)|AP\d)").unwrap(),
            Regex::new(r"(?i)disk|disc|ディスク|ヂスク").unwrap(),
            Regex::new(r"^\[D_\d+\]$").unwrap(),
        )
    });
    let mut s = tail.trim();
    let mut any = false;
    let mut payload = false;
    while !s.is_empty() {
        s = s.trim_start_matches(|c: char| {
            c.is_whitespace() || matches!(c, '+' | '&' | '-' | '_' | '.' | '。')
        });
        if s.is_empty() {
            return any;
        }
        if s.starts_with("※自炊") {
            return any && s["※自炊".len()..].trim().is_empty();
        }
        if !competing_tail(s) && media_tail(s) {
            return true;
        }
        if let Some(m) = note.find(s) {
            s = &s[m.end()..];
            any = true;
            continue;
        }
        if let Some(m) = edition.find(s) {
            let end = m.end() - usize::from(m.as_str().ends_with('('));
            s = &s[end..];
            any = true;
            continue;
        }
        if s.starts_with("[D_") {
            return code.is_match(s);
        }
        if payload && s.starts_with(['「', '『']) {
            let Some(end) = quoted_end(s) else {
                return false;
            };
            s = &s[end..];
            continue;
        }
        // A character label may precede an unlock patch; this does not license arbitrary quoted games.
        if s.starts_with(['「', '『']) {
            let Some(end) = quoted_end(s) else {
                return false;
            };
            let after = s[end..].trim_start();
            if after.starts_with("エッチ解放パッチ") {
                s = &after["エッチ解放パッチ".len()..];
                any = true;
                continue;
            }
            return false;
        }
        // A store radio extra has a quoted programme title and an optional character episode label.
        if let Some(after) = s.strip_prefix("とらのあな限定 ") {
            let after = after.trim_start();
            if let Some(end) = quoted_end(after) {
                let episode = after[end..].trim();
                return after[..end].contains("ラジオ")
                    && (episode.is_empty()
                        || Regex::new(r"^[\p{Han}\p{Hiragana}\p{Katakana}]+編$").unwrap().is_match(episode));
            }
            return false;
        }
        if let Some(m) = head.find(s) {
            let word = m.as_str();
            if competing_tail(word)
                || identity.is_match(word)
                || disc.find_iter(word).any(|m| !word[..m.start()].contains("特典"))
            {
                return false;
            }
            // DLC numbering describes the extra, never a sequel before the bonus noun.
            s = &s[m.end()..];
            if word.to_ascii_lowercase().ends_with("dlc") {
                s = s.trim_start_matches(|c: char| c.is_ascii_digit());
            }
            payload = !disc.is_match(word);
            any = true;
            if s.starts_with('(') && word.ends_with("パッチ") {
                if let Some(end) = s.find(')') {
                    let reading = &s[1..end];
                    if reading.chars().all(|c| {
                        matches!(c, '・' | 'ー') || ('ア'..='ン').contains(&c) || ('一'..='龯').contains(&c)
                    }) {
                        s = &s[end + 1..];
                    }
                }
            }
            continue;
        }
        if let Some(m) = rest.find(s) {
            payload = m.as_str().to_ascii_lowercase().ends_with("soundtrack");
            s = &s[m.end()..];
            any = true;
            continue;
        }
        return false;
    }
    any
}
/// Additive fallback for title-anchored media, editions and distribution/quoted wrappers.
/// Product exclusions belong only here; legacy bonus admission is unchanged.
pub fn title_anchored_member(member: &str, names: &[&str], brands: &[&str]) -> bool {
    // A file named exactly for this work/folder is ancillary regardless of its runtime extension.
    if let Some((stem, ext)) = member.rsplit_once('.') {
        if (1..=5).contains(&ext.len())
            && ext.bytes().all(|c| c.is_ascii_alphanumeric())
            && !normalized(stem).is_empty()
            && names.iter().any(|n| normalized(stem) == normalized(n))
        {
            return true;
        }
    }
    if let Some((tail, title_plus)) = member_tail(member, names, brands) {
        if !title_plus && !competing_tail(&tail) && media_tail(&tail) {
            return true;
        }
    }
    // These spellings are local to this fallback; do not change ranking or clean_name.
    let spelling = |s: &str| s.replace('×', " x ");
    let variants: Vec<String> = names.iter().map(|n| spelling(n)).collect();
    let refs: Vec<&str> = variants.iter().map(String::as_str).collect();
    let member: String = spelling(member).nfkc().collect();
    let member = replace(&member, r"([\p{Han}])\([ァ-ヶー]+\)([\p{Hiragana}\p{Han}])", "$1$2");
    let Some((tail, title_plus)) = member_tail(&member, &refs, brands) else {
        return false;
    };
    if title_plus {
        return false;
    }
    // The old prefix matcher consumes punctuation. Restore a bonus quotation/format bracket
    // before interpreting the new tail; punctuation inside the title is left alone.
    let end = member.len() - tail.len();
    let punctuation = member[..end].trim_end_matches(|c: char| !c.is_alphanumeric());
    let tail = member[punctuation.len()..end]
        .find(['(', '[', '「', '『', '&'])
        .map_or(tail.clone(), |i| member[punctuation.len() + i..].to_string());
    if tail.trim().is_empty() || edition_bonus_tail(&tail) {
        return true;
    }
    // A named remaster bundle retains the leading work's identity. Its other members still
    // undergo review independently; this never admits the bundled game's own name.
    let bundle =
        Regex::new(r"^&(.+)フルHDリマスター同梱限定セット版 \(OST & Maxi & スケパッチ付\)$").unwrap();
    if let Some(c) = bundle.captures(tail.trim()) {
        if names.iter().any(|n| normalized(n).ends_with(&normalized(&c[1]))) {
            return true;
        }
    }
    // A repeated VNDB spelling/translation is still this work. A sequel number may be omitted
    // from that translation only when the anchored title already carries the same number.
    if !tail.is_ascii() {
        return false;
    }
    let digits = Regex::new(r"\d+$").unwrap();
    let tail_key = normalized(&tail);
    names.iter().any(|name| {
        let key = normalized(name);
        if key == tail_key {
            return true;
        }
        let Some(number) = digits.find(&key) else {
            return false;
        };
        key[..number.start()] == tail_key
            && names.iter().any(|anchor| {
                normalized(anchor).ends_with(number.as_str())
                    && member_tail(&member, &[*anchor], brands).is_some()
            })
    })
}
/// A proven compilation may label its discs/media as `Box 「Contained Work OST」`.
/// The quotation must name a bound work; neither a box prefix nor a disc label licenses another title.
pub(crate) fn compilation_member(member: &str, releases: &[&str], works: &[&str]) -> bool {
    let tail_ok = |tail: &str| {
        let tail = tail.trim();
        tail.is_empty()
            || tail.eq_ignore_ascii_case("OST")
            || edition_bonus_tail(tail)
            || Regex::new(r"(?i)^(?:同梱\s*)?(?:disc|disk|ディスク)(?:[ -]*\d+)?$").unwrap().is_match(tail)
    };
    let member: String = member.nfkc().collect();
    if let Some((prefix, rest)) = member.split_once('「') {
        if !releases.iter().any(|r| normalized(&clean_name(prefix)) == normalized(&clean_name(r))) {
            return false;
        }
        let Some((inner, tail)) = rest.split_once('」') else {
            return false;
        };
        if inner.contains(['「', '『', '』']) || !tail_ok(tail) {
            return false;
        }
        let works: Vec<_> = works
            .iter()
            .copied()
            .filter(|w| !releases.iter().any(|r| normalized(w) == normalized(r)))
            .collect();
        return member_tail(inner, &works, &[]).is_some_and(|(tail, plus)| !plus && tail_ok(&tail));
    }
    member_tail(&member, releases, &[]).is_some_and(|(tail, plus)| !plus && tail_ok(&tail))
}
/// Fan-release wrappers require this candidate's own titles/aliases, never folder or release names.
/// Keep this separate from title_anchored_member, whose legacy callers also supply folder names.
pub fn fan_release_member(member: &str, candidate: &Value) -> bool {
    // NFKC does not fold these two observed Han variants. This is deliberately not a script converter.
    let spelling = |s: &str| {
        s.nfkc()
            .map(|c| match c {
                '墮' => '堕',
                '處' => '処',
                _ => c,
            })
            .collect::<String>()
    };
    let names: Vec<String> = candidate_names(candidate).iter().map(|n| spelling(n)).collect();
    let keys: Vec<String> = names.iter().map(|n| normalized(n)).filter(|n| n.chars().count() >= 4).collect();
    let exact = |s: &str| {
        let key = normalized(s);
        keys.contains(&key)
    };
    let title = |s: &str| {
        let s = s.trim();
        let s = s.strip_prefix('《').and_then(|s| s.strip_suffix('》')).unwrap_or(s);
        if exact(s) {
            return true;
        }
        // Each side must be a complete title of this work; a known first half never licenses the rest.
        if s.match_indices('-').any(|(i, _)| exact(&s[..i]) && exact(&s[i + 1..])) {
            return true;
        }
        names.iter().any(|n| {
            let Some((_, body)) = n.split_once('「') else {
                return false;
            };
            let Some(body) = body.strip_suffix('」') else {
                return false;
            };
            !body.contains(['「', '」'])
                && normalized(body).chars().count() >= 8
                && normalized(body) == normalized(s)
        })
    };
    static RE: OnceLock<(Regex, Regex, Regex)> = OnceLock::new();
    let (prefix,label,suffix)=RE.get_or_init(||(
        Regex::new(r"(?i)^(?:【[^【】]+[组組社]】|\(C\d{2,3}\)|\(同人ゲーム\)|(?:PSP|PSV|NS|Switch|Android|KRKR版|吉里吉里版)\s+)").unwrap(),
        Regex::new(r"(?i)^(?:ADV|AVG|RPG|SLG|STG|ACT|\d{6}|\d{8}|(?:RJ|VJ|DMM)\d+)$").unwrap(),
        Regex::new(r"(?i)(?:汉化(?:补丁|版)?|漢化(?:補丁|版)?|KRKR版|吉里吉里版|\s+(?:PSP|PSV|NS|Switch|Android)|\[(?:RJ|VJ|DMM)\d+\]|(?:v(?:er\.?)?\s*)\d+(?:\.\d+)*|\s+\d+(?:\.\d+)+)$").unwrap()));
    let member = spelling(member);
    let mut s = member.trim();
    loop {
        if title(s) {
            return true;
        }
        if let Some(m) = prefix.find(s) {
            s = s[m.end()..].trim_start();
            continue;
        }
        if let Some(after) = s.strip_prefix('[') {
            if let Some((tag, rest)) = after.split_once(']') {
                let maker = candidate["developers"].as_array().into_iter().flatten().any(|d| {
                    ["name", "original"]
                        .iter()
                        .any(|k| d[*k].as_str().is_some_and(|n| normalized(&spelling(n)) == normalized(tag)))
                });
                if label.is_match(tag) || maker {
                    s = rest.trim_start();
                    continue;
                }
            }
        }
        break;
    }
    while let Some(m) = suffix.find(s) {
        s = s[..m.start()].trim_end();
        if title(s) {
            return true;
        }
    }
    false
}
/// Candidate-only extension of the member fallback. Never feed it folder or release spellings.
pub fn corroborated_member(member: &str, candidate: &Value, others: &[Value]) -> bool {
    let names = candidate_names(candidate);
    if generic_member(member, &names, candidate) {
        return true;
    }
    if member.is_ascii() {
        static SUFFIX: OnceLock<Regex> = OnceLock::new();
        let suffix = SUFFIX.get_or_init(|| {
            Regex::new(
                r"(?i)^(?:crack|crk|crak|patch|new|stage\d+|v?\d+(?:\.\d+)*|win|wp|4koma|cg|save|dlc)$",
            )
            .unwrap()
        });
        let mut tokens: Vec<&str> =
            member.split(|c: char| matches!(c, '_' | '-' | '&' | ' ')).filter(|s| !s.is_empty()).collect();
        let count = tokens.len();
        // A bare sequel number (Clannad 2) is not a code/release suffix by itself.
        let labelled = tokens
            .iter()
            .rev()
            .take_while(|s| suffix.is_match(s))
            .any(|s| !s.chars().all(|c| c.is_ascii_digit()));
        if !labelled {
            return false;
        }
        while tokens.last().is_some_and(|s| suffix.is_match(s)) {
            tokens.pop();
        }
        if tokens.is_empty()
            || tokens.len() == count
            || tokens.iter().any(|s| !s.chars().all(|c| c.is_ascii_alphanumeric()))
        {
            return false;
        }
        let head = normalized(&tokens.join(" "));
        if head.len() < 4 {
            return false;
        }
        if others
            .iter()
            .filter(|c| c["id"] != candidate["id"])
            .any(|c| candidate_names(c).iter().any(|n| normalized(n) == head))
        {
            return false;
        }
        if names.iter().any(|n| normalized(n) == head) {
            return true;
        }
        let titles: Vec<&str> = ["title", "alttitle"]
            .iter()
            .filter_map(|k| candidate[*k].as_str())
            .chain(
                candidate["titles"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .flat_map(|t| ["title", "latin"].iter().filter_map(|k| t[*k].as_str())),
            )
            .collect();
        return titles.iter().filter(|n| n.is_ascii()).any(|n| {
            let words: Vec<_> =
                n.split(|c: char| !c.is_ascii_alphanumeric()).filter(|s| !s.is_empty()).collect();
            if tokens.len() == 1 {
                return words.first().is_some_and(|w| w.eq_ignore_ascii_case(tokens[0]));
            }
            if tokens.iter().any(|t| t.len() < 4) {
                return false;
            }
            let mut words = words.into_iter();
            tokens.iter().all(|t| words.any(|w| w.eq_ignore_ascii_case(t)))
        });
    }
    false
}
// Consume generic words only at the edges, leaving unknown Chinese titles and group labels intact.
fn generic_member(member: &str, names: &[&str], candidate: &Value) -> bool {
    static WORDS: OnceLock<(Regex, Regex)> = OnceLock::new();
    let (prefix, suffix) = WORDS.get_or_init(|| {
        (
            Regex::new(r"(?i)^(?:全CG存档|存档|存檔|中文版|中文|汉化|漢化|补丁|補丁|CG\b)").unwrap(),
            Regex::new(r"(?i)(?:全CG存档|存档|存檔|中文版|中文|汉化|漢化|补丁|補丁|\bCG)$").unwrap(),
        )
    });
    let s: String = member.nfkc().collect();
    let mut s = s.trim();
    let mut any = false;
    while let Some(m) = prefix.find(s) {
        s = s[m.end()..].trim_start_matches(|c: char| c.is_whitespace() || matches!(c, '_' | '-' | '&'));
        any = true;
    }
    if s.is_empty() {
        return any;
    }
    // Only dates and this work's developers may wrap a generic-prefixed title.
    while s.starts_with('[') {
        let Some(end) = s.find(']') else {
            return false;
        };
        let label = &s[1..end];
        let date = matches!(label.len(), 6 | 8) && label.chars().all(|c| c.is_ascii_digit());
        let maker = candidate["developers"].as_array().into_iter().flatten().any(|d| {
            ["name", "original"]
                .iter()
                .any(|k| d[*k].as_str().is_some_and(|n| normalized(n) == normalized(label)))
        });
        if !date && !maker {
            return false;
        }
        s = s[end + 1..].trim_start();
    }
    let japanese: Vec<&str> =
        names.iter().copied().filter(|n| n.chars().any(|c| ('\u{3041}'..='\u{30fa}').contains(&c))).collect();
    let Some((tail, title_plus)) = member_tail(s, &japanese, &[]) else {
        return false;
    };
    if title_plus {
        return false;
    }
    let mut tail = tail.trim();
    while let Some(m) = suffix.find(tail) {
        tail =
            tail[..m.start()].trim_end_matches(|c: char| c.is_whitespace() || matches!(c, '_' | '-' | '&'));
        any = true;
    }
    any && tail.is_empty()
}
/// The name is exactly one of `names` followed only by bonus/crack/patch/artwork words.
pub fn names_with_extras(name: &str, names: &[&str]) -> bool {
    let (head, _) = extras_split(name);
    let key = normalized(&head);
    // Parenthesised readings are dropped from the name, so compare against the bare spelling too.
    !key.is_empty()
        && names.iter().any(|n| {
            let n: String = n.nfkc().collect();
            normalized(&n) == key || normalized(&replace(&n, r"\([^)]*\)", "")) == key
        })
}
/// A member name (file or subfolder inside a resource) that adds nothing against the matched work:
/// only bonus/crack/patch/artwork words, an ASCII code name, or one of `names` followed by such words.
pub fn ancillary_member(member: &str, names: &[&str]) -> bool {
    let (head, rest) = extras_split(member);
    if normalized(&head).is_empty() {
        return normalized(&rest).is_empty() || ascii_code(&rest);
    }
    ascii_code(&head) || names_with_extras(member, names)
}
/// Every name VNDB knows a candidate work by.
pub fn candidate_names(candidate: &Value) -> Vec<&str> {
    let mut names: Vec<&str> = ["title", "alttitle"].iter().filter_map(|k| candidate[*k].as_str()).collect();
    for t in candidate["titles"].as_array().into_iter().flatten() {
        names.extend(["title", "latin"].iter().filter_map(|k| t[*k].as_str()));
    }
    names.extend(candidate["aliases"].as_array().into_iter().flatten().filter_map(Value::as_str));
    names
}
pub fn bonus_name(name: &str) -> bool {
    let s: String = name.nfkc().collect();
    Regex::new(r"特典|アンケート|音声データ|ボイスデータ|ドラマCD|サウンドトラック|設定資料|壁紙")
        .unwrap()
        .is_match(&s)
}
/// Paths are relative to the resource folder, so its edition labels cannot imply bonus content.
pub fn bonus_only_files(files: &[(String, String)]) -> bool {
    let audio_rip = Regex::new(r"(?i)\((?:wav|flac|mp3|ogg|ape|tak)\b|(?:wav|flac)\+cue").unwrap();
    let mut found = false;
    for (path, ext) in files {
        if matches!(
            ext.as_str(),
            "txt"
                | "nfo"
                | "url"
                | "png"
                | "jpg"
                | "jpeg"
                | "gif"
                | "webp"
                | "ini"
                | "htm"
                | "html"
                | "md5"
                | "sfv"
        ) {
            continue;
        }
        let path: String = path.nfkc().collect();
        if !bonus_name(&path) {
            return false;
        }
        match ext.as_str() {
            "wav" | "flac" | "mp3" | "ogg" | "m4a" | "ape" | "tak" | "cue" | "log" | "mp4" | "mkv"
            | "pdf" => {}
            "rar" | "7z" | "zip" if audio_rip.is_match(path.rsplit(['/', '\\']).next().unwrap()) => {}
            _ => return false,
        }
        found = true;
    }
    found
}
/// A local remake ("下級生リメイク") identified through a VNDB release that VNDB files under the original work.
/// Returns that release (lowest id among equally named ones) so the remake can have its own card.
pub fn remake_release(input: &Input, candidate: &Value) -> Option<Value> {
    if candidate["match"]["reason"] != "exact_release" {
        return None;
    }
    let remake = |t: &str| {
        let n = normalized(t);
        n.contains("りめいく") || n.contains("remake")
    };
    if !input.titles.iter().any(|t| remake(t)) {
        return None;
    }
    let own = ["title", "alttitle"]
        .iter()
        .filter_map(|k| candidate[*k].as_str())
        .chain(candidate["aliases"].as_array().into_iter().flatten().filter_map(Value::as_str))
        .any(remake);
    if own {
        return None;
    }
    let id = |r: &Value| {
        r["id"].as_str().and_then(|s| s.trim_start_matches('r').parse::<u64>().ok()).unwrap_or(u64::MAX)
    };
    candidate["release_matches"]
        .as_array()?
        .iter()
        .filter(|r| {
            r["title"].as_str().is_some_and(|t| {
                remake(t) && input.titles.iter().any(|q| normalized(q) == normalized(&clean_name(t)))
            })
        })
        .min_by_key(|r| id(r))
        .cloned()
}
/// Card metadata for a remake release: its own title, date, producers and package art; the rest stays with the work.
pub fn release_card(work: &Value, release: &Value) -> Value {
    let original =
        release["alttitle"].as_str().or(release["title"].as_str()).map(clean_name).unwrap_or_default();
    let title = release["release_title"]
        .as_str()
        .or(release["title"].as_str())
        .map(|t| main_title(t).to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| original.clone());
    let image = release["images"]
        .as_array()
        .and_then(|a| {
            ["pkgfront", "dig", "pkgback"]
                .iter()
                .find_map(|kind| a.iter().find(|i| i["type"] == *kind))
                .or(a.first())
        })
        .and_then(|i| i["url"].as_str());
    let producers: Vec<&str> = release["producers"]
        .as_array()
        .map(|a| a.iter().filter_map(|p| p["name"].as_str()).collect())
        .unwrap_or_default();
    json!({"title": title, "original_title": if original.is_empty() { title.clone() } else { original },
        "released": release["released"].as_str().unwrap_or(""), "developer": producers.join(", "),
        "cover": image.or(work["image"]["url"].as_str()).unwrap_or(""), "vndb_release": release["id"]})
}
/// The part of a provider title before its ～subtitle～ or -subtitle-.
pub fn main_title(name: &str) -> &str {
    Regex::new(r"\s*[～~〜]|\s+[-－]").unwrap().split(name).next().unwrap_or(name).trim()
}
/// A brand or release date from the local names agrees with this candidate.
pub(crate) fn corroborated(input: &Input, candidate: &Value) -> bool {
    let names = |list: &Value| -> Vec<String> {
        list.as_array()
            .map(|ds| {
                ds.iter()
                    .flat_map(|d| [d["name"].as_str(), d["original"].as_str()])
                    .flatten()
                    .map(normalized)
                    .collect()
            })
            .unwrap_or_default()
    };
    let mut makers = names(&candidate["developers"]);
    let mut dates: Vec<&str> = candidate["released"].as_str().into_iter().collect();
    // A release found by title (remake, port, DL edition) carries its own producers and date.
    for release in candidate["release_matches"].as_array().into_iter().flatten() {
        makers.extend(names(&release["producers"]));
        dates.extend(release["released"].as_str());
    }
    input.brands.iter().any(|b| {
        let b = normalized(b);
        !b.is_empty() && makers.contains(&b)
    }) || dates.iter().any(|r| input.dates.iter().any(|d| d == r))
}
/// The folder names both a brand and a release date, and neither belongs to this candidate:
/// a same-named work from another maker (コイカツ！ by ILLUSION is not コイ☆カツ！ by Silhouette).
fn contradicted(input: &Input, candidate: &Value) -> bool {
    !input.brands.is_empty() && !input.dates.is_empty() && !corroborated(input, candidate)
}
// Only readings and distribution suffixes leave a work's name. Patch/bonus extraction and
// numbered packs remain search hints; retain the originals for member review in every case.
fn title_variants(title: &str) -> Vec<(String, bool)> {
    static RE: OnceLock<(Regex, Regex, Regex, Regex, Regex, Regex)> = OnceLock::new();
    let (suffix,reading,quoted,bonus,patch,excluded)=RE.get_or_init(||(
        Regex::new(r"(?i)(?:\s*\[(?:汉化|漢化|简中|簡中|官中)(?:硬盘|硬盤)?版\]|\s*win(?:7|8|10|11)|-PC(?:简中|簡中)(?:\.part\d+)?|\s+Steam(?:官中|简中|簡中)(?:步兵)?版|\s+if\s*エロパッチ対応(?:豪華)?版|[+&]DLC(?:x\d+)?|\s+追加シナリオ(?:DLC)?|特典付き限定版|\s+(?:初回生産限定|特別限定版)|\s+1[+&]2(?:パック)?)$").unwrap(),
        Regex::new(r"\([\p{Hiragana}\p{Katakana}\p{Han}ー・\s]+\)").unwrap(),
        Regex::new(r"^([^「『」』]*)[「『]([^「『」』]+)[」』](.*)$").unwrap(),
        Regex::new(r"(?i)(?:[\s_]+(?:Amazon|トレーダー|ソフマップ)?特典|[\s_]+Amazon特典|[\s_]+立ち絵パッチ|[~〜][^「『」』]*パッチ$|patch$|_tsuika(?:_patch)?$)").unwrap(),
        Regex::new(r"(?i)^(?:追加パッチ|(?:Amazon|トレーダー|ソフマップ)?特典(?:DLC|ドラマ|ボイス)|パッチ)").unwrap(),
        Regex::new(r"(?i)BOX|^新增資料夾|^新建文件夹").unwrap()));
    if excluded.is_match(title)
        || (!title
            .chars()
            .any(|c| ('\u{3040}'..='\u{30ff}').contains(&c) || ('\u{3400}'..='\u{9fff}').contains(&c))
            && !title.ends_with("_tsuika"))
    {
        return vec![];
    }
    let mut stripped = title.to_string();
    let mut ranking = true;
    while let Some(m) = suffix.find(&stripped) {
        if m.as_str().trim_start().starts_with("1") {
            ranking = false;
        }
        stripped.truncate(m.start());
        stripped = stripped.trim_end().to_string();
    }
    // Never split A+B sets; numbered packs above are search hints only, not single-work evidence.
    if stripped.contains('+') {
        return vec![];
    }
    if stripped.contains('&') {
        ranking = false;
    }
    let mut bare = String::new();
    let mut copied = 0;
    for m in reading.find_iter(&stripped) {
        // A reading follows title text directly, not a detached edition/bonus annotation.
        if stripped[..m.start()].chars().next_back().is_some_and(|c| c.is_alphanumeric())
            && !["版", "限定", "特典", "パッチ", "追加", "同梱"].iter().any(|word| m.as_str().contains(word))
        {
            bare.push_str(&stripped[copied..m.start()]);
            copied = m.end();
        }
    }
    bare.push_str(&stripped[copied..]);
    let mut variants = vec![bare.clone(), stripped];
    if let Some(c) = quoted.captures(&bare) {
        // Only the first quotation can be the work, and a maker prefix cannot already contain a bonus word.
        let prefix = c[1].trim();
        if (prefix.is_empty() || prefix.chars().all(|c| c.is_ascii_alphanumeric()))
            && patch.is_match(c[3].trim_start())
        {
            ranking = false;
            variants.insert(0, c[2].to_string());
        }
    }
    if let Some(m) = bonus.find(&bare) {
        ranking = false;
        variants.insert(0, bare[..m.start()].trim_end().to_string());
    }
    let mut seen = HashSet::new();
    let key = normalized(title);
    let original_numbers = numbers(title);
    variants
        .into_iter()
        .filter(|v| {
            !v.contains(['「', '『', '」', '』'])
                && useful(v)
                && normalized(v) != key
                && seen.insert(normalized(v))
        })
        .map(|v| {
            // Removing a reading must not join digits into a new sequel number.
            let rank = ranking
                && normalized(&v).chars().count() >= 4
                && numbers(&v).iter().all(|n| original_numbers.contains(n));
            (v, rank)
        })
        .collect()
}
#[cfg(test)]
fn query_variants(title: &str) -> Vec<String> {
    title_variants(title).into_iter().map(|(v, _)| v).collect()
}
pub fn prepare(query: &str, hints: &[String]) -> Result<Input, String> {
    if query.len() > 4096 || query.trim().is_empty() {
        return Err("Enter a title or VNDB work ID (up to 4096 bytes)".into());
    }
    let direct = Regex::new(r"(?i)^(?:https://vndb\.org/)?(v[0-9]+)/*$").unwrap();
    if let Some(c) = direct.captures(query.trim()) {
        return Ok(Input {
            titles: vec![query.into()],
            queries: vec![],
            direct_id: Some(c[1].to_lowercase()),
            runtime_filtered: false,
            brands: vec![],
            dates: vec![],
            dlsite_code: None,
            dlsite_error: None,
        });
    }
    let mut titles = Vec::new();
    let mut seen = HashSet::new();
    let (mut brands, mut dates) = (Vec::new(), Vec::new());
    let mut dlsite_codes = Vec::new();
    let mut runtime_filtered = false;
    for (index, raw) in std::iter::once(query).chain(hints.iter().take(32).map(String::as_str)).enumerate() {
        // Only a relative name is searched; the caller never supplies the source root.
        // A manually entered title can contain a slash (Fate/stay night).
        let manual_title = index == 0
            && hints.is_empty()
            && !raw.contains('\\')
            && !raw.starts_with('/')
            && !Regex::new(r"^\d{6,}/|(?i)\.(?:rar|zip|7z|iso)(?:\.\d+)?$").unwrap().is_match(raw);
        let parts = if manual_title {
            vec![raw]
        } else {
            let parts: Vec<_> = raw.split(['/', '\\']).collect();
            // Keep work ancestors, not the implementation folders inside media/runtime trees.
            let end = parts.iter().position(|p| technical_directory(p)).unwrap_or(parts.len());
            let runtime = runtime_boundary(&parts).filter(|boundary| *boundary < end);
            runtime_filtered |= runtime.is_some();
            // Keep the existing ancestor window; do not pull distant installer/vendor names into it.
            parts[..end]
                .iter()
                .enumerate()
                .rev()
                .take(4)
                .filter(|(i, _)| runtime.is_none_or(|end| *i < end))
                .map(|(_, p)| *p)
                .collect()
        };
        for part in parts {
            labels(part, &mut brands, &mut dates);
            for code in crate::dlsite::extract_codes(part) {
                if !dlsite_codes.contains(&code) {
                    dlsite_codes.push(code);
                }
            }
            // Runtime files and media tracks are not competing work identities.
            if Regex::new(r"(?i)\.(?:txt|json|torrent|exe|dll|xp3|dat|ini|arc|ws2|png|jpg|jpeg|gif|bmp|webp|wav|mp3|ogg|flac|m4a|mp4|avi|log|ybn|ypf|pck|ks|tjs|html?|css|js|pdf)$").unwrap().is_match(part) { continue; }
            let title = clean_name(part);
            if useful(&title) && seen.insert(normalized(&title)) {
                titles.push(title);
            }
        }
    }
    titles.truncate(6);
    seen = titles.iter().map(|t| normalized(t)).collect();
    let variants = titles.first().map(|t| title_variants(t)).unwrap_or_default();
    let queries_only: Vec<_> = variants.iter().map(|(v, _)| v.clone()).collect();
    // Give the most useful variant the release lookup too, retain the original, then prefer
    // another variant over a nearly identical member name within the same three-query budget.
    let mut queries = Vec::new();
    let mut searched = HashSet::new();
    for q in queries_only
        .iter()
        .take(1)
        .chain(titles.iter().take(1))
        .chain(queries_only.iter().skip(1))
        .chain(titles.iter().skip(1).take(1))
    {
        if searched.insert(normalized(q)) {
            queries.push(q.clone());
        }
    }
    // Retrieve the tail, but preserve the full input as evidence until developer corroboration.
    if let Some((_, tail)) = titles.first().and_then(|s| branded(s)) {
        if useful(&tail) && !queries.contains(&tail) {
            queries.push(tail);
        }
    }
    // A base-title fallback retrieves candidates; ranking always uses the full title.
    if let Some(first) = titles.first() {
        let base = Regex::new(r"\s+[～~〜-]").unwrap().split(first).next().unwrap().trim();
        if normalized(base).chars().count() >= 4 && !queries.iter().any(|q| normalized(q) == normalized(base))
        {
            queries.push(base.into());
        }
    }
    queries.truncate(3);
    for (title, ranking) in variants {
        if ranking && seen.insert(normalized(&title)) {
            titles.push(title);
        }
    }
    // Only invoke DLsite product-code lookup when local names yield no normal title queries and a single unambiguous code exists.
    let dlsite_code =
        if queries.is_empty() && dlsite_codes.len() == 1 { Some(dlsite_codes.remove(0)) } else { None };
    Ok(Input {
        titles,
        queries,
        direct_id: None,
        runtime_filtered,
        brands,
        dates,
        dlsite_code,
        dlsite_error: None,
    })
}
#[test]
fn shiina_rio_members_are_technical_and_do_not_trip_the_short_guard() {
    for member in
        ["Rio", "SysGraphic1.arc", "add01.ws2", "Graphic2.ARC", "Script.arc", "Rio/内部タイトル/readme.txt"]
    {
        assert!(prepare(member, &[member.into()]).unwrap().titles.is_empty(), "{member}");
        if !member.contains('/') {
            assert!(prepare(member, &[]).unwrap().titles.is_empty(), "{member}");
        }
    }
    let title = "虜ノ歪 ～音大卒の元歌姫が響かせる淫らな啼き声～";
    let hints =
        ["SysGraphic1.arc", "add01.ws2", "Rio", "Graphic2.arc", "Script.arc", "Rio/内部タイトル/readme.txt"]
            .map(|p| format!("{title}/{p}"));
    let input = prepare(title, &hints).unwrap();
    assert_eq!(input.titles, vec![clean_name(title)]);
    assert_eq!(rank(&input, vec![json!({"id":"v22600","title":title})])[0]["match"]["strength"], "strong");
    for (source, name) in [("善悪", "善悪"), ("[Key] AIR", "AIR")] {
        let input = prepare(source, &[]).unwrap();
        assert_eq!(
            rank(&input, vec![json!({"id":"v1","title":name,"developers":[{"name":"Key"}]})])[0]["match"]
                ["strength"],
            "review"
        );
    }
}
fn numbers(text: &str) -> Vec<String> {
    let s: String = text.nfkc().collect();
    static RE: OnceLock<Regex> = OnceLock::new();
    let mut values = RE
        .get_or_init(|| Regex::new(r"\d+|\b(?:II|III|IV|VI|VII|VIII|IX)\b|[弐参]").unwrap())
        .find_iter(&s)
        .map(|m| match m.as_str() {
            "II" | "弐" => "2".into(),
            "III" | "参" => "3".into(),
            "IV" => "4".into(),
            "VI" => "6".into(),
            "VII" => "7".into(),
            "VIII" => "8".into(),
            "IX" => "9".into(),
            n => n.into(),
        })
        .collect::<Vec<String>>();
    values.sort();
    values.dedup();
    values
}
/// A compact romanized filename can corroborate an exact full title, but cannot
/// establish identity by itself. Keep this out of ranking/strong-match thresholds.
pub fn corroborates_filename(query: &str, candidate: &Value) -> bool {
    if !query.is_ascii() || query.chars().any(char::is_whitespace) || query.len() < 6 {
        return false;
    }
    fn roman(s: &str) -> String {
        let s = replace(s, r"(?i)\[Ni\]|\(Ni\)", "2");
        normalized(&s)
            .replace("syou", "shou")
            .replace("syo", "sho")
            .replace("syu", "shu")
            .replace("sya", "sha")
            .replace("tyou", "chou")
            .replace("tyo", "cho")
            .replace("tyu", "chu")
            .replace("tya", "cha")
    }
    // An update archive such as "mamakano_ex_2" or "mamakanoex101" names the work plus a version.
    // Sequel digits stay ("haisonsyoujo2"); only a separated or 3+ digit version is dropped.
    let versionless = roman(&replace(query, r"(?i)(?:[_-](?:ver)?\d+|\d{3,})$", ""));
    let nq = roman(query);
    let mut names = vec![];
    for key in ["title", "alttitle"] {
        if let Some(s) = candidate[key].as_str() {
            names.push(s);
        }
    }
    if let Some(titles) = candidate["titles"].as_array() {
        for t in titles {
            if let Some(s) = t["latin"].as_str() {
                names.push(s);
            }
        }
    }
    names.into_iter().filter(|s| s.is_ascii()).any(|name| {
        let base = Regex::new(r"\s+[~～〜-]").unwrap().split(name).next().unwrap().trim();
        // "Mama x Kano EX" is written "mamakano" in filenames: a standalone x is a separator.
        let unseparated = |s: &str| roman(&replace(s, r"(?i)\s+x\s+", " "));
        [&nq, &versionless].into_iter().any(|q| {
            *q == roman(name) || *q == roman(base) || *q == unseparated(name) || *q == unseparated(base)
        })
    })
}
fn similarity(a: &str, b: &str) -> f64 {
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    if ac.len() < 4 || bc.len() < 4 {
        return 0.0;
    }
    let grams = |c: &[char]| c.windows(2).map(|x| (x[0], x[1])).collect::<HashSet<_>>();
    let aa = grams(&ac);
    let bb = grams(&bc);
    2.0 * aa.intersection(&bb).count() as f64 / (aa.len() + bb.len()) as f64
}
fn branded(query: &str) -> Option<(String, String)> {
    let re = Regex::new(r"^\[([^\]]+)\]\s+(.+)$").unwrap();
    let caps = re.captures(query)?;
    Some((caps[1].to_owned(), caps[2].to_owned()))
}
#[test]
fn single_brand_requires_developer_and_complete_title_and_preserves_short_guard() {
    let c = json!({"id":"v4","title":"CLANNAD","developers":[{"name":"Key"}]});
    let input = prepare("[Key] CLANNAD", &[]).unwrap();
    assert!(input.queries.contains(&"CLANNAD".into()));
    assert_eq!(input.titles, vec!["[Key] CLANNAD"]);
    assert_eq!(rank(&input, vec![c.clone()])[0]["match"]["strength"], "strong");
    assert_ne!(
        rank(&prepare("[Unknown] CLANNAD", &[]).unwrap(), vec![c.clone()])[0]["match"]["strength"],
        "strong"
    );
    assert_ne!(rank(&prepare("[Key] CLANNAD 2", &[]).unwrap(), vec![c])[0]["match"]["strength"], "strong");
    let short = json!({"id":"v36","title":"AIR","developers":[{"name":"Key"}]});
    assert_ne!(rank(&prepare("[Key] AIR", &[]).unwrap(), vec![short])[0]["match"]["strength"], "strong");
}
// A pure compilation is a release identity, never a group assembled from similar work names.
fn compilation(input: &Input, ranked: &[Value]) -> Option<Value> {
    let top = ranked.first()?;
    if top["match"]["score"].as_f64() != Some(99.0) || top["match"]["reason"] != "exact_release" {
        return None;
    }
    let tied: Vec<_> = ranked.iter().filter(|c| c["match"]["score"].as_f64() == Some(99.0)).collect();
    if !(2..=12).contains(&tied.len())
        || tied.iter().any(|c| c["match"]["reason"] != "exact_release" || c["match"]["primary"] == true)
    {
        return None;
    }
    if ranked.iter().any(|c| {
        candidate_names(c).iter().any(|name| input.titles.iter().any(|q| normalized(q) == normalized(name)))
    }) {
        return None;
    }
    // Release ranking can hide an exact alias (98), or independent main-title evidence (99).
    // Removing all releases makes this re-rank ineligible for compilation detection.
    let own: Vec<_> = ranked
        .iter()
        .cloned()
        .map(|mut c| {
            c.as_object_mut().unwrap().remove("release_matches");
            c
        })
        .collect();
    if rank(input, own).iter().any(|c| c["match"]["score"].as_f64().unwrap_or(0.0) >= 91.0) {
        return None;
    }
    // An uploader account is distribution metadata, not a brand claim.
    let mut labels = input.clone();
    let uploader = Regex::new(r"(?i)^sd\d+@\d+$").unwrap();
    labels.brands.retain(|b| !uploader.is_match(b));
    let mut release_id = None;
    let ids: HashSet<_> = tied.iter().filter_map(|c| c["id"].as_str()).collect();
    for candidate in ranked {
        let mut linked = false;
        for release in candidate["release_matches"].as_array().into_iter().flatten() {
            if !release["title"]
                .as_str()
                .is_some_and(|t| input.titles.iter().any(|q| normalized(q) == normalized(&clean_name(t))))
            {
                continue;
            }
            let id = release["id"].as_str().filter(|id| {
                id.starts_with('r') && id.len() > 1 && id[1..].bytes().all(|c| c.is_ascii_digit())
            })?;
            if release_id.is_some_and(|previous| previous != id) {
                return None;
            }
            release_id = Some(id);
            linked = true;
            let evidence = json!({"developers":release["producers"],"released":release["released"]});
            if (!labels.brands.is_empty() || !labels.dates.is_empty()) && !corroborated(&labels, &evidence) {
                return None;
            }
            // New searches retain the complete release membership; old evidence records links per work.
            if let Some(vns) = release["vns"].as_array() {
                let members: HashSet<_> = vns.iter().filter_map(|v| v["id"].as_str()).collect();
                if members.len() != vns.len() || members != ids {
                    return None;
                }
            }
        }
        if linked != ids.contains(candidate["id"].as_str()?) {
            return None;
        }
    }
    Some(json!({"release_id":release_id?,"vndb_ids":tied.iter().map(|c|&c["id"]).collect::<Vec<_>>()}))
}
pub fn rank(input: &Input, candidates: Vec<Value>) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut ranked = Vec::new();
    for mut candidate in candidates {
        let Some(id) = candidate["id"].as_str().map(str::to_owned) else {
            continue;
        };
        if !seen.insert(id.clone()) {
            continue;
        }
        let mut names: Vec<(String, bool)> = ["title", "alttitle"]
            .iter()
            .filter_map(|k| candidate[k].as_str().map(|s| (s.into(), false)))
            .collect();
        if let Some(titles) = candidate["titles"].as_array() {
            for title in titles {
                for key in ["title", "latin"] {
                    if let Some(s) = title[key].as_str() {
                        names.push((s.into(), false));
                    }
                }
            }
        }
        if let Some(aliases) = candidate["aliases"].as_array() {
            for s in aliases.iter().filter_map(Value::as_str) {
                names.push((s.into(), true));
            }
        }
        let mut best = 0.0_f64;
        let mut reason = "provider_result";
        let mut matched = String::new();
        let mut conflict = false;
        for query in &input.titles {
            let nq = normalized(query);
            for (name, alias) in &names {
                let nn = normalized(name);
                if nn.is_empty() {
                    continue;
                }
                let brand_exact = branded(query).is_some_and(|(brand, tail)| {
                    normalized(&tail) == nn
                        && candidate["developers"].as_array().is_some_and(|ds| {
                            ds.iter().any(|d| {
                                d["name"].as_str().is_some_and(|name| normalized(name) == normalized(&brand))
                            })
                        })
                });
                let exact = nq == nn || brand_exact;
                let mut score = if exact {
                    if *alias {
                        98.0
                    } else {
                        100.0
                    }
                } else {
                    85.0 * similarity(&nq, &nn)
                };
                let mut why = if brand_exact {
                    "exact_brand_title"
                } else if exact {
                    if *alias {
                        "exact_alias"
                    } else {
                        "exact_title"
                    }
                } else {
                    "similar_title"
                };
                if !exact && (nq.contains(&nn) || nn.contains(&nq)) {
                    score = 45.0
                        + 23.0
                            * (nq.chars().count().min(nn.chars().count()) as f64
                                / nq.chars().count().max(nn.chars().count()) as f64);
                    why = "different_subtitle";
                }
                // Local names often omit the provider's ～subtitle～. The main title alone is not enough:
                // the folder's brand or release date must agree with this very candidate.
                let base = main_title(name);
                let main = !exact
                    && base.len() < name.len()
                    && nq.chars().count() >= 4
                    && normalized(base) == nq
                    && corroborated(input, &candidate);
                if main {
                    score = 99.0;
                    why = "exact_main_title";
                }
                let mismatch = !exact && numbers(query) != numbers(if main { base } else { name });
                if mismatch {
                    score = score.min(42.0);
                    why = "number_conflict";
                }
                if score > best {
                    best = score;
                    reason = why;
                    matched = name.clone();
                    conflict = mismatch;
                }
            }
        }
        let mut primary = false;
        if let Some(releases) = candidate["release_matches"].as_array() {
            for release in releases {
                if let Some(title) = release["title"].as_str() {
                    if input.titles.iter().any(|q| normalized(q) == normalized(&clean_name(title)))
                        && best < 100.0
                    {
                        // A compilation named after one of its works ("君が望む永遠 ～Enhanced Edition R～") belongs to that work.
                        // The rest of the name must not start with a number ("Foo 2 Box" is not an edition of "Foo"),
                        // except an anniversary ("10th Anniversary edition", "15周年").
                        let nr = normalized(&clean_name(title));
                        let anniversary = Regex::new(r"^\d+(?:st|nd|rd|th|周年)").unwrap();
                        let lead =
                            names.iter().filter(|(_, alias)| !alias).map(|(n, _)| normalized(n)).any(|nn| {
                                nn.chars().count() >= 4
                                    && nr.strip_prefix(nn.as_str()).is_some_and(|rest| {
                                        !rest.is_empty()
                                            && (!rest.starts_with(|c: char| c.is_ascii_digit())
                                                || anniversary.is_match(rest))
                                    })
                            });
                        if best < 99.0 || lead {
                            best = if lead { 100.0 } else { 99.0 };
                            reason = "exact_release";
                            matched = title.into();
                            conflict = false;
                            primary = lead;
                        }
                    }
                }
            }
        }
        if let Some(titles) = candidate["confirmed_titles"].as_array() {
            for title in titles.iter().filter_map(|v| v["title"].as_str()) {
                if input.titles.iter().any(|q| normalized(q) == normalized(title)) && best < 105.0 {
                    best = 105.0;
                    reason = "confirmed_title";
                    matched = title.into();
                    conflict = false;
                }
            }
        }
        if input.direct_id.as_deref() == Some(&id) {
            best = 110.0;
            reason = "direct_id";
        }
        // A person's own confirmation or an explicit VNDB id outweighs folder labels.
        if best >= 90.0
            && !matches!(reason, "confirmed_title" | "direct_id")
            && contradicted(input, &candidate)
        {
            best = 90.0;
            reason = "release_conflict";
        }
        candidate["match"] = json!({"score":best.round(),"reason":reason,"matched_title":matched,"number_conflict":conflict,"strength":"review"});
        if primary && reason == "exact_release" {
            candidate["match"]["primary"] = json!(true);
        }
        ranked.push(candidate);
    }
    ranked.sort_by(|a, b| {
        b["match"]["score"].as_f64().unwrap().total_cmp(&a["match"]["score"].as_f64().unwrap())
    });
    // An exact title outranks another work matched only through its main title (e.g. the sequel "X -Prelude to War-").
    let exact_first = ranked.first().is_some_and(|c| {
        c["match"]["reason"].as_str().is_some_and(|r| r.starts_with("exact") && r != "exact_main_title")
    });
    // The work a compilation is named after outranks the other works on that same release.
    let primary_first = ranked.first().is_some_and(|c| c["match"]["primary"] == true);
    let sibling =
        |c: &Value| primary_first && c["match"]["reason"] == "exact_release" && c["match"]["primary"] != true;
    let runner_up = ranked
        .iter()
        .skip(1)
        .filter(|c| !(exact_first && c["match"]["reason"] == "exact_main_title") && !sibling(c))
        .find_map(|c| c["match"]["score"].as_f64())
        .unwrap_or(0.0);
    if let Some(first) = ranked.first_mut() {
        let score = first["match"]["score"].as_f64().unwrap();
        let short = input.titles.iter().any(|t| {
            normalized(&branded(t).map(|(_, tail)| tail).unwrap_or_else(|| t.clone())).chars().count() < 4
        });
        let partial = input.runtime_filtered && first["match"]["reason"] == "exact_main_title";
        if partial {
            first["match"]["reason"] = json!("different_subtitle");
        }
        if score >= 98.0 && score - runner_up >= 8.0 && (!short || input.direct_id.is_some()) && !partial {
            first["match"]["strength"] = json!("strong");
        }
        if score >= 98.0 && score - runner_up < 8.0 {
            first["match"]["ambiguous"] = json!(true);
        }
    }
    if let Some(bundle) = compilation(input, &ranked) {
        let first = &mut ranked[0]["match"];
        first["compilation"] = bundle;
        first["strength"] = json!("strong");
        first["ambiguous"] = json!(false);
    }
    ranked.truncate(20);
    ranked
}

/// VNDB Kana base URL. GALROON_VNDB_API overrides it so acceptance tests can inject provider outages.
pub fn vndb_api() -> String {
    std::env::var("GALROON_VNDB_API")
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "https://api.vndb.org/kana".into())
        .trim_end_matches('/')
        .to_string()
}
struct Provider {
    client: reqwest::Client,
    cache: HashMap<String, (Instant, Value)>,
}
static PROVIDER: OnceLock<tokio::sync::Mutex<Provider>> = OnceLock::new();
pub(crate) async fn known_artwork(url: &str) -> bool {
    let Some(provider) = PROVIDER.get() else {
        return false;
    };
    provider.lock().await.cache.values().any(|(_, data)| crate::artwork::referenced(data, url))
}
/// Resolve a bare DLsite product code into normal title queries when local names are insufficient.
/// Any network, HTTP or parse error is recorded on `input.dlsite_error` so matching falls back to review.
pub async fn resolve_dlsite(input: &mut Input) {
    resolve_dlsite_at(input, None).await;
}
pub(crate) async fn resolve_dlsite_at(input: &mut Input, base: Option<&str>) {
    if !input.queries.is_empty() || input.direct_id.is_some() || input.dlsite_error.is_some() {
        return;
    }
    let Some(code) = input.dlsite_code.clone() else {
        return;
    };
    let looked = match base {
        Some(base) => crate::dlsite::lookup_at(base, &code).await,
        None => crate::dlsite::lookup(&code).await,
    };
    match looked {
        Ok(product) => match prepare(&product.title, &[]) {
            Ok(resolved) if !resolved.queries.is_empty() && resolved.direct_id.is_none() => {
                input.titles = resolved.titles;
                input.queries = resolved.queries;
                for brand in resolved.brands {
                    if !input.brands.contains(&brand) {
                        input.brands.push(brand);
                    }
                }
                for date in resolved.dates {
                    if !input.dates.contains(&date) {
                        input.dates.push(date);
                    }
                }
            }
            _ => {
                input.dlsite_error = Some(format!("DLsite returned no usable title for {code}"));
            }
        },
        Err(err) => {
            input.dlsite_error = Some(err);
        }
    }
}
pub async fn search(mut input: Input) -> Result<Value, String> {
    resolve_dlsite(&mut input).await;
    let shared = PROVIDER.get_or_init(|| {
        tokio::sync::Mutex::new(Provider { client: reqwest::Client::new(), cache: HashMap::new() })
    });
    let mut provider = tokio::time::timeout(Duration::from_secs(12), shared.lock())
        .await
        .map_err(|_| "Another VNDB search is running. Try again shortly.".to_string())?;
    retrieve(&input, &mut provider, &format!("{}/vn", vndb_api()), Duration::from_millis(1600)).await
}
/// Background automatic matching waits for the shared VNDB provider instead of failing on contention.
pub async fn search_queued(mut input: Input) -> Result<Value, String> {
    resolve_dlsite(&mut input).await;
    let shared = PROVIDER.get_or_init(|| {
        tokio::sync::Mutex::new(Provider { client: reqwest::Client::new(), cache: HashMap::new() })
    });
    let mut provider = shared.lock().await;
    retrieve(&input, &mut provider, &format!("{}/vn", vndb_api()), Duration::from_millis(1600)).await
}
/// Exact work lookup shares search's provider cache, request spacing and field shape.
pub async fn fetch_work(id: &str) -> Result<Value, String> {
    if !id.strip_prefix('v').is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())) {
        return Err("Invalid VNDB work identifier".into());
    }
    let shared = PROVIDER.get_or_init(|| {
        tokio::sync::Mutex::new(Provider { client: reqwest::Client::new(), cache: HashMap::new() })
    });
    let mut provider = shared.lock().await;
    provider.cache.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(600));
    let data = request(
        &mut provider,
        &format!("{}/vn", vndb_api()),
        json!({"filters":["id","=",id],"sort":"id","fields":WORK_FIELDS,"results":30}),
        Duration::from_millis(1600),
    )
    .await?;
    data["results"]
        .as_array()
        .and_then(|rows| rows.iter().find(|v| v["id"] == id))
        .cloned()
        .ok_or_else(|| "VNDB work not found".into())
}
const WORK_FIELDS: &str = "title,alttitle,titles.title,titles.latin,aliases,description,image.url,released,developers.name,developers.original,tags.name";
async fn request(
    provider: &mut Provider,
    endpoint: &str,
    body: Value,
    spacing: Duration,
) -> Result<Value, String> {
    let key = format!("{endpoint}:{body}");
    if let Some((_, data)) = provider.cache.get(&key) {
        return Ok(data.clone());
    }
    crate::vndb_rate::wait(spacing).await;
    let result = provider.client.post(endpoint).timeout(Duration::from_secs(8)).json(&body).send().await;
    let data = match result {
        Ok(response) if response.status().is_success() => {
            response.json::<Value>().await.map_err(|_| "VNDB returned an unreadable response".to_string())?
        }
        Ok(response) => return Err(format!("VNDB returned {}. Try again later.", response.status())),
        Err(_) => return Err("VNDB could not be reached within 8 seconds. Try again later.".into()),
    };
    if !data["results"].is_array() {
        return Err("VNDB returned no results field".into());
    }
    if provider.cache.len() >= 32 {
        provider.cache.clear();
    }
    provider.cache.insert(key, (Instant::now(), data.clone()));
    Ok(data)
}
// VNDB compares `id` with one value; several ids must be OR-ed.
fn id_filter(ids: &[String]) -> Value {
    if let [id] = ids {
        json!(["id", "=", id])
    } else {
        let mut f = vec![json!("or")];
        f.extend(ids.iter().map(|id| json!(["id", "=", id])));
        Value::Array(f)
    }
}
async fn retrieve(
    input: &Input,
    provider: &mut Provider,
    endpoint: &str,
    spacing: Duration,
) -> Result<Value, String> {
    let queries = if let Some(id) = &input.direct_id { vec![id.clone()] } else { input.queries.clone() };
    let mut candidates = Vec::new();
    let mut searched = Vec::new();
    let mut incomplete = false;
    let mut warning = None;
    provider.cache.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(600));
    // Up to three work queries, one release query and one batched work lookup.
    for (index, query) in queries.into_iter().enumerate() {
        let filter = if input.direct_id.is_some() { "id" } else { "search" };
        let body = json!({"filters":[filter,"=",query],"sort":if filter=="id"{"id"}else{"searchrank"},"fields":WORK_FIELDS,"results":30});
        let data = match request(provider, endpoint, body, spacing).await {
            Ok(data) => data,
            Err(message) => {
                if candidates.is_empty() {
                    return Err(message);
                }
                warning = Some(message);
                incomplete = true;
                break;
            }
        };
        searched.push(query.clone());
        incomplete |= data["more"].as_bool().unwrap_or(false);
        candidates.extend(data["results"].as_array().unwrap().iter().cloned());
        if rank(input, candidates.clone()).first().is_some_and(|c| c["match"]["strength"] == "strong") {
            break;
        }
        if index == 0 && input.direct_id.is_none() {
            let release_url = format!("{}/release", endpoint.trim_end_matches("/vn"));
            // A full page (VNDB's maximum): popular names have dozens of editions, and a partial page forces review.
            let body = json!({"filters":["search","=",query],"sort":"searchrank","fields":"title,alttitle,vns.id,released,producers.name,producers.original,producers.developer,producers.publisher,images.url,images.type","results":100});
            let releases = match request(provider, &release_url, body, spacing).await {
                Ok(data) => data,
                Err(message) => {
                    if candidates.is_empty() {
                        return Err(message);
                    }
                    warning = Some(message);
                    incomplete = true;
                    break;
                }
            };
            incomplete |= releases["more"].as_bool().unwrap_or(false);
            let mut links: HashMap<String, Vec<Value>> = HashMap::new();
            for release in releases["results"].as_array().unwrap() {
                let exact = ["title", "alttitle"].iter().filter_map(|k| release[k].as_str()).find(|title| {
                    input.titles.iter().any(|q| normalized(q) == normalized(&clean_name(title)))
                });
                if let Some(title) = exact {
                    if let Some(vns) = release["vns"].as_array() {
                        incomplete |= vns.len() > 30;
                        for vn in vns.iter().take(30) {
                            if let Some(id) = vn["id"].as_str() {
                                links.entry(id.into()).or_default().push(json!({"id":release["id"],"title":title,"release_title":release["title"],"alttitle":release["alttitle"],"released":release["released"],"producers":release["producers"],"images":release["images"],"vns":release["vns"]}));
                            }
                        }
                    }
                }
            }
            // Fetch every linked work before considering a compilation admission.
            let ids: Vec<String> = links
                .keys()
                .filter(|id| !candidates.iter().any(|c| c["id"].as_str() == Some(id.as_str())))
                .cloned()
                .collect();
            if !ids.is_empty() {
                let body =
                    json!({"filters":id_filter(&ids[..ids.len().min(30)]),"fields":WORK_FIELDS,"results":30});
                match request(provider, endpoint, body, spacing).await {
                    Ok(data) => {
                        incomplete |= data["more"].as_bool().unwrap_or(false) || ids.len() > 30;
                        candidates.extend(data["results"].as_array().unwrap().iter().cloned());
                    }
                    Err(message) => {
                        warning = Some(message);
                        incomplete = true;
                        break;
                    }
                }
            }
            incomplete |= links.keys().any(|id| !candidates.iter().any(|c| c["id"].as_str() == Some(id)));
            for candidate in &mut candidates {
                if let Some(id) = candidate["id"].as_str() {
                    if let Some(matches) = links.get(id) {
                        candidate["release_matches"] = json!(matches);
                    }
                }
            }
            if rank(input, candidates.clone()).first().is_some_and(|c| c["match"]["strength"] == "strong") {
                break;
            }
        }
    }
    let mut results = rank(input, candidates);
    if incomplete {
        for c in &mut results {
            c["match"]["strength"] = json!("review");
        }
    }
    let mut out = json!({"algorithm_version":ALGORITHM_VERSION,"results":results,"searched":searched,"titles":input.titles,"incomplete":incomplete,"warning":warning,"needs_title":input.queries.is_empty()&&input.direct_id.is_none()});
    if let Some(code) = &input.dlsite_code {
        out["dlsite_code"] = json!(code);
    }
    if let Some(err) = &input.dlsite_error {
        out["dlsite_error"] = json!(err);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bonus_crack_and_code_members_add_no_competing_title() {
        // Real member names from a NAS library; `names` are the matched work's and the folder's own names.
        let amatsu = ["アマツツミ", "Amatsutsumi"];
        for member in [
            "Bonus",
            "修正プログラム",
            "Wallpaper",
            "AlphaROM Cracker x2",
            "UchiAruji Crak",
            "FlipRun CrakV2",
            "APT-183",
            "has_0116p",
            "09809cb540551d3e97cbfa174be33bed",
            "patch_ss_101",
            "tsubaki_wallpaper",
            "特典データ",
            "アマツツミ 同梱特典 アマツツミサウンドトラック",
            "アマツツミ ヘッダー & アイコン",
            "(FN輸入) (18禁ゲーム) [191025] [戯画] アマツツミ",
            "アマツツミ (mdf+mds+rr3) ※自炊",
            "『アマツツミ』パッチver1.0.1",
            "アマツツミ + Original Soundtrack + Song Collection",
        ] {
            assert!(ancillary_member(member, &amatsu), "{member}");
        }
        for member in [
            "エッチな皇女バニーのご奉仕",
            "アマツツミ2 特典",
            "アマツツミ ファンディスク",
            "Song of Saya",
            "Boku Sensei Crak",
            "オリジナルデジタルコンテンツ『美少女探偵アリアンナ』",
        ] {
            assert!(!ancillary_member(member, &amatsu), "{member}");
        }
        assert!(names_with_extras("恋愛×ロワイアル + Bonus", &["恋愛×ロワイアル"]));
        assert!(names_with_extras(
            "癒しの女神の実験台(モルモット) ヘッダー&アイコン",
            &["癒しの女神の実験台（モルモット）"]
        ));
        // The resource's own name never passes on bonus words or a code name alone.
        assert!(!names_with_extras("Bonus", &amatsu));
        assert!(!names_with_extras("KOIROWA_AS1", &amatsu));
    }
    #[test]
    fn ancillary_names_do_not_become_competing_titles_or_sequel_numbers() {
        for (query, hints, expected) in [
            ("マガルミナ", vec!["マガルミナ/magalumina_patch_v1_10.zip"], vec!["マガルミナ", "magalumina"]),
            (
                "宿りし乙女の誓いと魔法",
                vec!["1326550/宿りし乙女の誓いと魔法 修正パッチVer1.01 (files).rar"],
                vec!["宿りし乙女の誓いと魔法"],
            ),
            (
                "Actual Title",
                vec![
                    "Actual Title/Sofmap/Sofmap.wav",
                    "Actual Title/ysbin/yst00000.ybn",
                    "Actual Title/updchk/bn.ypf",
                    "Actual Title/INH450.mds",
                    "Actual Title/html/images/colorbox/ie/border.png",
                ],
                vec!["Actual Title"],
            ),
            (
                "ダウニャーさんと飼い主くん",
                vec![
                    "ダウニャーさんと飼い主くん/ダウニャーさんと飼い主くん_特典ASMR/wave/03.Track.wav",
                    "ダウニャーさんと飼い主くん_主題歌マキシ音源",
                ],
                vec!["ダウニャーさんと飼い主くん"],
            ),
        ] {
            let h: Vec<_> = hints.into_iter().map(str::to_string).collect();
            assert_eq!(prepare(query, &h).unwrap().titles, expected);
        }
        assert_eq!(clean_name("Game 2 -After Story-"), "Game 2 -After Story-");
        assert_eq!(clean_name("[230428] [あざらしそふと] アマカノ2 ＋ + Tokuten Voice"), "アマカノ2+");
        assert_eq!(clean_name("[200424] [あざらしそふと] アマカノ2 + Bonus + Update 1.1"), "アマカノ2");
        assert_eq!(clean_name("[240830][1278460][あざらしそふと] アマナツ＋ DL版 (files)"), "アマナツ+");
    }
    #[test]
    fn a_plus_suffix_names_a_different_work() {
        let works = || {
            vec![
                json!({"id":"v34848","title":"Amanatsu","alttitle":"アマナツ","released":"2022-08-26","developers":[{"name":"あざらしそふと"}]}),
                json!({"id":"v47551","title":"Amanatsu+","alttitle":"アマナツ＋","released":"2024-04-12","developers":[{"name":"あざらしそふと"}]}),
            ]
        };
        for (folder, id) in [
            ("[220826][1178934][あざらしそふと] アマナツ DL版 (files).rar", "v34848"),
            ("[240830][1278460][あざらしそふと] アマナツ＋ DL版 (files)", "v47551"),
        ] {
            let r = rank(&prepare(folder, &[]).unwrap(), works());
            assert_eq!(r[0]["id"], id);
            assert_eq!(r[0]["match"]["strength"], "strong", "{folder}");
        }
        let amakano = || {
            vec![
                json!({"id":"v26307","title":"Amakano 2","alttitle":"アマカノ２","released":"2020-04-24","developers":[{"name":"あざらしそふと"}]}),
                json!({"id":"v31813","title":"Amakano 2+","alttitle":"アマカノ２＋","released":"2023-04-28","developers":[{"name":"あざらしそふと"}]}),
            ]
        };
        for (folder, id) in [
            ("[200424] [あざらしそふと] アマカノ2 + Bonus + Update 1.1", "v26307"),
            ("[230428] [あざらしそふと] アマカノ2 ＋ + Tokuten Voice", "v31813"),
            ("アマカノ2+ ソフマップ特典", "v31813"),
        ] {
            let r = rank(&prepare(folder, &[]).unwrap(), amakano());
            assert_eq!(r[0]["id"], id, "{folder}");
            assert_eq!(r[0]["match"]["strength"], "strong", "{folder}");
        }
        assert!(prepare("Actual Title", &["Other Game/data.xp3".into()])
            .unwrap()
            .titles
            .contains(&"Other Game".into()));
    }
    #[test]
    fn compact_romanized_filenames_only_corroborate_the_same_full_identity() {
        let c = json!({"id":"v53486","title":"Haison Shoujo [Ni] ~Kageri Sasou Hime no Hako~"});
        assert!(corroborates_filename("haisonsyoujo2", &c));
        for wrong in ["haisonsyoujo", "haisonsyoujo3", "haisonsyoujo2afterstory"] {
            assert!(!corroborates_filename(wrong, &c));
        }
        assert_ne!(rank(&prepare("haisonsyoujo2", &[]).unwrap(), vec![c])[0]["match"]["strength"], "strong");
    }
    fn candidate(id: &str, name: &str) -> Value {
        json!({"id":id,"title":name})
    }
    #[test]
    fn runtime_layouts_do_not_compete_with_exact_work_titles() {
        for member in ["Moon Garden/Data/Lib/RenderDX.dll","Moon Garden/data/pac/update1.ypf","Moon Garden/Setup/AppData/DLL/sharplinear.pso","Moon Garden/Setup/AppData/GameData/data0.pack","Moon Garden/Setup/AppData/SaveData/SavePath.txt","Moon Garden/Document/COPYING","Moon Garden/Document/Manual.chm","Moon Garden/program files/Studio/MoonGarden_Data/MonoBleedingEdge/etc/mono/4.5/Browsers/Compat.browser","Moon Garden/MoonGarden_Data/Mono/etc/mono/4.0/DefaultWsdlHelpGenerator.aspx","Moon Garden/MoonGarden_Data/Managed/UnityEngine.UnityWebRequestTextureModule.xml"]{
            for path in [member.to_string(),member.replace('/',"\\")]{
                let input=prepare("Moon Garden",&[path.clone()]).unwrap();assert!(input.runtime_filtered,"{path}");
                assert_eq!(input.titles,vec!["Moon Garden"],"{path}");assert_eq!(input.queries,vec!["Moon Garden"],"{path}");
                let result=json!({"results":rank(&input,vec![candidate("v1","Moon Garden")]),"titles":input.titles});
                assert_eq!(crate::automatch::review_reason(&result),None,"{path}");
            }
        }
    }
    #[test]
    fn runtime_words_do_not_hide_work_names_or_archived_members() {
        for title in ["DLL", "Lib", "mono", "Document", "GameData"] {
            let input = prepare(title, &[format!("{title}/game.exe")]).unwrap();
            assert!(!input.runtime_filtered);
            assert!(input.titles.contains(&title.to_string()));
        }
        for member in [
            "Moon Garden/Other Story/Data/Lib/RenderDX.dll",
            "Moon Garden/Data/Lib/Other Story.rar",
            "Moon Garden/Setup/AppData/Other Story.zip",
            "Moon Garden/MoonGarden_Data/Mono/Other Story.7z",
        ] {
            let input = prepare("Moon Garden", &[member.into()]).unwrap();
            assert!(input.titles.iter().any(|t| t == "Other Story"), "{member}: {:?}", input.titles);
            let result =
                json!({"results":rank(&input,vec![candidate("v1","Moon Garden")]),"titles":input.titles});
            assert!(crate::automatch::review_reason(&result).is_some(), "{member}");
        }
        assert_eq!(prepare("Fate/stay night", &[]).unwrap().titles, vec!["Fate/stay night"]);
    }
    #[test]
    fn runtime_cleanup_does_not_promote_a_missing_subtitle() {
        let work = json!({"id":"v1","title":"Moon Garden ~A New Story~","developers":[{"name":"Studio"}]});
        let input = prepare("Moon Garden", &["[Studio] Moon Garden/Data/Lib/Graphics.dll".into()]).unwrap();
        let result = json!({"results":rank(&input,vec![work]),"titles":input.titles});
        assert_eq!(result["results"][0]["match"]["strength"], "review");
        assert_eq!(
            crate::automatch::review_reason(&result).as_deref(),
            Some("Only a partial title matches; the subtitle or edition needs confirmation.")
        );
    }
    #[test]
    fn runtime_cleanup_keeps_short_sequel_and_incomplete_search_guards() {
        let input = prepare("AIR", &["AIR/Data/Lib/Graphics.dll".into()]).unwrap();
        assert_eq!(rank(&input, vec![candidate("v1", "AIR")])[0]["match"]["strength"], "review");
        let input = prepare("Moon Garden 2", &["Moon Garden 2/Data/Lib/Graphics.dll".into()]).unwrap();
        assert_eq!(rank(&input, vec![candidate("v1", "Moon Garden")])[0]["match"]["strength"], "review");
        let input = prepare("Moon Garden", &["Moon Garden/Data/Lib/Graphics.dll".into()]).unwrap();
        let results = rank(&input, vec![candidate("v1", "Moon Garden")]);
        assert!(crate::automatch::review_reason(
            &json!({"results":results,"titles":input.titles,"incomplete":true})
        )
        .is_some());
    }
    #[test]
    fn main_title_needs_brand_or_date_corroboration() {
        let mama = json!({"id":"v59911","title":"Mama x Kano EX ~Ryoushu~","alttitle":"ママ×カノEX ～領主貴族に嫁ぎたくない娘の為に～","released":"2025-12-19","developers":[{"name":"Shibasoft","original":"しばそふと"}]});
        let input = prepare(
            "ママ×カノEX 豪華限定版 + Vocal CD + Update",
            &["[251219] [しばそふと] ママ×カノEX 豪華限定版 + Vocal CD + Update".into()],
        )
        .unwrap();
        assert_eq!(input.brands, vec!["しばそふと"]);
        assert_eq!(input.dates, vec!["2025-12-19"]);
        let r = rank(&input, vec![mama.clone()]);
        assert_eq!(r[0]["match"]["reason"], "exact_main_title");
        assert_eq!(r[0]["match"]["strength"], "strong");
        // Same name without brand or date evidence stays a review case.
        let bare = prepare("ママ×カノEX", &[]).unwrap();
        assert_eq!(rank(&bare, vec![mama.clone()])[0]["match"]["strength"], "review");
        // A different brand and date do not corroborate.
        let other = prepare("x", &["[240101] [Other] ママ×カノEX".into()]).unwrap();
        let mut o = other.clone();
        o.titles = vec!["ママ×カノEX".into()];
        assert_eq!(rank(&o, vec![mama.clone()])[0]["match"]["strength"], "review");
        // Two series entries sharing the main title and brand are ambiguous, never strong.
        let twin = json!({"id":"v2","title":"ママ×カノEX ～別の話～","released":"2026-01-01","developers":[{"name":"Shibasoft","original":"しばそふと"}]});
        let brand_only = prepare("x", &["[しばそふと] [x] ママ×カノEX".into()]).unwrap();
        let mut b = brand_only.clone();
        b.titles = vec!["ママ×カノEX".into()];
        let r = rank(&b, vec![mama.clone(), twin]);
        assert_ne!(r[0]["match"]["strength"], "strong");
        // Sequel numbers still conflict.
        let sequel = json!({"id":"v3","title":"猫忍えくすはーとSPIN! 3 ～x～","released":"2025-11-28","developers":[{"name":"Whirlpool"}]});
        let two = prepare("x", &["[251128] [Whirlpool] 猫忍えくすはーとSPIN! 2".into()]).unwrap();
        let mut t = two.clone();
        t.titles = vec!["猫忍えくすはーとSPIN! 2".into()];
        assert_ne!(rank(&t, vec![sequel])[0]["match"]["strength"], "strong");
        // An exact title beats a sibling that only shares the main title.
        let unravel =
            prepare("x", &["[240329][1261651][Archive] アンラベル・トリガー DL版 (files).rar".into()])
                .unwrap();
        let mut u = unravel.clone();
        u.titles = vec!["アンラベル・トリガー".into()];
        let r = rank(
            &u,
            vec![
                json!({"id":"v55273","title":"アンラベル・トリガー -Prelude to War-","released":"2025-07-25","developers":[{"name":"Archive"}]}),
                json!({"id":"v47547","title":"アンラベル・トリガー","released":"2024-03-29","developers":[{"name":"Archive"}]}),
            ],
        );
        assert_eq!(r[0]["id"], "v47547");
        assert_eq!(r[0]["match"]["strength"], "strong");
        // Update archives corroborate the romanized title.
        assert!(corroborates_filename("mamakano_ex_2", &mama));
        assert!(corroborates_filename("mamakanoex101", &mama));
    }
    #[test]
    fn bonus_only_files_accepts_monkeys_audio_rip_and_clutter() {
        let folder =
            "[211029][1142944][HARUKAZE] Monkeys!! パッケージ版 予約特典 主題歌フルコーラスCD (wav+cue+log)";
        let mut files: Vec<_> = ["wav", "cue", "log"]
            .into_iter()
            .map(|ext| (format!("{folder}/Monkeys！！予約特典主題歌フルコーラスCD.{ext}"), ext.into()))
            .collect();
        files.extend([
            (format!("{folder}.rar"), "rar".into()),
            ("readme.txt".into(), "txt".into()),
            ("cover.png".into(), "png".into()),
        ]);
        assert!(bonus_only_files(&files));
    }
    #[test]
    fn bonus_only_files_accepts_unpacked_audio_and_normalized_names() {
        for separator in ["/", "\\"] {
            let files = [("01.wav", "wav"), ("cover.png", "png"), ("readme.txt", "txt")]
                .map(|(name, ext)| (format!("作品 限定版音声特典{separator}{name}"), ext.into()));
            assert!(bonus_only_files(&files));
        }
        assert!(bonus_only_files(&[("ﾄﾞﾗﾏＣＤ（ＦＬＡＣ＋ＣＵＥ）.zip".into(), "zip".into())]));
        for ext in ["wav", "flac", "mp3", "ogg", "m4a", "ape", "tak", "cue", "log", "mp4", "mkv", "pdf"] {
            assert!(bonus_only_files(&[(format!("特典/track.{ext}"), ext.into())]), "{ext}");
        }
    }
    #[test]
    fn bonus_only_files_requires_audio_markers_on_archive_names() {
        for archive in [
            "[260731][1368659][ガールズソフトウェア] くりくりクリニック～新人ナースの育て方～ DL&特典 (files).rar",
            "(18禁ゲーム) [250530] [CloverGAME] メイドちゃんは迷途ちゅう 特典付き限定版 + Theme Song + Drama CD.rar",
            "特典 (wav)/game.rar", "特典 (wav)\\game.rar", "特典 (wave).rar",
        ] {
            assert!(!bonus_only_files(&[(archive.into(),"rar".into()),("cover.png".into(),"png".into()),("readme.txt".into(),"txt".into())]),"{archive}");
        }
        for ext in ["rar", "7z", "zip"] {
            for marker in ["(WAV)", "(flac)", "(mp3)", "(ogg)", "(ape)", "(tak)", "wav+cue", "FLAC+CUE"] {
                assert!(bonus_only_files(&[(format!("特典 {marker}.{ext}"), ext.into())]), "{marker}.{ext}");
            }
        }
    }
    #[test]
    fn bonus_only_files_rejects_game_files_and_paths_without_bonus_words() {
        for ext in ["exe", "iso", "bin", "mdf", "mds", "img", "dat"] {
            assert!(
                !bonus_only_files(&[
                    ("特典/track.wav".into(), "wav".into()),
                    (format!("特典/game.{ext}"), ext.into())
                ]),
                "{ext}"
            );
        }
        // The outer resource's "+ 同梱特典" label is not part of these inner paths.
        assert!(!bonus_only_files(&[("game/track.wav".into(), "wav".into())]));
        assert!(!bonus_only_files(&[
            ("特典/track.wav".into(), "wav".into()),
            ("track.wav".into(), "wav".into())
        ]));
    }
    #[test]
    fn bonus_only_files_rejects_empty_and_clutter_only_lists() {
        assert!(!bonus_only_files(&[]));
        let clutter: Vec<_> =
            ["txt", "nfo", "url", "png", "jpg", "jpeg", "gif", "webp", "ini", "htm", "html", "md5", "sfv"]
                .into_iter()
                .map(|ext| (format!("特典.{ext}"), ext.into()))
                .collect();
        assert!(!bonus_only_files(&clutter));
        let mut files = clutter;
        files.push(("特典.wav".into(), "wav".into()));
        assert!(bonus_only_files(&files));
    }
    #[test]
    fn bonus_archives_reduce_to_their_work_and_short_titles_stay_review() {
        assert_eq!(
            clean_name("[240830][1297042][WAFFLE] 善悪 フルHDリマスター版 Webアンケート特典 (files).rar"),
            "善悪"
        );
        assert_eq!(
            clean_name(
                "[241025][1297034][WAFFLE] 恋愛弱者な幼馴染少女と恋愛強者な彼女 エッチな音声データ (ogg).rar"
            ),
            "恋愛弱者な幼馴染少女と恋愛強者な彼女"
        );
        assert_eq!(clean_name("[241025][1305021][WAFFLE] 奴隷姫騎士と奴隷侍女とのスローライフ アニメ追加版 オフィシャル通販特典 「奴隷たちとの畑づくり」 (files).rar"), "奴隷姫騎士と奴隷侍女とのスローライフ");
        assert!(bonus_name("善悪 フルHDリマスター版 Webアンケート特典 (files)"));
        let zenaku = json!({"id":"v20672","title":"Zen'aku","alttitle":"善悪","released":"2017-07-28","developers":[{"name":"Waffle"}]});
        // Short titles stay review cases even when the brand agrees (same rule as "[Key] AIR").
        let with_brand = prepare(
            "善悪 フルHDリマスター版 Webアンケート特典 (files)",
            &["[240830][1297042][WAFFLE] 善悪 フルHDリマスター版 Webアンケート特典 (files).rar".into()],
        )
        .unwrap();
        assert_eq!(rank(&with_brand, vec![zenaku])[0]["match"]["strength"], "review");
    }
    #[test]
    fn same_name_from_another_maker_and_year_is_not_admitted() {
        let silhouette = json!({"id":"v6366","title":"Koi☆Katsu!","alttitle":"コイ☆カツ！","released":"2011-02-25","developers":[{"name":"Silhouette"}]});
        let input = prepare(
            "コイカツ！ 予約特典 魔法少女衣装データ",
            &["(18禁ゲーム) [180427] [ILLUSION] コイカツ！ 予約特典 魔法少女衣装データ.rar".into()],
        )
        .unwrap();
        let r = rank(&input, vec![silhouette.clone()]);
        assert_eq!(r[0]["match"]["reason"], "release_conflict");
        assert_ne!(r[0]["match"]["strength"], "strong");
        // Either the brand or the date agreeing keeps an exact title admissible.
        let same_brand = prepare("x", &["[180427] [Silhouette] コイ☆カツ！".into()]).unwrap();
        let mut b = same_brand.clone();
        b.titles = vec!["コイ☆カツ！".into()];
        assert_eq!(rank(&b, vec![silhouette])[0]["match"]["strength"], "strong");
    }
    #[test]
    fn remakes_found_through_a_release_get_that_release() {
        let input = prepare(
            "下級生リメイク 豪華版",
            &["[251219] [FG REMAKE] 下級生リメイク 豪華版 + Voice Drama + Tokuten".into()],
        )
        .unwrap();
        let release = |id: &str, alt: &str| json!({"id":id,"title":alt,"release_title":"Kakyuusei Remake - Package Edition","alttitle":alt,"released":"2025-12-19","producers":[{"name":"FG Remake"}],"images":[{"type":"dig","url":"https://t.vndb.org/cv/83/115383.jpg"}]});
        let work = json!({"id":"v2341","title":"Kakyuusei","alttitle":"下級生","image":{"url":"old.jpg"},"release_matches":[release("r163685","下級生リメイク ダウンロード豪華版"),release("r140695","下級生リメイク パッケージ版")]});
        let ranked = rank(&input, vec![work]);
        assert_eq!(ranked[0]["match"]["reason"], "exact_release");
        let r = remake_release(&input, &ranked[0]).unwrap();
        assert_eq!(r["id"], "r140695");
        let card = release_card(&ranked[0], &r);
        assert_eq!(card["original_title"], "下級生リメイク");
        assert_eq!(card["title"], "Kakyuusei Remake");
        assert_eq!(card["released"], "2025-12-19");
        assert_eq!(card["developer"], "FG Remake");
        assert_eq!(card["cover"], "https://t.vndb.org/cv/83/115383.jpg");
        // The original title alone is not a remake.
        assert!(remake_release(&prepare("下級生", &[]).unwrap(), &ranked[0]).is_none());
    }
    #[test]
    fn real_distribution_names_keep_identity_and_remove_noise() {
        for (raw,want) in [
            ("(18禁ゲーム) [251219] [しばそふと] ママ×カノEX  豪華限定版 (mdf+mds+rr3)","ママ×カノEX"),
            ("[251128] [Whirlpool] 猫忍えくすはーとSPIN！ 2 通常版", "猫忍えくすはーとSPIN! 2"),
            ("[250725][1321849][エスクード] 廃村少女［弐］ ～陰り誘う秘姫の匣～ DL版 (files).rar", "廃村少女[弐] ~陰り誘う秘姫の匣~"),
            ("[251219] [FG REMAKE] 下級生リメイク 豪華版.part2.rar", "下級生リメイク"),
            ("[251031] [CloverGAME] やりなおしクランクイン やりなおしクランクイン + Theme Song + Voice Drama", "やりなおしクランクイン"),
            ("[250725][1327332][Archive] アンラベル・トリガー -Prelude to War- DL版 (files).rar", "アンラベル・トリガー -Prelude to War-"),
            ("[250926][1334584][Liquid] 野々村病院の人々 リメイク DL版 (files).rar", "野々村病院の人々 リメイク"),
            ("[250530][VJ01004242][Clover GAME] メイドちゃんは迷途ちゅう DL版&特典 (files).rar", "メイドちゃんは迷途ちゅう"),
            ("[250725][1321849][エスクード] 廃村少女［弐］ ～陰り誘う秘姫の匣～ FANZA特典 (wav).rar", "廃村少女[弐] ~陰り誘う秘姫の匣~"),
            ("[Title]", "[Title]"), ("(Actual Title) After Story", "(Actual Title) After Story"), ("CHAOS;HEAD NOAH", "CHAOS;HEAD NOAH")
        ] { assert_eq!(clean_name(raw),want,"{raw}"); }
    }
    #[test]
    fn bundled_extras_after_plus_signs_are_dropped_but_joined_titles_stay() {
        for (raw,want) in [
            ("[150227] [ゆずソフト] サノバウィッチ ‐SABBAT OF THE WITCH‐ + Drama CD + Character Songs + Bonus + Manual + Update 1.1", "サノバウィッチ ‐SABBAT OF THE WITCH‐"),
            ("[160729] [ゆずソフト] 千恋＊万花 + Character Songs + Drama CD + Bonus + Manual + Wallpaper + Update 1.1", "千恋*万花"),
            ("[181130] [sprite] 蒼の彼方のフォーリズム Perfect Edition + Manual", "蒼の彼方のフォーリズム Perfect Edition"),
            ("[201127] [ALICESOFT] ドーナドーナ いっしょにわるいことをしよう + Sound Album", "ドーナドーナ いっしょにわるいことをしよう"),
            ("[171124] [あかべぇそふとすりぃ] まほ×ろば + Clothes Transparent Patch + Drama CD + Manual", "まほ×ろば"),
            ("[210226][1114110][アストロノーツ・シリウス] 極限痴漢特異点2 痴漢の証明 + オリジサントラ + ハーレムパッチ", "極限痴漢特異点2 痴漢の証明"),
            ("[260925] [ASa Project] 王様恋愛 豪華限定版 + OST + Voice Drama + Tokuten x6 + Manual + Wallpaper", "王様恋愛"),
            ("桜花裁き 初回限定特装版 + 予約特典 + 初回特典 + Sofmap特典 + レーベル", "桜花裁き"),
            ("ゆらめく心に満ちた世界で、君の夢と欲望は叶うか + OST + 解放パッチ", "ゆらめく心に満ちた世界で、君の夢と欲望は叶うか"),
            ("『girlcelly』 [260101] [ぱんみみそふと] おにいちゃんコンティニュー！　ゆうりとぷらすめいくらぶ♥", "おにいちゃんコンティニュー! ゆうりとぷらすめいくらぶ♥"),
            ("│2D.G.F.│[251226][1338954][枕] サクラノ詩 〜櫻の森の上を舞う〜 10th Anniversary Edition DL版 [8690MB]", "サクラノ詩 〜櫻の森の上を舞う〜 10th Anniversary Edition"),
            ("(FN輸入) (18禁ゲーム) [200424] [あざらしそふと] アマカノ2", "アマカノ2"),
            ("[231215][1132424][WAFFLE] 奴隷姫騎士と奴隷侍女とのスローライフ 多国語版 Chinese-English DL版 (files).rar", "奴隷姫騎士と奴隷侍女とのスローライフ"),
            // A " + " that joins real titles or adds story content is identity, not an extra.
            ("(同人ゲーム) [2021-12-24][RJ351325][ディーゼルマイン] SUMMER-田舎の性活- +おでかけ", "SUMMER-田舎の性活- +おでかけ"),
            ("Fate/stay night + hollow ataraxia", "Fate/stay night + hollow ataraxia"),
            ("[211029] [ま～まれぇど] PRIMAL×HEARTS 1＋2パック", "PRIMAL×HEARTS 1+2パック"),
            ("『虜ノ誓』追加パッチ「男だらけの運動会パッチ」", "『虜ノ誓』追加パッチ「男だらけの運動会パッチ」"),
        ] { assert_eq!(clean_name(raw),want,"{raw}"); }
    }
    #[test]
    fn retrieval_variants_cover_readings_suffixes_and_outer_bonus_titles() {
        for (raw, want) in [
            ("ネコと女子寮（ワカイ）せよ！", "ネコと女子寮せよ！"),
            ("ネコと女子寮(ワカイ)せよ! 特別限定版 + OST", "ネコと女子寮せよ!"),
            (
                "人妻天国（ひとづまヘブン）～托卵・熟れた子宮に子種を注ぐ～",
                "人妻天国～托卵・熟れた子宮に子種を注ぐ～",
            ),
            ("言の葉舞い散る夏の風鈴（こえ）", "言の葉舞い散る夏の風鈴"),
            ("炎の孕ませ乳（パイ）ドルマイ★スター学園Z", "炎の孕ませ乳ドルマイ★スター学園Z"),
            ("仄暗き時の果てより（自黯淡之刻的尽头）[汉化硬盘版]", "仄暗き時の果てより"),
            ("夏空彼方win10", "夏空彼方"),
            ("Ever17-PC简中.part1", "Ever17"),
            ("忍堕とし Steam官中步兵版", "忍堕とし"),
            ("仄暗き時の果てより[汉化硬盘版]", "仄暗き時の果てより"),
            (
                "虜ノ桜 美しく咲き、淫らに散らされる処女たち ifエロパッチ対応版",
                "虜ノ桜 美しく咲き、淫らに散らされる処女たち",
            ),
            (
                "虜ノ翼 舞台裏で淫らに踊る処女人形 if エロパッチ対応豪華版",
                "虜ノ翼 舞台裏で淫らに踊る処女人形",
            ),
            ("俺の上であがく六人の伽女+DLCx8", "俺の上であがく六人の伽女"),
            ("虜ノ誓&DLC", "虜ノ誓"),
            (
                "僕に抱かれ喘ぐ妻は、他の男に抱かれた話を紡ぐ 追加シナリオDLC",
                "僕に抱かれ喘ぐ妻は、他の男に抱かれた話を紡ぐ",
            ),
            ("顔のない月〜待宵の双椿〜 追加シナリオ", "顔のない月〜待宵の双椿〜"),
            ("こあくまちゃんの誘惑っ！特典付き限定版", "こあくまちゃんの誘惑っ！"),
            ("炎の孕ませ乳(パイ)ドルマイ★スター学園Z 初回生産限定", "炎の孕ませ乳(パイ)ドルマイ★スター学園Z"),
            (
                "ボクが当主になるために今日からメイドとHします 1&2",
                "ボクが当主になるために今日からメイドとHします",
            ),
            ("PRIMAL×HEARTS 1+2パック", "PRIMAL×HEARTS"),
            ("『虜ノ誓』追加パッチ「男だらけの運動会パッチ」", "虜ノ誓"),
            ("HOOKSOFT「どっちのiが好きですか？」Amazon特典DLC", "どっちのiが好きですか？"),
            ("若葉色のカルテット_立ち絵パッチ", "若葉色のカルテット"),
            ("虜ノ姉妹~迷い子の序章パッチ", "虜ノ姉妹"),
            ("高慢妻patch", "高慢妻"),
            ("torikonokizuna_tsuika_patch", "torikonokizuna"),
            ("ヤキモチストリーム トレーダー特典ドラマCD 「昔の制服で先輩後輩プレイ」", "ヤキモチストリーム"),
            ("HaremKingdom_Amazon特典_ボイスドラマ「嫁全員で添い寝バトル」", "HaremKingdom"),
        ] {
            let input = prepare(raw, &[]).unwrap();
            let want = clean_name(want);
            assert!(input.queries.contains(&want), "{raw}: {:?}, wanted {want}", input.queries);
            assert!(input.queries.contains(&clean_name(raw)), "original query: {raw}");
            assert!(input.queries.len() <= 3);
            assert_eq!(input.titles[0], clean_name(raw), "original title: {raw}");
            // Query changes alone cannot promote a candidate or affect the final admission decision.
            let mut old = input.clone();
            old.queries = vec![clean_name(raw)];
            let candidates = vec![candidate("v1", &want)];
            assert_eq!(rank(&input, candidates.clone()), rank(&old, candidates));
        }
    }
    #[test]
    fn ranking_variants_are_only_work_names_and_keep_original_evidence() {
        for (raw, want) in [
            ("ネコと女子寮（ワカイ）せよ！", "ネコと女子寮せよ！"),
            ("ネコと女子寮(ワカイ)せよ! 特別限定版 + OST", "ネコと女子寮せよ!"),
            (
                "人妻天国（ひとづまヘブン）～托卵・熟れた子宮に子種を注ぐ～",
                "人妻天国～托卵・熟れた子宮に子種を注ぐ～",
            ),
            ("言の葉舞い散る夏の風鈴（こえ）", "言の葉舞い散る夏の風鈴"),
            ("炎の孕ませ乳（パイ）ドルマイ★スター学園Z", "炎の孕ませ乳ドルマイ★スター学園Z"),
            ("仄暗き時の果てより（自黯淡之刻的尽头）", "仄暗き時の果てより"),
            ("仄暗き時の果てより（自黯淡之刻的尽头）[汉化硬盘版]", "仄暗き時の果てより"),
            ("夏空彼方win10", "夏空彼方"),
            ("Ever17-PC简中", "Ever17"),
            ("Ever17-PC简中.part1", "Ever17"),
            ("忍堕とし Steam官中步兵版", "忍堕とし"),
            ("仄暗き時の果てより[汉化硬盘版]", "仄暗き時の果てより"),
            (
                "虜ノ桜 美しく咲き、淫らに散らされる処女たち ifエロパッチ対応版",
                "虜ノ桜 美しく咲き、淫らに散らされる処女たち",
            ),
            (
                "虜ノ翼 舞台裏で淫らに踊る処女人形 if エロパッチ対応豪華版",
                "虜ノ翼 舞台裏で淫らに踊る処女人形",
            ),
            ("俺の上であがく六人の伽女+DLCx8", "俺の上であがく六人の伽女"),
            ("若葉色のカルテット&DLC", "若葉色のカルテット"),
            (
                "僕に抱かれ喘ぐ妻は、他の男に抱かれた話を紡ぐ 追加シナリオDLC",
                "僕に抱かれ喘ぐ妻は、他の男に抱かれた話を紡ぐ",
            ),
            ("顔のない月〜待宵の双椿〜 追加シナリオ", "顔のない月〜待宵の双椿〜"),
            ("こあくまちゃんの誘惑っ！特典付き限定版", "こあくまちゃんの誘惑っ！"),
            ("炎の孕ませ乳(パイ)ドルマイ★スター学園Z 初回生産限定", "炎の孕ませ乳ドルマイ★スター学園Z"),
            ("作品タイトル２[汉化硬盘版]", "作品タイトル2"),
            ("作品タイトル（よみ）２", "作品タイトル2"),
        ] {
            let input = prepare(raw, &[]).unwrap();
            let want = clean_name(want);
            assert_eq!(input.titles[0], clean_name(raw));
            assert!(input.titles[1..].contains(&want), "{raw}: {:?}", input.titles);
            let results = rank(&input, vec![candidate("v1", &want)]);
            assert_eq!(results[0]["match"]["strength"], "strong", "{raw}");
            assert_eq!(
                crate::automatch::review_reason(&json!({"results":results,"titles":input.titles})),
                None,
                "{raw}"
            );
        }
        for raw in [
            "『虜ノ誓』追加パッチ「男だらけの運動会パッチ」",
            "HOOKSOFT「どっちのiが好きですか？」Amazon特典DLC",
            "若葉色のカルテット_立ち絵パッチ",
            "虜ノ姉妹~迷い子の序章パッチ",
            "高慢妻patch",
            "torikonokizuna_tsuika_patch",
            "ヤキモチストリーム トレーダー特典ドラマCD 「昔の制服で先輩後輩プレイ」",
            "HaremKingdom_Amazon特典_ボイスドラマ「嫁全員で添い寝バトル」",
            "若葉色（わかばいろ）のカルテット_立ち絵パッチ",
            "ボクが当主になるために今日からメイドとHします 1&2",
            "PRIMAL×HEARTS 1+2パック",
            "作品甲+作品乙 特典付き限定版",
            "作品甲&作品乙（よみ）win10",
            "作品タイトル1（よみ）2",
            "虜ノ誓&DLC",
            "善悪（ぜんあく）",
            "AIR[汉化硬盘版]",
        ] {
            let input = prepare(raw, &[]).unwrap();
            assert_eq!(input.titles, vec![clean_name(raw)], "{raw}");
        }
    }
    #[test]
    fn ranking_variants_obey_existing_admission_guards() {
        let title = "僕に抱かれ喘ぐ妻は、他の男に抱かれた話を紡ぐ";
        let input = prepare(&format!("{title} 追加シナリオDLC"), &[]).unwrap();
        let results = rank(&input, vec![candidate("v54092", &format!("{title}２"))]);
        assert_eq!(results[0]["match"]["reason"], "number_conflict");
        assert_eq!(results[0]["match"]["strength"], "review");
        assert_eq!(
            crate::automatch::review_reason(&json!({"results":results,"titles":input.titles})).as_deref(),
            Some("The title and candidate have different sequel numbers.")
        );
        let input = prepare("夏空彼方win10", &["AIR".into()]).unwrap();
        let results = rank(&input, vec![candidate("v701", "夏空彼方")]);
        assert_eq!(results[0]["match"]["strength"], "review");
        let input = prepare("[250101][別ブランド] 夏空彼方win10", &[]).unwrap();
        let results = rank(&input, vec![candidate("v701", "夏空彼方")]);
        assert_eq!(results[0]["match"]["reason"], "release_conflict");
        assert_eq!(results[0]["match"]["strength"], "review");
        let input = prepare("夏空彼方win10", &[]).unwrap();
        let results = rank(&input, vec![candidate("v701", "夏空彼方"), candidate("v2", "夏空彼方")]);
        assert_eq!(results[0]["match"]["ambiguous"], true);
        assert_eq!(results[0]["match"]["strength"], "review");
        // Appending ranking variants must not evict a contradictory member from the six original titles.
        let input = prepare(
            "夏空彼方win10",
            &[
                "夏空彼方２".into(),
                "別タイトル甲".into(),
                "別タイトル乙".into(),
                "別タイトル丙".into(),
                "別タイトル丁".into(),
                "夏空彼方".into(),
            ],
        )
        .unwrap();
        assert_eq!(input.titles.len(), 7);
        assert_eq!(input.titles[5], "別タイトル丁");
        let results = rank(&input, vec![candidate("v701", "夏空彼方")]);
        assert_eq!(results[0]["match"]["strength"], "strong");
        assert_eq!(
            crate::automatch::review_reason(&json!({"results":results,"titles":input.titles})).as_deref(),
            Some("A different source name needs review: 夏空彼方2")
        );
    }
    #[test]
    fn retrieval_variants_preserve_budget_originals_and_identity_guards() {
        let raw = "仄暗き時の果てより（自黯淡之刻的尽头）[汉化硬盘版]";
        let input = prepare(raw, &[format!("{raw}/別のタイトル"), "第三のタイトル".into()]).unwrap();
        assert_eq!(
            input.queries,
            vec!["仄暗き時の果てより", &clean_name(raw), "仄暗き時の果てより(自黯淡之刻的尽头)"]
        );
        for raw in [
            "新增資料夾",
            "新增資料夾 (2)",
            "12345",
            "Beat Angel Escalayer Reboot",
            "Super Naughty Maid 2",
            "English Titlepatch",
            "English Titlewin10",
            "ゆずソフトペンタBOX",
            "ねこ20周年記念限定BOX",
            "作品甲+作品乙",
            "作品甲+作品乙 特典付き限定版",
            "作品名 (初回限定版)",
            "作品名(初回限定版)",
            "作品名(特典パッチ)",
            "作品名(2)",
            "作品名(After Story)",
            "作品名(Windows 10)",
            "作品名 トレーダー特典ドラマCD 「別の作品」",
        ] {
            let input = prepare(raw, &[]).unwrap();
            if raw.contains("トレーダー") {
                assert_eq!(input.queries[0], "作品名");
                assert!(!input.queries.iter().any(|q| q == "別の作品"));
            } else {
                assert!(query_variants(&clean_name(raw)).is_empty(), "{raw}: {:?}", input.queries);
            }
        }
        let input = prepare("PRIMAL×HEARTS 1+2パック", &[]).unwrap();
        let results = rank(&input, vec![candidate("v1", "PRIMAL×HEARTS")]);
        assert_ne!(results[0]["match"]["strength"], "strong");
    }
    #[test]
    fn paths_and_numeric_containers_use_members_without_guessing_store_ids() {
        let p = prepare(
            "1327332",
            &[r"1327332\[250725][Archive] アンラベル・トリガー -Prelude to War- DL版 (files).rar".into()],
        )
        .unwrap();
        assert_eq!(p.titles, vec!["アンラベル・トリガー -Prelude to War-"]);
        assert!(p.queries.len() <= 3);
        assert!(prepare("VJ01004242", &[]).unwrap().queries.is_empty());
        assert!(prepare("metadata.json", &[]).unwrap().queries.is_empty());
        assert_eq!(prepare("https://vndb.org/v4", &[]).unwrap().direct_id, Some("v4".into()));
    }
    #[test]
    fn ranks_multilingual_titles_aliases_and_not_provider_id_order() {
        let p = prepare("命運石之門", &[]).unwrap();
        let r = rank(
            &p,
            vec![
                candidate("v1", "Something else"),
                json!({"id":"v2002","title":"Steins;Gate","titles":[{"title":"命運石之門"}]}),
            ],
        );
        assert_eq!(r[0]["id"], "v2002");
        assert_eq!(r[0]["match"]["strength"], "strong");
        let p = prepare("ＣＬＡＮＮＡＤ", &[]).unwrap();
        assert_eq!(rank(&p, vec![candidate("v4", "Clannad")])[0]["match"]["reason"], "exact_title");
        let p = prepare("シュタゲ", &[]).unwrap();
        let r = rank(&p, vec![json!({"id":"v2002","title":"Steins;Gate","aliases":["しゅたげ"]})]);
        assert_eq!(r[0]["match"]["reason"], "exact_alias");
        let p = prepare("Fate/stay night", &[]).unwrap();
        assert_eq!(p.titles, vec!["Fate/stay night"]);
        let r = rank(&p, vec![candidate("v50", "Fate/hollow ataraxia"), candidate("v11", "Fate/stay night")]);
        assert_eq!(r[0]["id"], "v11");
        assert_eq!(r[0]["match"]["reason"], "exact_title");
    }
    #[test]
    fn sequels_subtitles_and_collisions_require_review() {
        let p = prepare("猫忍えくすはーとSPIN！ 2", &[]).unwrap();
        let r = rank(
            &p,
            vec![candidate("v1", "猫忍えくすはーとSPIN！"), candidate("v2", "猫忍えくすはーとSPIN！ 2")],
        );
        assert_eq!(r[0]["id"], "v2");
        assert_eq!(r[1]["match"]["reason"], "number_conflict");
        let p = prepare("アンラベル・トリガー -Prelude to War-", &[]).unwrap();
        let r = rank(&p, vec![candidate("v1", "アンラベル・トリガー")]);
        assert_eq!(r[0]["match"]["strength"], "review");
        assert_eq!(r[0]["match"]["reason"], "different_subtitle");
        let p = prepare("Same title", &[]).unwrap();
        let r = rank(
            &p,
            vec![candidate("v1", "Same title"), candidate("v2", "Same title"), candidate("v1", "Same title")],
        );
        assert_eq!(r.len(), 2);
        assert_eq!(r[0]["match"]["ambiguous"], true);
        assert_eq!(r[0]["match"]["strength"], "review");
        let p = prepare("AIR", &[]).unwrap();
        assert_eq!(rank(&p, vec![candidate("v36", "Air")])[0]["match"]["strength"], "review");
    }
    #[test]
    fn a_compilation_named_after_one_of_its_works_belongs_to_that_work() {
        let on = |id: &str, title: &str, release: &str| json!({"id":id,"title":title,"release_matches":[{"id":"r141029","title":release}]});
        let release = "君が望む永遠 ～Enhanced Edition R～ - 初回生産版";
        let input = prepare("君が望む永遠 ～Enhanced Edition R～ 初回生産版 + Tokuten", &[]).unwrap();
        let r = rank(
            &input,
            vec![
                on("v358", "君が望む永遠 ～special FanDisk～", release),
                on("v94", "君が望む永遠", release),
                on("v28307", "君が望む永遠 another episode 悲しみは風のように", release),
            ],
        );
        assert_eq!(r[0]["id"], "v94");
        assert!(r[0]["match"]["compilation"].is_null());
        assert_eq!(r[0]["match"]["strength"], "strong");
        assert_eq!(r[0]["match"]["reason"], "exact_release");
        // Pure box sets bind all linked works; "Foo 2 Box" is not a primary edition of "Foo".
        let r = rank(
            &prepare("キスイロ", &[]).unwrap(),
            vec![on("v10641", "キスベル", "キスイロ"), on("v13632", "キスアト", "キスイロ")],
        );
        assert_eq!(r[0]["match"]["compilation"]["vndb_ids"], json!(["v10641", "v13632"]));
        let r = rank(
            &prepare("Sample Title 2 Twin Box", &[]).unwrap(),
            vec![
                on("v1", "Sample Title", "Sample Title 2 Twin Box"),
                on("v2", "Other Work", "Sample Title 2 Twin Box"),
            ],
        );
        assert!(r[0]["match"]["compilation"].is_object());
        let r = rank(
            &prepare("サクラノ詩－櫻の森の上を舞う－10th Anniversary edition", &[]).unwrap(),
            vec![
                on(
                    "v562",
                    "サクラノ詩－櫻の森の上を舞う－",
                    "サクラノ詩－櫻の森の上を舞う－10th Anniversary edition",
                ),
                on(
                    "v60562",
                    "サクラノ詩 Re:Graphic アペンドディスク",
                    "サクラノ詩－櫻の森の上を舞う－10th Anniversary edition",
                ),
            ],
        );
        assert_eq!(r[0]["id"], "v562");
        assert!(r[0]["match"]["compilation"].is_null());
        assert_eq!(r[0]["match"]["strength"], "strong");
        // Two works that both lead the name leave the choice to the person.
        let r = rank(
            &prepare("Sample Title Plus Complete", &[]).unwrap(),
            vec![
                on("v1", "Sample Title", "Sample Title Plus Complete"),
                on("v2", "Sample Title Plus", "Sample Title Plus Complete"),
            ],
        );
        assert_eq!(r[0]["match"]["strength"], "review");
    }
    fn compilation_rows(n: usize) -> Vec<Value> {
        (1..=n).map(|i|json!({"id":format!("v{i}"),"title":format!("Contained work {i}"),"release_matches":[{"id":"r123","title":"Collection Box","released":"2025-01-31","producers":[{"name":"Maker","original":"メーカー"}]}]})).collect()
    }
    fn compilation_rank(input: &Input, rows: Vec<Value>) -> Value {
        rank(input, rows)[0]["match"]["compilation"].clone()
    }
    #[test]
    fn pure_compilation_requires_one_exact_release_and_only_its_linked_works() {
        let input = prepare("Collection Box", &[]).unwrap();
        let rows = compilation_rows(2);
        assert_eq!(
            compilation_rank(&input, rows.clone()),
            json!({"release_id":"r123","vndb_ids":["v1","v2"]})
        );
        let mut similar = rows.clone();
        similar.push(json!({"id":"v3","title":"Collection Boxes"}));
        assert_eq!(compilation_rank(&input, similar)["vndb_ids"], json!(["v1", "v2"]));
        let mut different = rows.clone();
        different[1]["release_matches"][0]["id"] = json!("r456");
        assert!(compilation_rank(&input, different).is_null());
        let mut editions = rows.clone();
        for c in &mut editions {
            let mut r = c["release_matches"][0].clone();
            r["id"] = json!("r456");
            c["release_matches"].as_array_mut().unwrap().push(r);
        }
        assert!(compilation_rank(&input, editions).is_null());
        let mut partial = rows.clone();
        for c in &mut partial {
            c["release_matches"][0]["title"] = json!("Collection Box Deluxe");
        }
        assert!(compilation_rank(&input, partial).is_null());
        let mut missing = rows;
        for c in &mut missing {
            c["release_matches"][0]["vns"] = json!([{"id":"v1"},{"id":"v2"},{"id":"v3"}]);
        }
        assert!(compilation_rank(&input, missing).is_null());
    }
    #[test]
    fn compilation_requires_release_brand_and_date_corroboration() {
        for title in
            ["[250131][Maker] Collection Box", "[250131] Collection Box", "[メーカー][250131] Collection Box"]
        {
            assert!(
                compilation_rank(&prepare(title, &[]).unwrap(), compilation_rows(2)).is_object(),
                "{title}"
            );
        }
        let mut single_brand = prepare("Collection Box", &[]).unwrap();
        single_brand.brands = vec!["Maker".into()];
        assert!(compilation_rank(&single_brand, compilation_rows(2)).is_object());
        // Distribution hints can include uploader tags; corroboration follows the existing brand OR date predicate.
        let mixed = prepare("[250131][Maker][Uploader] Collection Box", &[]).unwrap();
        assert!(compilation_rank(&mixed, compilation_rows(2)).is_object());
        let mut uploader = single_brand.clone();
        uploader.brands = vec!["sd123456@123456".into()];
        assert!(compilation_rank(&uploader, compilation_rows(2)).is_object());
        uploader.brands.push("Wrong maker".into());
        assert!(compilation_rank(&uploader, compilation_rows(2)).is_null());
        let input = prepare("Collection Box", &[]).unwrap();
        for (brands, dates) in [
            (vec!["Wrong maker"], vec![]),
            (vec![], vec!["2024-01-31"]),
            (vec!["Wrong maker"], vec!["2024-01-31"]),
        ] {
            let mut input = input.clone();
            input.brands = brands.iter().map(|s| s.to_string()).collect();
            input.dates = dates.iter().map(|s| s.to_string()).collect();
            let mut rows = compilation_rows(2);
            for c in &mut rows {
                c["developers"] = json!([{"name":"Wrong maker"}]);
                c["released"] = json!("2024-01-31");
            }
            assert!(compilation_rank(&input, rows).is_null());
        }
    }
    #[test]
    fn compilation_caps_members_at_twelve_before_rank_truncation() {
        let input = prepare("Collection Box", &[]).unwrap();
        assert!(compilation_rank(&input, compilation_rows(12)).is_object());
        for count in [13, 21, 31] {
            assert!(compilation_rank(&input, compilation_rows(count)).is_null());
        }
    }
    #[test]
    fn compilation_cannot_hide_own_title_alias_or_other_strong_evidence() {
        let input = prepare("Collection Box", &[]).unwrap();
        for key in ["title", "aliases"] {
            let mut rows = compilation_rows(2);
            rows[0][key] = if key == "title" { json!("Collection Box") } else { json!(["Collection Box"]) };
            assert!(compilation_rank(&input, rows).is_null());
        }
        let mut input = input;
        input.brands = vec!["Maker".into()];
        let mut rows = compilation_rows(2);
        rows.push(json!({"id":"v3","title":"Collection Box ~Other story~","developers":[{"name":"Maker"}]}));
        assert!(compilation_rank(&input, rows).is_null());
    }
    #[tokio::test]
    async fn compilation_retrieval_retains_full_membership_and_rejects_incomplete_or_missing_works() {
        let endpoint = "http://cached.invalid/vn";
        let mut input = prepare("Collection Box", &[]).unwrap();
        input.queries = vec!["Collection Box".into()];
        for (more, missing) in [(false, false), (true, false), (false, true)] {
            let mut provider = Provider { client: reqwest::Client::new(), cache: HashMap::new() };
            let mut cache = |url: &str, body: Value, data: Value| {
                provider.cache.insert(format!("{url}:{body}"), (Instant::now(), data));
            };
            cache(
                endpoint,
                json!({"filters":["search","=","Collection Box"],"sort":"searchrank","fields":WORK_FIELDS,"results":30}),
                json!({"results":[{"id":"v1","title":"Alpha Story"},{"id":"v2","title":"Beta Story"}],"more":more}),
            );
            let mut vns = json!([{"id":"v1"},{"id":"v2"}]);
            if missing {
                vns.as_array_mut().unwrap().push(json!({"id":"v3"}));
                cache(
                    endpoint,
                    json!({"filters":["id","=","v3"],"fields":WORK_FIELDS,"results":30}),
                    json!({"results":[],"more":false}),
                );
            }
            cache(
                "http://cached.invalid/release",
                json!({"filters":["search","=","Collection Box"],"sort":"searchrank","fields":"title,alttitle,vns.id,released,producers.name,producers.original,producers.developer,producers.publisher,images.url,images.type","results":100}),
                json!({"results":[{"id":"r123","title":"Collection Box","vns":vns}],"more":false}),
            );
            let result = retrieve(&input, &mut provider, endpoint, Duration::ZERO).await.unwrap();
            assert_eq!(result["incomplete"], more || missing);
            assert_eq!(result["results"][0]["release_matches"][0]["vns"], vns);
            assert_eq!(crate::automatch::review_reason(&result).is_none(), !more && !missing);
        }
    }
    #[tokio::test]
    async fn release_identity_is_followed_and_compilations_bind_all_members() {
        use axum::{routing::post, Json, Router};
        let app=Router::new().route("/vn",post(|Json(v):Json<Value>|async move {
            // Mirrors VNDB: `id` takes one string; several ids arrive OR-ed, anything else is a 400.
            let ids=|f:&Value|f[0]=="id"&&f[1]=="="&&f[2].is_string();
            let f=&v["filters"];
            if ids(f)||(f[0]=="or"&&f.as_array().unwrap()[1..].iter().all(ids)) {(axum::http::StatusCode::OK,Json(json!({"results":[{"id":"v1","title":"Original name"},{"id":"v2","title":"Other work"}],"more":false})))}
            else if f[0]=="search" {(axum::http::StatusCode::OK,Json(json!({"results":[],"more":false})))}
            else {(axum::http::StatusCode::BAD_REQUEST,Json(json!({})))}
        })).route("/release",post(||async{Json(json!({"results":[{"id":"r1","alttitle":"Different release name DL版","vns":[{"id":"v1"},{"id":"v2"}]}],"more":false}))}));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/vn", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut provider = Provider { client: reqwest::Client::new(), cache: HashMap::new() };
        let result =
            retrieve(&prepare("Different release name", &[]).unwrap(), &mut provider, &url, Duration::ZERO)
                .await
                .unwrap();
        let candidates = result["results"].as_array().unwrap();
        assert_eq!(candidates.len(), 2);
        for c in candidates {
            assert_eq!(c["match"]["reason"], "exact_release");
            assert_eq!(c["release_matches"][0]["id"], "r1");
        }
        assert_eq!(candidates[0]["match"]["compilation"]["vndb_ids"], json!(["v1", "v2"]));
        assert_eq!(candidates[0]["match"]["strength"], "strong");
        task.abort();
    }
    #[tokio::test]
    async fn resource_search_is_authenticated_and_never_writes_catalog() {
        use rusqlite::params;
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("state")).unwrap();
        app.db
            .lock()
            .unwrap()
            .execute("INSERT INTO settings(key,value) VALUES('auto_match_enabled','0')", [])
            .unwrap();
        {
            let c = app.db.lock().unwrap();
            c.execute(
                "INSERT INTO roots(id,path,label) VALUES('root',?1,'fixture')",
                params![t.path().to_string_lossy()],
            )
            .unwrap();
            c.execute("INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES('r','root','1327332','1327332','folder')",[]).unwrap();
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/api/vndb/search", listener.local_addr().unwrap());
        let a = app.clone();
        let task = tokio::spawn(async move { crate::serve_listener(a, listener).await.unwrap() });
        let client = reqwest::Client::new();
        assert_eq!(
            client
                .post(&url)
                .json(&json!({"query":"1327332","resource_id":"r"}))
                .send()
                .await
                .unwrap()
                .status(),
            401
        );
        let reply = client
            .post(&url)
            .bearer_auth(&app.token)
            .json(&json!({"query":"1327332","resource_id":"r"}))
            .send()
            .await
            .unwrap();
        assert!(reply.status().is_success());
        let data: Value = reply.json().await.unwrap();
        assert_eq!(data["needs_title"], true);
        assert_eq!(data["searched"], json!([]));
        let c = app.db.lock().unwrap();
        for table in ["works", "jobs", "plans", "resource_bindings"] {
            let n: i64 = c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap();
            assert_eq!(n, 0);
        }
        task.abort();
    }
    #[tokio::test]
    async fn retrieval_is_bounded_cached_and_surfaces_partial_failures() {
        use axum::{routing::post, Json, Router};
        let count = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let calls = count.clone();
        let app = Router::new()
            .route(
                "/vn",
                post(move |Json(v): Json<Value>| {
                    let calls = calls.clone();
                    async move {
                        calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                        assert_eq!(v["sort"], "searchrank");
                        assert_eq!(v["results"], 30);
                        if v["filters"][2] == "Second title" {
                            (axum::http::StatusCode::TOO_MANY_REQUESTS, Json(json!({})))
                        } else {
                            (
                                axum::http::StatusCode::OK,
                                Json(json!({"results":[{"id":"v1","title":"Possible title"}],"more":false})),
                            )
                        }
                    }
                }),
            )
            .route("/release", post(|| async { Json(json!({"results":[],"more":false})) }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/vn", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut provider = Provider { client: reqwest::Client::new(), cache: HashMap::new() };
        let input = prepare("First title", &["Second title".into(), "Third title".into()]).unwrap();
        let result = retrieve(&input, &mut provider, &url, Duration::ZERO).await.unwrap();
        assert_eq!(result["incomplete"], true);
        assert!(result["warning"].as_str().unwrap().contains("429"));
        assert_eq!(result["results"].as_array().unwrap().len(), 1);
        assert_eq!(count.load(std::sync::atomic::Ordering::SeqCst), 2);
        let _ = retrieve(&input, &mut provider, &url, Duration::ZERO).await.unwrap();
        assert_eq!(count.load(std::sync::atomic::Ordering::SeqCst), 3);
        task.abort();
    }
    #[tokio::test]
    async fn dlsite_product_code_resolves_bare_codes_and_skips_titled_folders() {
        use axum::{
            extract::Query,
            http::StatusCode,
            routing::{get, post},
            Json, Router,
        };
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };
        let hits = Arc::new(AtomicUsize::new(0));
        let dlsite_hits = hits.clone();
        let dlsite_app=Router::new()
            .route("/pro/api/=/product.json",get(move|Query(q):Query<HashMap<String,String>>|{let dlsite_hits=dlsite_hits.clone();async move{
                dlsite_hits.fetch_add(1,Ordering::SeqCst);
                match q.get("workno").map(String::as_str){
                    Some("VJ01001192")=>(StatusCode::OK,Json(json!([{"workno":"VJ01001192","work_name":"こあくまちゃんの誘惑っ！","maker_name":"Clover GAME"}]))),
                    Some("VJ01004242")=>(StatusCode::OK,Json(json!([{"workno":"VJ01004242","work_name":"メイドちゃんは迷途ちゅう","maker_name":"Clover GAME"}]))),
                    Some("VJ00000500")=>(StatusCode::INTERNAL_SERVER_ERROR,Json(json!({}))),
                    _ =>(StatusCode::OK,Json(json!([]))),
                }
            }}))
            .route("/soft/api/=/product.json",get(||async{(StatusCode::OK,Json(json!([])))}));
        let dlsite_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let dlsite_base = format!("http://{}", dlsite_listener.local_addr().unwrap());
        let dlsite_task =
            tokio::spawn(async move { axum::serve(dlsite_listener, dlsite_app).await.unwrap() });

        let vndb_app=Router::new()
            .route("/vn",post(|Json(v):Json<Value>|async move{
                let q=v["filters"][2].as_str().unwrap_or("");
                let rows=if q.contains("こあくまちゃん"){json!([{"id":"v48419","title":"Koakuma-chan no Yuuwaku!","alttitle":"こあくまちゃんの誘惑っ！"}])}
                else if q.contains("メイドちゃん"){json!([{"id":"v55899","title":"Maid-chan wa Meitochuu","alttitle":"メイドちゃんは迷途ちゅう"}])}
                else{json!([])};
                Json(json!({"results":rows,"more":false}))
            }))
            .route("/release",post(||async{Json(json!({"results":[],"more":false}))}));
        let vndb_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let vndb_url = format!("http://{}/vn", vndb_listener.local_addr().unwrap());
        let vndb_task = tokio::spawn(async move { axum::serve(vndb_listener, vndb_app).await.unwrap() });

        // 1. Titled folders and bare codes with titled internal files never touch DLsite.
        let mut titled =
            prepare("[250530][VJ01004242][Clover GAME] メイドちゃんは迷途ちゅう DL版&特典 (files).rar", &[])
                .unwrap();
        assert_eq!(titled.dlsite_code, None);
        resolve_dlsite_at(&mut titled, Some(&dlsite_base)).await;
        let mut inner_titled =
            prepare("VJ01001192", &["VJ01001192/こあくまちゃんの誘惑っ！/game.exe".into()]).unwrap();
        assert_eq!(inner_titled.dlsite_code, None);
        resolve_dlsite_at(&mut inner_titled, Some(&dlsite_base)).await;
        let mut multi_code = prepare("VJ01001192", &["VJ01001192/VJ01004242/data.bin".into()]).unwrap();
        assert_eq!(multi_code.dlsite_code, None);
        resolve_dlsite_at(&mut multi_code, Some(&dlsite_base)).await;
        assert_eq!(hits.load(Ordering::SeqCst), 0, "Titled or ambiguous folders must not call DLsite");

        // 2. Bare VJ01001192 and VJ01004242 resolve via DLsite and match strongly on VNDB.
        let mut provider = Provider { client: reqwest::Client::new(), cache: HashMap::new() };
        for (code, expected_id, expected_title) in [
            ("VJ01001192", "v48419", "こあくまちゃんの誘惑っ！"),
            ("VJ01004242", "v55899", "メイドちゃんは迷途ちゅう"),
        ] {
            let mut input = prepare(code, &[format!("{code}/data/game.exe")]).unwrap();
            assert!(input.queries.is_empty());
            assert_eq!(input.dlsite_code.as_deref(), Some(code));
            resolve_dlsite_at(&mut input, Some(&dlsite_base)).await;
            assert_eq!(input.titles, vec![clean_name(expected_title)]);
            assert!(input.dlsite_error.is_none());
            let result = retrieve(&input, &mut provider, &vndb_url, Duration::ZERO).await.unwrap();
            assert_eq!(result["results"][0]["id"], expected_id);
            assert_eq!(result["results"][0]["match"]["strength"], "strong");
            assert_eq!(crate::automatch::review_reason(&result), None);
        }

        // 3. DLsite HTTP error or missing record falls back cleanly to review (never false match, never pauses job).
        for bad in ["VJ00000500", "VJ00000404"] {
            let mut input = prepare(bad, &[]).unwrap();
            resolve_dlsite_at(&mut input, Some(&dlsite_base)).await;
            assert!(input.queries.is_empty());
            assert!(input.dlsite_error.is_some());
            let result = retrieve(&input, &mut provider, &vndb_url, Duration::ZERO).await.unwrap();
            assert_eq!(result["needs_title"], true);
            assert!(result["warning"].is_null());
            assert!(result["results"].as_array().unwrap().is_empty());
            assert!(crate::automatch::review_reason(&result).unwrap().contains("DLsite lookup failed"));
        }

        dlsite_task.abort();
        vndb_task.abort();
    }
}

#[cfg(test)]
pub(crate) async fn cache_work_for_test(work: Value) {
    let shared = PROVIDER.get_or_init(|| {
        tokio::sync::Mutex::new(Provider { client: reqwest::Client::new(), cache: HashMap::new() })
    });
    let body = json!({"filters":["id","=",work["id"]],"sort":"id","fields":WORK_FIELDS,"results":30});
    shared
        .lock()
        .await
        .cache
        .insert(format!("{}/vn:{body}", vndb_api()), (Instant::now(), json!({"results":[work]})));
}
