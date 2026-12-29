//! What makes a filed library explain itself: every work folder has a text file for people, its cover, and the same
//! as data; the library has one page that lists everything. They are for the day Galroon is gone.
//!
//! Core writes them after the catalog has changed. Each file carries a seal, a hash of its own text, and the data file
//! has the hash of the cover. So the library alone tells what Galroon wrote, also after an older backup of the catalog
//! came back or when a new collection takes the library over. A file that a person has changed no longer fits its seal:
//! it is never written again and never removed. Nothing here moves or changes a file of a game.
use crate::{
    filing::{self, Language, Layout},
    App,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
type R<T> = Result<T, String>;
fn sql<T>(r: rusqlite::Result<T>) -> R<T> {
    r.map_err(|e| e.to_string())
}
pub const DATA: &str = "galroon.json";
pub const INDEX: &str = "index.html";
pub const FORMAT: &str = "galroon-work";
pub const VERSION: u32 = 1;
/// A larger file is not one of these.
const LARGEST: u64 = 64 * 1024 * 1024;
const COVERS: [&str; 3] = ["cover.jpg", "cover.png", "cover.webp"];

/// Whether a scan of the library leaves this file to Galroon. `parts` is the path inside the library.
pub fn own_file(parts: &[&str]) -> bool {
    match parts {
        [name] => *name == INDEX,
        [studio, work, name] => {
            own_name(name) && filing::looks_like_work(work) && !filing::is_unmatched(studio)
        }
        _ => false,
    }
}
fn own_name(name: &str) -> bool {
    name == DATA || COVERS.contains(&name) || is_about(name)
}
fn is_about(name: &str) -> bool {
    Language::ALL.iter().any(|l| l.words().about == name)
}
pub fn own_path(relative: &Path) -> bool {
    let parts: Option<Vec<&str>> = relative.components().map(|p| p.as_os_str().to_str()).collect();
    parts.is_some_and(|p| own_file(&p))
}

const OPEN: &str = "galroon:00000000000000000000000000000000";
fn digest(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}
/// Fills in the last seal of the text, which has to be `OPEN`.
fn seal(text: String) -> String {
    let at = text.rfind(OPEN).expect("every file has a seal");
    let hash = digest(text.as_bytes());
    format!("{}galroon:{}{}", &text[..at], &hash[..32], &text[at + OPEN.len()..])
}
/// Whether the text is as Galroon wrote it.
pub fn sealed(text: &str) -> bool {
    let Some(found) = crate::re!(r"galroon:[0-9a-f]{32}").find_iter(text).last() else { return false };
    let open = format!("{}{OPEN}{}", &text[..found.start()], &text[found.end()..]);
    digest(open.as_bytes())[..32] == found.as_str()["galroon:".len()..]
}

/// The words of the text file and of the page.
#[derive(Serialize)]
pub struct Labels {
    title: &'static str,
    aliases: &'static str,
    studio: &'static str,
    released: &'static str,
    status: &'static str,
    rating: &'static str,
    tags: &'static str,
    notes: &'static str,
    links: &'static str,
    description: &'static str,
    files: &'static str,
    elsewhere: &'static str,
    footer: &'static str,
    library: &'static str,
    search: &'static str,
    by_studio: &'static str,
    by_year: &'static str,
    by_tag: &'static str,
    nothing: &'static str,
    works: &'static str,
    statuses: [&'static str; 5],
}
fn labels(language: Language) -> Labels {
    match language {
        Language::English => Labels {
            title: "Title",
            aliases: "Also known as",
            studio: "Studio",
            released: "Released",
            status: "Status",
            rating: "Rating",
            tags: "Tags",
            notes: "Notes",
            links: "Links",
            description: "Description",
            files: "Files",
            elsewhere: "Files that are kept with another work",
            footer: "Written by Galroon. Once you change this file, Galroon leaves it alone.",
            library: "Library",
            search: "Search titles, studios and tags",
            by_studio: "By studio",
            by_year: "By year",
            by_tag: "By tag",
            nothing: "Nothing found",
            works: "works",
            statuses: ["Want to play", "Playing", "Completed", "On hold", "Dropped"],
        },
        Language::TraditionalChinese => Labels {
            title: "標題",
            aliases: "別名",
            studio: "品牌",
            released: "發售日",
            status: "狀態",
            rating: "評分",
            tags: "標籤",
            notes: "筆記",
            links: "連結",
            description: "簡介",
            files: "檔案",
            elsewhere: "和其他作品放在一起的檔案",
            footer: "由 Galroon 寫入。你改過這個檔案後，Galroon 就不會再動它。",
            library: "收藏庫",
            search: "搜尋標題、品牌和標籤",
            by_studio: "依品牌",
            by_year: "依年份",
            by_tag: "依標籤",
            nothing: "找不到符合的作品",
            works: "部作品",
            statuses: ["想玩", "遊玩中", "已完成", "暫緩", "已放棄"],
        },
        Language::SimplifiedChinese => Labels {
            title: "标题",
            aliases: "别名",
            studio: "品牌",
            released: "发售日",
            status: "状态",
            rating: "评分",
            tags: "标签",
            notes: "笔记",
            links: "链接",
            description: "简介",
            files: "文件",
            elsewhere: "和其他作品放在一起的文件",
            footer: "由 Galroon 写入。你改过这个文件后，Galroon 就不会再动它。",
            library: "收藏库",
            search: "搜索标题、品牌和标签",
            by_studio: "按品牌",
            by_year: "按年份",
            by_tag: "按标签",
            nothing: "找不到符合的作品",
            works: "部作品",
            statuses: ["想玩", "在玩", "玩过", "搁置", "抛弃"],
        },
        Language::Japanese => Labels {
            title: "タイトル",
            aliases: "別名",
            studio: "ブランド",
            released: "発売日",
            status: "プレイ状況",
            rating: "評価",
            tags: "タグ",
            notes: "メモ",
            links: "リンク",
            description: "あらすじ",
            files: "ファイル",
            elsewhere: "ほかの作品と一緒に置いてあるファイル",
            footer: "Galroon が書き込みました。このファイルを書き換えると、Galroon は以後変更しません。",
            library: "ライブラリ",
            search: "タイトル、ブランド、タグを検索",
            by_studio: "ブランド順",
            by_year: "年順",
            by_tag: "タグ別",
            nothing: "見つかりませんでした",
            works: "作品",
            statuses: ["プレイしたい", "プレイ中", "クリア済み", "中断中", "断念"],
        },
    }
}

/// A part of a work. `path` is relative to the work folder, or to the library for a part that lies elsewhere.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Part {
    pub path: String,
    pub role: String,
    /// Index into `editions`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edition: Option<usize>,
    pub files: i64,
    pub bytes: i64,
    /// Other works these files belong to as well.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub also: Vec<Other>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Other {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vndb_id: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Cover {
    pub file: String,
    pub sha256: String,
    /// Where the picture comes from.
    pub source: String,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Edition {
    pub label: String,
    #[serde(default)]
    pub languages: Vec<String>,
    #[serde(default)]
    pub edition_type: String,
    #[serde(default)]
    pub released: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vndb_id: Option<String>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Personal {
    #[serde(default)]
    pub status: String,
    /// 10 to 100, as on VNDB.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rating: Option<i64>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub notes: String,
}
/// `galroon.json`. Described in docs/features/FILING.md; readers have to accept fields they do not know.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Info {
    pub format: String,
    pub version: u32,
    /// Of this work in the collection that wrote it.
    pub id: String,
    pub title: String,
    pub original_title: String,
    #[serde(default)]
    pub aliases: Vec<String>,
    #[serde(default)]
    pub developer: String,
    #[serde(default)]
    pub released: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vndb_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bangumi_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dlsite_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steam_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub personal: Option<Personal>,
    #[serde(default)]
    pub editions: Vec<Edition>,
    #[serde(default)]
    pub files: Vec<Part>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub elsewhere: Vec<Part>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover: Option<Cover>,
    #[serde(default)]
    pub seal: String,
}
/// With "/", as it is written into files that are read on every system.
fn slashes(path: &str) -> String {
    let parts: Vec<_> = Path::new(path).components().map(|p| p.as_os_str().to_string_lossy()).collect();
    parts.join("/")
}
/// Every work folder that has files, with the work it is of.
fn shelves(c: &Connection, kept: &Kept) -> R<BTreeMap<String, String>> {
    let parts: Vec<(String, String)> = sql(c
        .prepare_cached("SELECT r.relative_path,r.work_id FROM resources r JOIN roots t ON t.id=r.root_id WHERE t.role='managed' AND r.work_id IS NOT NULL AND EXISTS(SELECT 1 FROM resource_files rf JOIN files f ON f.id=rf.file_id WHERE rf.resource_id=r.id AND f.availability='present')")
        .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()))?;
    let mut works: BTreeMap<String, BTreeMap<String, usize>> = BTreeMap::new();
    for (path, work) in parts {
        if let Some((studio, name)) = filing::folders(&path) {
            *works.entry(format!("{studio}/{name}")).or_default().entry(work).or_default() += 1;
        }
    }
    let of = |(folder, works): (String, BTreeMap<String, usize>)| {
        // Files that were matched to another work stay where they are until someone moves them.
        let before = kept.works.get(&folder).filter(|w| works.contains_key(&w.id)).map(|w| w.id.clone());
        let most = works.into_iter().max_by(|(a, n), (b, m)| n.cmp(m).then(b.cmp(a))).map(|(id, _)| id);
        before.or(most).map(|work| (folder, work))
    };
    Ok(works.into_iter().filter_map(of).collect())
}
fn texts(raw: &str) -> Vec<String> {
    serde_json::from_str(raw).unwrap_or_default()
}
/// Everything about one work that is worth keeping beside its files.
fn collect(c: &Connection, layout: &Layout, work: &str, folder: &str) -> R<(Info, String)> {
    let mut info = Info { format: FORMAT.into(), version: VERSION, id: work.into(), ..Default::default() };
    let mut personal = Personal::default();
    let (cover, source): (String, String) = sql(c
        .prepare_cached("SELECT title,original_title,aliases,developer,released,description,tags,vndb_id,(SELECT subject_id FROM bangumi_links WHERE work_id=w.id),status,personal_rating,notes,cover,source_json FROM works w WHERE id=?1")
        .and_then(|mut s| {
            s.query_row([work], |r| {
                info.title = r.get(0)?;
                info.original_title = r.get(1)?;
                info.aliases = texts(&r.get::<_, Option<String>>(2)?.unwrap_or_default());
                info.developer = r.get(3)?;
                info.released = r.get(4)?;
                info.description = r.get(5)?;
                info.tags = texts(&r.get::<_, String>(6)?);
                info.vndb_id = r.get::<_, Option<String>>(7)?.filter(|v| !v.is_empty());
                info.bangumi_id = r.get(8)?;
                personal.status = r.get(9)?;
                personal.rating = r.get(10)?;
                personal.notes = r.get(11)?;
                Ok((r.get(12)?, r.get(13)?))
            })
        }))?;
    let source: Value = serde_json::from_str(&source).unwrap_or_default();
    info.dlsite_id = source["_providers"]["dlsite"]["code"].as_str().map(str::to_owned);
    info.steam_id = source["_providers"]["steam"]["app_id"].as_i64();
    if layout.personal {
        personal.tags = sql(c
            .prepare_cached("SELECT t.name FROM custom_tags t JOIN custom_tag_works w ON w.tag_id=t.id WHERE w.work_id=?1 ORDER BY t.name_key")
            .and_then(|mut s| s.query_map([work], |r| r.get(0))?.collect()))?;
    } else {
        personal = Personal { notes: personal.notes, ..Default::default() };
    }
    if !layout.notes {
        personal.notes.clear();
    }
    let kept = layout.personal || !personal.notes.is_empty();
    info.personal = kept.then_some(personal);
    type Row = (String, String, String, Option<String>, i64, i64);
    let rows: Vec<Row> = sql(c
        .prepare_cached("SELECT r.id,r.relative_path,coalesce(b.role,'unknown'),b.release_id,(SELECT count(*) FROM resource_files rf WHERE rf.resource_id=r.id),(SELECT coalesce(sum(f.size),0) FROM resource_files rf JOIN files f ON f.id=rf.file_id WHERE rf.resource_id=r.id) FROM resources r JOIN roots t ON t.id=r.root_id LEFT JOIN resource_bindings b ON b.resource_id=r.id AND b.work_id=?1 WHERE (r.work_id=?1 OR b.work_id=?1) AND t.role='managed' ORDER BY r.relative_path")
        .and_then(|mut s| {
            s.query_map([work], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
            })?
            .collect()
        }))?;
    let mut editions: Vec<String> = Vec::new();
    for (rid, path, role, release, files, bytes) in rows {
        if files == 0 {
            continue;
        }
        let edition = match release {
            None => None,
            Some(id) => Some(match editions.iter().position(|e| *e == id) {
                Some(at) => at,
                None => {
                    let edition = sql(c
                        .prepare_cached("SELECT label,languages,edition_type,released_date,vndb_id FROM releases WHERE id=?1")
                        .and_then(|mut s| {
                            s.query_row([&id], |r| {
                                Ok(Edition {
                                    label: r.get(0)?,
                                    languages: texts(&r.get::<_, String>(1)?),
                                    edition_type: r.get(2)?,
                                    released: r.get(3)?,
                                    vndb_id: r.get::<_, Option<String>>(4)?.filter(|v| !v.is_empty()),
                                })
                            })
                        }))?;
                    info.editions.push(edition);
                    editions.push(id);
                    editions.len() - 1
                }
            }),
        };
        let also: Vec<Other> = sql(c
            .prepare_cached("SELECT w.id,coalesce(nullif(w.original_title,''),w.title),nullif(w.vndb_id,'') FROM works w WHERE w.id!=?2 AND w.id IN (SELECT work_id FROM resource_bindings WHERE resource_id=?1 UNION SELECT work_id FROM resources WHERE id=?1) ORDER BY 2,1")
            .and_then(|mut s| {
                s.query_map([&rid, work], |r| Ok(Other { id: r.get(0)?, title: r.get(1)?, vndb_id: r.get(2)? }))?
                    .collect()
            }))?;
        let path = slashes(&path);
        let part = |path: &str| Part { path: path.into(), role, edition, files, bytes, also };
        match path.strip_prefix(folder).and_then(|rest| rest.strip_prefix('/')) {
            Some(inside) => info.files.push(part(inside)),
            None => info.elsewhere.push(part(&path)),
        }
    }
    Ok((info, cover))
}
/// VNDB marks text with brackets. A spoiler is left out, because here nothing hides it.
fn plain(text: &str) -> String {
    let text = crate::re!(r"(?is)\[spoiler\].*?\[/spoiler\]").replace_all(text, "");
    let text = crate::re!(r"(?is)\[url=[^\]]*\](.*?)\[/url\]").replace_all(&text, "$1");
    crate::re!(r"(?i)\[/?(b|i|u|s|url|raw|quote|code|spoiler)\]").replace_all(&text, "").trim().to_owned()
}
fn size(bytes: i64) -> String {
    let (mut n, mut unit) = (bytes as f64, 0);
    while n >= 1024.0 && unit < 4 {
        n /= 1024.0;
        unit += 1;
    }
    let units = ["B", "KB", "MB", "GB", "TB"];
    if unit == 0 {
        format!("{bytes} B")
    } else {
        format!("{n:.1} {}", units[unit])
    }
}
/// The text file. Windows needs the mark at the start and its own line ends to show it right everywhere.
fn about(info: &Info, description: &str, language: Language) -> String {
    let (l, words) = (labels(language), language.words());
    let colon = if language == Language::English { ": " } else { "：" };
    let mut lines = vec![info.original_title.clone(), String::new()];
    let mut fact = |label: &str, value: String| {
        if !value.trim().is_empty() {
            lines.push(format!("{label}{colon}{value}"));
        }
    };
    let comma = if language == Language::English { ", " } else { "、" };
    if info.title != info.original_title {
        fact(l.title, info.title.clone());
    }
    fact(l.aliases, info.aliases.join(comma));
    fact(l.studio, info.developer.clone());
    fact(l.released, info.released.clone());
    if let Some(p) = &info.personal {
        let status = crate::progress::STATUSES.iter().position(|s| *s == p.status);
        fact(l.status, status.filter(|n| *n > 0).map(|n| l.statuses[n - 1].to_owned()).unwrap_or_default());
        fact(l.rating, p.rating.map(|r| format!("{:.1} / 10", r as f64 / 10.0)).unwrap_or_default());
        fact(l.tags, p.tags.join(comma));
    }
    let links = [
        info.vndb_id.as_ref().map(|id| format!("https://vndb.org/{id}")),
        info.bangumi_id.map(|id| format!("https://bgm.tv/subject/{id}")),
        info.dlsite_id
            .as_ref()
            .map(|id| format!("https://www.dlsite.com/maniax/work/=/product_id/{id}.html")),
        info.steam_id.map(|id| format!("https://store.steampowered.com/app/{id}/")),
    ];
    let links: Vec<String> = links.into_iter().flatten().collect();
    let mut section = |label: &str, body: Vec<String>| {
        if !body.is_empty() {
            lines.extend([String::new(), format!("■ {label}")]);
            lines.extend(body);
        }
    };
    section(l.links, links);
    let paragraphs = |text: &str| -> Vec<String> {
        if text.is_empty() {
            vec![]
        } else {
            text.lines().map(|line| line.trim_end().to_owned()).collect()
        }
    };
    section(l.description, paragraphs(description));
    if let Some(p) = &info.personal {
        section(l.notes, paragraphs(p.notes.trim()));
    }
    let row = |part: &Part| {
        let name = part.path.split_once('/').map_or(part.path.as_str(), |(_, name)| name);
        let edition = part.edition.and_then(|n| info.editions.get(n)).map(|e| e.label.as_str());
        let also = part.also.iter().map(|o| format!("＋ {}", o.title));
        let more = edition.filter(|e| !e.is_empty()).map(str::to_owned).into_iter().chain([size(part.bytes)]);
        (name.to_owned(), format!("({})", more.chain(also).collect::<Vec<_>>().join(comma)))
    };
    let mut files = Vec::new();
    let mut heading = String::new();
    for part in &info.files {
        let top = part.path.split_once('/').map_or("", |(top, _)| top);
        if heading != top {
            heading = top.to_owned();
            files.push(format!("[{heading}]"));
        }
        let (name, more) = row(part);
        files.push(format!("  {name} {more}"));
    }
    section(l.files, files);
    let elsewhere = info.elsewhere.iter().map(|part| {
        format!("  {} ({}{comma}{})", part.path, words.of_type(Some(&part.role)), size(part.bytes))
    });
    section(l.elsewhere, elsewhere.collect());
    lines.extend([String::new(), "────────".into(), l.footer.into(), OPEN.into(), String::new()]);
    seal(format!("\u{feff}{}", lines.join("\r\n")))
}
/// The description in the language of the folders, when it was translated and has not changed since.
fn translated(c: &Connection, info: &Info, language: Language) -> R<String> {
    let found: Option<String> = sql(c
        .prepare_cached("SELECT translated_text FROM translations WHERE target_kind='work' AND target_id=?1 AND target_lang=?2 AND source_hash=?3")
        .and_then(|mut s| {
            s.query_row(
                params![info.id, language.code(), crate::translation::source_hash(&info.description)],
                |r| r.get(0),
            )
            .optional()
        }))?;
    Ok(plain(found.as_deref().unwrap_or(&info.description)))
}
/// What the page shows of a work.
#[derive(Serialize)]
struct Card {
    /// Folder of the work, from the page.
    f: String,
    t: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    n: String,
    s: String,
    d: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    c: Option<String>,
    g: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    a: Vec<String>,
}
fn page(cards: &[Card], language: Language) -> R<String> {
    let safe =
        |v: String| v.replace('<', "\\u003c").replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029");
    let data = safe(serde_json::to_string(cards).map_err(|e| e.to_string())?);
    let words = safe(serde_json::to_string(&labels(language)).map_err(|e| e.to_string())?);
    Ok(seal(
        include_str!("library_index.html")
            .replace("{{language}}", language.code())
            .replace("{{title}}", labels(language).library)
            .replace("\"{{words}}\"", &words)
            .replace("\"{{works}}\"", &data)
            + &format!("<!-- {OPEN} -->\n"),
    ))
}

fn picture(state_dir: &Path, url: &str) -> Option<crate::artwork_cache::Image> {
    let kept = crate::artwork_library::image(state_dir, url).ok().flatten();
    kept.or_else(|| crate::artwork_cache::Cache::open(state_dir).ok()?.get(url).ok()?)
}
fn cover_name(mime: &str) -> Option<&'static str> {
    match mime {
        "image/jpeg" => Some("cover.jpg"),
        "image/png" => Some("cover.png"),
        "image/webp" => Some("cover.webp"),
        _ => None,
    }
}

/// What a work folder on the disk says about itself.
#[derive(Clone, Default)]
struct KeptWork {
    id: String,
    cover: Option<Cover>,
}
/// What is in the library, as it was last seen or written.
#[derive(Default)]
struct Kept {
    library: PathBuf,
    works: BTreeMap<String, KeptWork>,
    /// Text files of Galroon by path, with their hash. None for one that is not as Galroon wrote it.
    texts: BTreeMap<String, Option<String>>,
}
/// The text of one of Galroon's files. None when there is none or it is something else.
fn text(path: &Path) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if crate::scan::link(&meta) || !meta.is_file() || meta.len() > LARGEST {
        return None;
    }
    fs::read_to_string(path).ok()
}
/// Reads the data file of a work folder. It may come from anywhere, so only the format is certain afterwards.
pub fn read(path: &Path) -> Option<Info> {
    let info: Info = serde_json::from_str(&text(path)?).ok()?;
    (info.format == FORMAT && info.version >= 1).then_some(info)
}
fn names(dir: &Path) -> Vec<String> {
    let entries = fs::read_dir(dir).into_iter().flatten().flatten();
    entries.filter_map(|e| e.file_name().into_string().ok()).collect()
}
impl Kept {
    fn look(library: &Path) -> Self {
        let mut kept = Self { library: library.to_path_buf(), ..Default::default() };
        kept.see(INDEX.into());
        for studio in names(library).into_iter().filter(|s| !filing::is_unmatched(s)) {
            for work in names(&library.join(&studio)).into_iter().filter(|w| filing::looks_like_work(w)) {
                let folder = format!("{studio}/{work}");
                for name in names(&join(library, &folder)) {
                    if name == DATA || is_about(&name) {
                        kept.see(format!("{folder}/{name}"));
                    }
                }
                if let Some(info) = read(&join(library, &folder).join(DATA)) {
                    kept.works.insert(folder, KeptWork { id: info.id, cover: info.cover });
                }
            }
        }
        kept
    }
    fn see(&mut self, path: String) {
        let file = join(&self.library, &path);
        if fs::symlink_metadata(&file).is_ok() {
            let own = text(&file).filter(|t| sealed(t)).map(|t| digest(t.as_bytes()));
            self.texts.insert(path, own);
        }
    }
}

/// The files of one work folder, or the page of the library when `folder` is empty.
struct Wanted {
    folder: String,
    work: String,
    texts: Vec<(String, String)>,
    cover: Option<Cover>,
}
/// Everything that belongs into the library now, and whether a picture is still to be downloaded.
fn wanted(c: &Connection, state_dir: &Path, layout: &Layout, kept: &Kept) -> R<(Vec<Wanted>, bool)> {
    let (mut out, mut cards, mut waiting) = (Vec::new(), Vec::new(), false);
    let shelves = shelves(c, kept)?;
    let shown: BTreeSet<&String> = shelves.values().collect();
    // Works whose files all lie with another work have no folder of their own, but a place on the page.
    let guests: Vec<String> = sql(c
        .prepare_cached("SELECT DISTINCT b.work_id FROM resource_bindings b JOIN resources r ON r.id=b.resource_id JOIN roots t ON t.id=r.root_id JOIN works w ON w.id=b.work_id WHERE t.role='managed' AND w.merged_into IS NULL ORDER BY 1")
        .and_then(|mut s| s.query_map([], |r| r.get(0))?.collect()))?;
    let guests = guests.iter().filter(|w| !shown.contains(w)).map(|w| (String::new(), w));
    for (folder, work) in shelves.iter().map(|(f, w)| (f.clone(), w)).chain(guests) {
        let (mut info, url) = collect(c, layout, work, &folder)?;
        let mut at = folder.clone();
        if folder.is_empty() {
            let Some(first) = info.elsewhere.first() else { continue };
            at = filing::folders(&first.path)
                .map(|(studio, name)| format!("{studio}/{name}"))
                .or_else(|| first.path.rsplit_once('/').map(|(dir, _)| dir.to_owned()))
                .unwrap_or_default();
        } else if !url.is_empty() {
            let before = kept.works.get(&folder).and_then(|w| w.cover.clone()).filter(|c| c.source == url);
            info.cover = before.or_else(|| {
                let image = picture(state_dir, &url)?;
                let file = cover_name(&image.mime)?.to_owned();
                Some(Cover { file, sha256: digest(&image.bytes), source: url })
            });
            waiting |= info.cover.is_none();
        }
        let cover = info.cover.clone();
        if !folder.is_empty() {
            let description = translated(c, &info, layout.language)?;
            // The text file keeps its name when the language changes, like the folders around it.
            let about_name = Language::ALL
                .iter()
                .map(|l| format!("{folder}/{}", l.words().about))
                .find(|path| kept.texts.contains_key(path))
                .unwrap_or_else(|| format!("{folder}/{}", layout.language.words().about));
            info.seal = OPEN.into();
            let data = serde_json::to_string_pretty(&info).map_err(|e| e.to_string())? + "\n";
            let texts = vec![
                (about_name, about(&info, &description, layout.language)),
                (format!("{folder}/{DATA}"), seal(data)),
            ];
            out.push(Wanted { folder: folder.clone(), work: work.clone(), texts, cover: cover.clone() });
        }
        let own = info.personal.map(|p| p.tags).unwrap_or_default();
        cards.push(Card {
            s: at.split('/').next().unwrap_or_default().to_owned(),
            f: at,
            n: if info.title == info.original_title { String::new() } else { info.title },
            t: info.original_title,
            d: info.released,
            c: cover.map(|c| c.file),
            g: own.into_iter().chain(info.tags.into_iter().take(12)).collect(),
            a: info.aliases,
        });
    }
    if !cards.is_empty() {
        let texts = vec![(INDEX.to_owned(), page(&cards, layout.language)?)];
        out.push(Wanted { folder: String::new(), work: String::new(), texts, cover: None });
    }
    Ok((out, waiting))
}
/// Writes beside the old file first, so that there is always a whole one.
fn put(path: &Path, bytes: &[u8], replace: bool) -> R<()> {
    crate::plans::validate_chain(path)?;
    let folder = path.parent().ok_or("Missing parent")?;
    let new = folder.join(format!(".galroon-new-{}", crate::db::id()));
    let result = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&new)
        .and_then(|mut f| f.write_all(bytes).and_then(|_| f.sync_all()))
        .and_then(|_| if replace { fs::rename(&new, path) } else { crate::moves::rename_new(&new, path) });
    if let Err(e) = result {
        let _ = fs::remove_file(&new);
        return Err(match e.kind() {
            std::io::ErrorKind::ReadOnlyFilesystem => {
                crate::say::FOLDER_READ_ONLY.with(&[("folder", &folder.display())])
            }
            std::io::ErrorKind::PermissionDenied => {
                crate::say::FOLDER_NOT_WRITABLE.with(&[("folder", &folder.display())])
            }
            _ => format!("{}: {e}", path.display()),
        });
    }
    Ok(())
}
fn join(library: &Path, path: &str) -> PathBuf {
    path.split('/').fold(library.to_path_buf(), |p, part| p.join(part))
}
/// Whether the file at `path` may be replaced or removed: None when there is none.
fn own(path: &Path, cover: Option<&str>) -> Option<bool> {
    let meta = fs::symlink_metadata(path).ok()?;
    if crate::scan::link(&meta) || !meta.is_file() {
        return Some(false);
    }
    Some(match cover {
        Some(hash) => fs::read(path).is_ok_and(|bytes| digest(&bytes) == hash),
        None => text(path).is_some_and(|t| sealed(&t)),
    })
}
fn remove(path: &Path) -> R<()> {
    crate::plans::validate_chain(path)?;
    fs::remove_file(path).map_err(|e| format!("{}: {e}", path.display()))
}
/// Removes what Galroon wrote into a work folder that holds nothing else any more, and the folder with it. With a
/// file that a person changed or added, everything stays.
fn clear(library: &Path, folder: &str) -> R<bool> {
    let dir = join(library, folder);
    if !fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir() && !crate::scan::link(&m)) {
        return Ok(false);
    }
    let cover = read(&dir.join(DATA)).and_then(|info| info.cover);
    let mut files = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().into_string().unwrap_or_default();
        let hash = COVERS
            .contains(&name.as_str())
            .then(|| cover.as_ref().filter(|c| c.file == name).map_or(String::new(), |c| c.sha256.clone()));
        if !own_name(&name) || own(&entry.path(), hash.as_deref()) != Some(true) {
            return Ok(false);
        }
        files.push(entry.path());
    }
    // The data file says whose the cover is, so it goes last.
    files.sort_by_key(|p| p.ends_with(DATA));
    for file in files {
        remove(&file)?;
    }
    for dir in dir.ancestors().take_while(|dir| dir.starts_with(library) && *dir != library) {
        // Only an empty folder can be removed this way.
        if fs::remove_dir(dir).is_err() {
            break;
        }
    }
    // The page goes when there is nothing left to list.
    let page = library.join(INDEX);
    if names(library) == [INDEX] && own(&page, None) == Some(true) {
        remove(&page)?;
    }
    Ok(true)
}
/// Called after files have left the library, such as with an undo: a work folder that holds only what Galroon wrote
/// about it goes as well. What cannot be removed is only left behind.
pub fn leave<'a>(sources: impl Iterator<Item = &'a Path>, library: &Path) {
    let folders: BTreeSet<String> = sources
        .filter_map(|p| filing::folders(p.strip_prefix(library).ok()?.to_str()?))
        .map(|(studio, name)| format!("{studio}/{name}"))
        .collect();
    for folder in folders {
        if let Err(e) = clear(library, &folder) {
            crate::diagnostics::record("warn", "library.info", &e, None);
        }
    }
}

/// How long files may be written before others get their turn.
const TURN: Duration = Duration::from_millis(200);
/// What the background work knows and last said.
#[derive(Default)]
pub struct State {
    kept: Mutex<Option<Kept>>,
    error: Mutex<Option<String>>,
}
impl State {
    pub fn error(&self) -> Option<String> {
        self.error.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}
#[derive(Debug, Default, PartialEq)]
pub struct Outcome {
    pub written: usize,
    pub removed: usize,
    /// Another round is needed at once.
    pub more: bool,
    /// A picture is still to be downloaded.
    pub waiting: bool,
}
fn write(library: &Path, want: &Wanted, state_dir: &Path, kept: &mut Kept, out: &mut Outcome) -> R<()> {
    if !join(library, &want.folder).is_dir() {
        return Ok(());
    }
    let before = kept.works.get(&want.folder).and_then(|w| w.cover.clone());
    if let Some(cover) = &want.cover {
        let path = join(library, &want.folder).join(&cover.file);
        let there = own(
            &path,
            before.as_ref().filter(|b| b.file == cover.file).map(|b| b.sha256.as_str()).or(Some("")),
        );
        let same = before.as_ref() == Some(cover);
        if there.is_none() || (there == Some(true) && !same) {
            if let Some(image) =
                picture(state_dir, &cover.source).filter(|i| digest(&i.bytes) == cover.sha256)
            {
                put(&path, &image.bytes, there.is_some())?;
                out.written += 1;
            }
        }
    }
    if let Some(old) = before.filter(|b| want.cover.as_ref().is_none_or(|c| c.file != b.file)) {
        let path = join(library, &want.folder).join(&old.file);
        if own(&path, Some(&old.sha256)) == Some(true) {
            remove(&path)?;
            out.removed += 1;
        }
    }
    for (path, text) in &want.texts {
        let file = join(library, path);
        let hash = digest(text.as_bytes());
        match own(&file, None) {
            Some(false) => {
                kept.texts.insert(path.clone(), None);
                continue;
            }
            Some(true) if kept.texts.get(path) == Some(&Some(hash.clone())) => continue,
            there => put(&file, text.as_bytes(), there.is_some())?,
        }
        kept.texts.insert(path.clone(), Some(hash));
        out.written += 1;
    }
    if !want.folder.is_empty() {
        kept.works.insert(want.folder.clone(), KeptWork { id: want.work.clone(), cover: want.cover.clone() });
    }
    Ok(())
}
/// Whether something of it is missing or different on the disk. Files a person changed do not count.
fn stale(library: &Path, want: &Wanted, kept: &Kept) -> bool {
    let there = |path: &Path| fs::symlink_metadata(path).is_ok();
    let texts = want.texts.iter().any(|(path, text)| match kept.texts.get(path) {
        Some(None) => !there(&join(library, path)),
        Some(Some(hash)) => *hash != digest(text.as_bytes()) || !there(&join(library, path)),
        None => true,
    });
    let before = kept.works.get(&want.folder).and_then(|w| w.cover.as_ref());
    texts
        || before != want.cover.as_ref()
        || want.cover.as_ref().is_some_and(|c| !there(&join(library, &want.folder).join(&c.file)))
}
/// Brings the files in the library up to date. `turn` answers with what keeps files from moving meanwhile, or None
/// when it is not the time to write; nothing is written then.
pub fn update<G>(
    db: &crate::db::Db,
    state_dir: &Path,
    state: &State,
    turn: impl Fn() -> Option<G>,
) -> R<Outcome> {
    let mut out = Outcome::default();
    let mut kept = state.kept.lock().unwrap_or_else(|e| e.into_inner());
    let (library, layout) = {
        let c = db.read();
        let (Some(library), Some(layout)) = (filing::managed_folder(&c)?, filing::stored(&c)?) else {
            return Ok(out);
        };
        (PathBuf::from(library), layout)
    };
    // A share that is not there right now has lost nothing.
    if !library.is_dir() {
        *kept = None;
        return Ok(out);
    }
    crate::trial::files([library.as_path()])?;
    if kept.as_ref().is_none_or(|k| k.library != library) {
        *kept = Some(Kept::look(&library));
    }
    let kept = kept.as_mut().expect("just looked");
    let (wanted, waiting) = wanted(&db.read(), state_dir, &layout, kept)?;
    out.waiting = waiting;
    let folders: BTreeSet<&str> = wanted.iter().map(|w| w.folder.as_str()).collect();
    // Folders whose files have gone. Without any file in the catalog the source may just not be scanned yet.
    let gone: Vec<String> = match wanted.is_empty() {
        true => vec![],
        false => kept.works.keys().filter(|f| !folders.contains(f.as_str())).cloned().collect(),
    };
    let stale: Vec<&Wanted> = wanted.iter().filter(|w| stale(&library, w, kept)).collect();
    if gone.is_empty() && stale.is_empty() {
        return Ok(out);
    }
    let Some(_turn) = turn() else {
        out.more = true;
        return Ok(out);
    };
    let started = Instant::now();
    for folder in gone {
        // Files of another work or an unmatched one may lie there; then all of it stays as it is.
        if clear(&library, &folder)? {
            out.removed += 1;
        }
        kept.works.remove(&folder);
        kept.texts.retain(|path, _| !path.starts_with(&format!("{folder}/")));
    }
    for want in stale {
        if started.elapsed() > TURN {
            out.more = true;
            break;
        }
        write(&library, want, state_dir, kept, &mut out)?;
    }
    Ok(out)
}

pub struct Worker(tokio::task::JoinHandle<()>);
impl Worker {
    pub fn request_stop(&self) {
        self.0.abort();
    }
}
/// How often to look, the breath between two turns, and how long a failure or a missing picture waits.
const PAUSE: Duration = Duration::from_secs(3);
const BREATH: Duration = Duration::from_millis(200);
const RETRY: Duration = Duration::from_secs(600);
pub fn start(a: App) -> Worker {
    Worker(tokio::spawn(async move {
        let mut done: Option<i64> = None;
        let mut again: Option<Instant> = None;
        let mut pause = PAUSE;
        loop {
            tokio::time::sleep(pause).await;
            pause = PAUSE;
            let (app, last, due) = (a.clone(), done, again.is_some_and(|at| at <= Instant::now()));
            let round = tokio::task::spawn_blocking(move || {
                let seq = |app: &App| sql(crate::catalog_changes::seq(&app.db.read()));
                let now = seq(&app)?;
                // Files that are moving, or a scan that has not seen where they are, come first.
                if last == Some(now) && !due || crate::roots::require_files_idle(&app.db.read()).is_err() {
                    return Ok(None);
                }
                let result = update(&app.db, &app.state_dir, &app.library_info, || {
                    let guard = app.mutation_lock.try_lock().ok()?;
                    let still =
                        seq(&app).ok()? == now && crate::roots::require_files_idle(&app.db.read()).is_ok();
                    still.then_some(guard)
                });
                if let Err(e) = &result {
                    crate::diagnostics::record("warn", "library.info", e, None);
                }
                *app.library_info.error.lock().unwrap_or_else(|e| e.into_inner()) =
                    result.as_ref().err().cloned();
                Ok::<_, String>(Some((now, result)))
            });
            match round.await {
                Ok(Ok(Some((_, Ok(Outcome { more: true, written, .. }))))) => {
                    pause = if written > 0 { BREATH } else { PAUSE };
                }
                Ok(Ok(Some((seq, result)))) => {
                    done = Some(seq);
                    let wait = result.map_or(true, |o| o.waiting);
                    again = wait.then(|| Instant::now() + RETRY);
                }
                _ => {}
            }
        }
    }))
}
#[cfg(test)]
#[path = "info_tests.rs"]
mod tests;
