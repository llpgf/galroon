//! Where a filed resource goes: `<studio>/[<release date>] <original title>/<type>/<its own name>`.
//!
//! The folders have to make sense to someone who never opens Galroon, so no internal ids appear in them and nothing
//! of a file's own name is changed. A work keeps the folder it was filed into: metadata, studio names and the
//! language can change later, and only a person decides to move files because of it.
use crate::say;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
};
use unicode_normalization::UnicodeNormalization;
type R<T> = Result<T, String>;
fn sql<T>(r: rusqlite::Result<T>) -> R<T> {
    r.map_err(|e| e.to_string())
}
pub const KEY: &str = "organization.layout";
/// Collections that were filed before have a managed folder and no layout; they keep the old names until asked.
pub const VERSION: u32 = 2;
/// The longest name Galroon makes, in bytes. File systems allow 255, and some room is needed for what tells two apart.
const NAME_BYTES: usize = 200;
const LONGEST_NAME: usize = 255;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Language {
    #[default]
    #[serde(rename = "en")]
    English,
    #[serde(rename = "zh-TW")]
    TraditionalChinese,
    #[serde(rename = "zh-CN")]
    SimplifiedChinese,
    #[serde(rename = "ja")]
    Japanese,
}
/// The names Galroon gives folders and files of its own.
#[derive(Debug, Serialize)]
pub struct Words {
    pub main: &'static str,
    pub patch: &'static str,
    pub extra: &'static str,
    pub soundtrack: &'static str,
    pub drama: &'static str,
    pub save: &'static str,
    pub no_studio: &'static str,
    pub no_date: &'static str,
    pub unmatched: &'static str,
    pub about: &'static str,
}
impl Words {
    fn types(&self) -> [&'static str; 6] {
        [self.main, self.patch, self.extra, self.soundtrack, self.drama, self.save]
    }
    pub fn of_type(&self, role: Option<&str>) -> &'static str {
        match role {
            Some("patch") => self.patch,
            Some("extra") => self.extra,
            Some("soundtrack") => self.soundtrack,
            Some("drama") => self.drama,
            Some("save") => self.save,
            _ => self.main,
        }
    }
}
impl Language {
    pub const ALL: [Self; 4] =
        [Self::English, Self::TraditionalChinese, Self::SimplifiedChinese, Self::Japanese];
    pub fn parse(s: &str) -> R<Self> {
        serde_json::from_value(json!(s)).map_err(|_| say::FILING_LANGUAGE_UNKNOWN.into())
    }
    pub fn code(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::TraditionalChinese => "zh-TW",
            Self::SimplifiedChinese => "zh-CN",
            Self::Japanese => "ja",
        }
    }
    pub fn words(self) -> &'static Words {
        match self {
            Self::English => &Words {
                main: "Game files",
                patch: "Patches",
                extra: "Extras",
                soundtrack: "Soundtrack",
                drama: "Drama",
                save: "Save data",
                no_studio: "_Unknown brand",
                no_date: "[Unknown date]",
                unmatched: "_Unidentified",
                about: "About this work.txt",
            },
            Self::TraditionalChinese => &Words {
                main: "遊戲本體",
                patch: "修正檔",
                extra: "特典",
                soundtrack: "原聲帶",
                drama: "廣播劇",
                save: "存檔",
                no_studio: "_未知品牌",
                no_date: "[日期不明]",
                unmatched: "_未辨識",
                about: "作品資訊.txt",
            },
            Self::SimplifiedChinese => &Words {
                main: "游戏本体",
                patch: "补丁",
                extra: "特典",
                soundtrack: "原声带",
                drama: "广播剧",
                save: "存档",
                no_studio: "_未知品牌",
                no_date: "[日期不明]",
                unmatched: "_未识别",
                about: "作品信息.txt",
            },
            Self::Japanese => &Words {
                main: "ゲーム本編",
                patch: "パッチ",
                extra: "特典",
                soundtrack: "サウンドトラック",
                drama: "ドラマ・音声",
                save: "セーブデータ",
                no_studio: "_ブランド不明",
                no_date: "[発売日不明]",
                unmatched: "_未識別",
                about: "作品情報.txt",
            },
        }
    }
}
/// The folder of a studio. It is kept from the first time it is used, so a studio that is renamed on VNDB does not
/// get a second one.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Studio {
    pub name: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub custom: bool,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Layout {
    pub version: u32,
    pub language: Language,
    /// By VNDB id, or by name for a studio without one.
    #[serde(default)]
    pub studios: BTreeMap<String, Studio>,
    /// Whether status, rating and the person's own tags go into the files that explain the library, see `info`.
    #[serde(default = "yes")]
    pub personal: bool,
    #[serde(default)]
    pub notes: bool,
}
fn yes() -> bool {
    true
}
impl Layout {
    fn new(language: Language) -> Self {
        Self { version: VERSION, language, studios: BTreeMap::new(), personal: true, notes: false }
    }
}
pub fn stored(c: &Connection) -> R<Option<Layout>> {
    let raw: Option<String> =
        sql(c.query_row("SELECT value FROM settings WHERE key=?1", [KEY], |r| r.get(0)).optional())?;
    raw.map(|v| {
        let layout: Layout = serde_json::from_str(&v).map_err(|e| e.to_string())?;
        if layout.version > VERSION {
            return Err(say::FILING_LAYOUT_NEWER.into());
        }
        Ok(layout)
    })
    .transpose()
}
pub fn store(c: &Connection, layout: &Layout) -> R<()> {
    let value = serde_json::to_string(layout).map_err(|e| e.to_string())?;
    sql(c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?1,?2)", params![KEY, value]))?;
    Ok(())
}
pub fn managed_folder(c: &Connection) -> R<Option<String>> {
    sql(c
        .query_row("SELECT value FROM settings WHERE key=?1", [crate::managed_root::KEY], |r| r.get(0))
        .optional())
}
/// The layout in use, or None for a library filed under the old names. `language` stands in until one is chosen.
pub fn current(c: &Connection, language: Language) -> R<Option<Layout>> {
    if let Some(layout) = stored(c)? {
        return Ok(Some(layout));
    }
    Ok(managed_folder(c)?.is_none().then(|| Layout::new(language)))
}

/// The language folders get in a collection that has not filed anything yet. Afterwards it is changed in the settings.
pub fn begin(c: &Connection, language: Language) -> R<()> {
    if stored(c)?.is_none() && managed_folder(c)?.is_none() {
        store(c, &Layout::new(language))?;
    }
    Ok(())
}

/// Names that macOS, Windows and SMB treat as the same one are the same here too.
pub fn fold(name: &str) -> String {
    name.nfc().flat_map(char::to_lowercase).nfc().collect()
}
/// The longest beginning of `s` within `bytes`, never inside a character and without a space or dot at the end.
fn cut(s: &str, bytes: usize) -> &str {
    let mut end = s.len().min(bytes);
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].trim_end_matches([' ', '.', '\u{3000}'])
}
/// Makes text usable as a folder name everywhere. What Windows does not allow becomes the full-width character that
/// looks the same, so `Fate/stay night` stays readable.
fn folder_name(text: &str) -> String {
    let mut name: String = text
        .chars()
        .map(|c| match c {
            '/' => '／',
            '\\' => '＼',
            ':' => '：',
            '*' => '＊',
            '?' => '？',
            '"' => '＂',
            '<' => '＜',
            '>' => '＞',
            '|' => '｜',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    name = cut(name.trim(), NAME_BYTES).to_owned();
    if let Some(rest) = name.strip_prefix('.') {
        // A dot in front hides a folder on macOS and Linux.
        name = format!("．{rest}");
    }
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    if crate::re!(r"^(CON|PRN|AUX|NUL|(COM|LPT)[1-9])$").is_match(&stem) {
        name.insert(0, '_');
    }
    name
}
/// `[2023-10-27] Title`, with as much of the date as is known.
fn work_name(released: &str, title: &str, words: &Words) -> String {
    let date = if crate::re!(r"^\d{4}(-\d{2}(-\d{2})?)?$").is_match(released) {
        format!("[{released}]")
    } else {
        words.no_date.to_owned()
    };
    cut(&format!("{date} {}", folder_name(title)), NAME_BYTES).to_owned()
}
fn with_suffix(name: &str, suffix: &str) -> String {
    format!("{}{suffix}", cut(name, NAME_BYTES - suffix.len()))
}
pub fn looks_like_work(name: &str) -> bool {
    crate::re!(r"^\[\d{4}(-\d{2}(-\d{2})?)?\] ").is_match(name)
        || Language::ALL.iter().any(|l| name.starts_with(l.words().no_date))
}
fn is_type(name: &str) -> bool {
    let name = fold(name);
    Language::ALL.iter().any(|l| l.words().types().iter().any(|t| fold(t) == name))
}
pub fn is_unmatched(name: &str) -> bool {
    let name = fold(name);
    Language::ALL.iter().any(|l| fold(l.words().unmatched) == name)
}

/// Which studio a work belongs to, and the name its folder gets when nothing else is decided.
struct Maker {
    key: String,
    name: String,
}
fn by_name(name: &str) -> Maker {
    Maker { key: format!("name:{}", fold(name)), name: name.to_owned() }
}
/// The downloaded VNDB pages, which have the name a studio uses itself. The catalog only has the romanised one.
pub struct Pages(Option<Connection>);
impl Pages {
    /// Beside the catalog. A collection without downloaded pages simply has none.
    pub fn beside(c: &Connection) -> Self {
        let file = c
            .path()
            .filter(|p| !p.is_empty())
            .and_then(|p| Some(Path::new(p).parent()?.join(crate::artwork_library::FILE)));
        let flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX;
        Self(file.filter(|f| f.is_file()).and_then(|f| {
            let c = Connection::open_with_flags(f, flags).ok()?;
            c.busy_timeout(std::time::Duration::from_secs(5)).ok()?;
            Some(c)
        }))
    }
    fn studio(&self, vndb: &str) -> Option<Maker> {
        let found: (Option<String>, Option<String>, Option<String>) = self
            .0
            .as_ref()?
            .prepare_cached("SELECT json_extract(value,'$.vn.developers[0].id'),json_extract(value,'$.vn.developers[0].original'),json_extract(value,'$.vn.developers[0].name') FROM profiles WHERE key=?1 AND json_valid(value)")
            .ok()?
            .query_row([format!("exploration.v4.work.{vndb}.1")], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .ok()?;
        let given = |s: Option<String>| s.filter(|s| !s.trim().is_empty());
        let name = given(found.1).or(given(found.2))?;
        Some(Maker { key: given(found.0)?, name })
    }
}
/// A studio written on the work by hand comes first, then the first one VNDB names. For a joint work the others are
/// mentioned in its info file.
fn maker(c: &Connection, pages: &Pages, work: &str) -> R<Option<Maker>> {
    let (developer, own, vndb): (String, Option<String>, Option<String>) = sql(c
        .prepare_cached("SELECT developer,CASE WHEN json_valid(overrides) THEN json_extract(overrides,'$.developer') END,vndb_id FROM works WHERE id=?1")
        .and_then(|mut s| s.query_row([work], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))))?;
    let developer = developer.trim();
    if developer.is_empty() {
        return Ok(None);
    }
    if own.as_deref().map(str::trim) == Some(developer) {
        return Ok(Some(by_name(developer)));
    }
    if let Some(found) = vndb.as_deref().and_then(|id| pages.studio(id)) {
        return Ok(Some(found));
    }
    Ok(Some(by_name(developer.split(", ").next().unwrap_or(developer))))
}

/// What is put in one place: a folder with everything in it, or the files of an archive in volumes.
pub enum Parts {
    Folder(String),
    Files(Vec<String>),
}
/// A place inside the library. `folder` is relative to it.
#[derive(Debug, PartialEq)]
pub struct Place {
    pub folder: PathBuf,
    /// The new name of the folder, or of the file when there is one. Volumes always keep theirs.
    pub leaf: String,
}
impl Place {
    pub fn relative(&self) -> PathBuf {
        self.folder.join(&self.leaf)
    }
}
/// Finds places one after another. Names that are taken, on the disk or by an earlier answer, are not given twice.
pub struct Planner {
    pub layout: Layout,
    pages: Pages,
    root: Option<PathBuf>,
    /// The names in a folder, by [`fold`], with how they are spelled there.
    names: HashMap<PathBuf, HashMap<String, String>>,
    works: HashMap<String, (String, String)>,
}
impl Planner {
    /// None for a library that keeps the old names.
    pub fn new(c: &Connection, root: Option<&Path>, language: Language) -> R<Option<Self>> {
        Ok(current(c, language)?.map(|layout| Self {
            layout,
            pages: Pages::beside(c),
            root: root.map(Path::to_path_buf),
            names: HashMap::new(),
            works: HashMap::new(),
        }))
    }
    fn names(&mut self, folder: &Path) -> &mut HashMap<String, String> {
        let root = &self.root;
        self.names.entry(folder.to_path_buf()).or_insert_with(|| {
            let Some(root) = root else { return HashMap::new() };
            let Ok(entries) = fs::read_dir(root.join(folder)) else { return HashMap::new() };
            entries.filter_map(|e| e.ok()?.file_name().into_string().ok()).map(|n| (fold(&n), n)).collect()
        })
    }
    /// The folder of this name as it is spelled on the disk already, or as given.
    fn existing(&mut self, folder: &Path, name: String) -> String {
        self.names(folder).get(&fold(&name)).cloned().unwrap_or(name)
    }
    fn claim(&mut self, folder: &Path, name: &str) {
        self.names(folder).entry(fold(name)).or_insert_with(|| name.to_owned());
    }
    /// Whether something other than `own` has this name.
    fn taken(&mut self, folder: &Path, name: &str, own: Option<&Path>) -> bool {
        let Some(there) = self.names(folder).get(&fold(name)).cloned() else { return false };
        own != Some(folder.join(there).as_path())
    }
    /// The studio folder and the work folder.
    pub fn work(&mut self, c: &Connection, work: &str) -> R<(String, String)> {
        if let Some(known) = self.works.get(work) {
            return Ok(known.clone());
        }
        let found = match filed(c, work)? {
            Some(found) => found,
            None => self.fresh(c, work)?,
        };
        self.claim(Path::new(""), &found.0);
        self.claim(Path::new(&found.0), &found.1);
        self.works.insert(work.to_owned(), found.clone());
        Ok(found)
    }
    /// The folders a work gets from its details alone, whether it has some already or not.
    fn wanted(&self, c: &Connection, work: &str) -> R<(String, String, Option<String>)> {
        let words = self.layout.language.words();
        let studio = match maker(c, &self.pages, work)? {
            Some(m) => match self.layout.studios.get(&m.key) {
                Some(known) => folder_name(&known.name),
                None => folder_name(&m.name),
            },
            None => String::new(),
        };
        let studio = if studio.is_empty() { words.no_studio.to_owned() } else { studio };
        let (released, title, vndb): (String, String, Option<String>) = sql(c
            .prepare_cached("SELECT released,CASE WHEN trim(original_title)='' THEN title ELSE original_title END,vndb_id FROM works WHERE id=?1")
            .and_then(|mut s| s.query_row([work], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))))?;
        Ok((studio, work_name(released.trim(), &title, words), vndb))
    }
    /// Compare with the current names without reserving a new folder or moving anything.
    pub fn matches_location(
        &self,
        c: &Connection,
        work: &str,
        role: Option<&str>,
        relative: &Path,
    ) -> R<bool> {
        let (studio, name, vndb) = self.wanted(c, work)?;
        let mut parts = relative.iter().map(|p| p.to_string_lossy());
        let (Some(brand), Some(title), Some(kind)) = (parts.next(), parts.next(), parts.next()) else {
            return Ok(false);
        };
        let suffix = title.rsplit_once(" (").and_then(|(_, n)| n.strip_suffix(')')?.parse::<u32>().ok());
        let same = fold(&title) == fold(&name)
            || vndb.is_some_and(|id| fold(&title) == fold(&with_suffix(&name, &format!(" [{id}]"))))
            || suffix
                .is_some_and(|n| n >= 2 && fold(&title) == fold(&with_suffix(&name, &format!(" ({n})"))));
        Ok(same
            && fold(&brand) == fold(&studio)
            && fold(&kind) == fold(self.layout.language.words().of_type(role)))
    }
    fn fresh(&mut self, c: &Connection, work: &str) -> R<(String, String)> {
        let (studio, name, vndb) = self.wanted(c, work)?;
        let studio = self.existing(Path::new(""), studio);
        let folder = PathBuf::from(&studio);
        let told_apart = vndb.as_ref().map(|id| with_suffix(&name, &format!(" [{id}]")));
        let numbered = (2..).map(|n| with_suffix(&name, &format!(" ({n})")));
        for named in [name.clone()].into_iter().chain(told_apart).chain(numbered) {
            if !self.taken(&folder, &named, None)
                || self.left_behind(c, &folder.join(&named), work, vndb.as_deref())?
            {
                return Ok((studio, named));
            }
        }
        unreachable!()
    }
    /// Whether a folder on the disk says it is of this work, as one does where a person changed what Galroon wrote
    /// before all files were put back.
    fn left_behind(&self, c: &Connection, folder: &Path, work: &str, vndb: Option<&str>) -> R<bool> {
        let Some(root) = &self.root else { return Ok(false) };
        let own = crate::info::read(&root.join(folder).join(crate::info::DATA)).is_some_and(|info| {
            info.id == work || vndb.is_some_and(|id| info.vndb_id.as_deref() == Some(id))
        });
        // Two cards of one VNDB work, such as an original and its remake, have a folder each.
        Ok(own && !holds_another(c, folder, work)?)
    }
    /// Where the parts go. `own` is where they are in the library now, which is not in their way.
    pub fn place(
        &mut self,
        c: &Connection,
        work: &str,
        role: Option<&str>,
        parts: &Parts,
        own: Option<&Path>,
    ) -> R<Place> {
        let (studio, name) = self.work(c, work)?;
        let folder = Path::new(&studio).join(name);
        let kind = self.existing(&folder, self.layout.language.words().of_type(role).to_owned());
        self.claim(&folder, &kind);
        let folder = folder.join(kind);
        Ok(self.fit(folder, parts, own))
    }
    /// Where files of no work go. One that has a folder in another language keeps being used.
    pub fn unmatched(&mut self, parts: &Parts, own: Option<&Path>) -> Place {
        let own_name = self.layout.language.words().unmatched;
        let there = self.names(Path::new(""));
        let same = there.get(&fold(own_name));
        let known = same.or_else(|| there.values().filter(|name| is_unmatched(name)).min()).cloned();
        let folder = known.unwrap_or_else(|| own_name.to_owned());
        self.claim(Path::new(""), &folder);
        self.fit(folder.into(), parts, own)
    }
    /// Keeps the parts' own names. A number is added only when something else has the name already.
    fn fit(&mut self, folder: PathBuf, parts: &Parts, own: Option<&Path>) -> Place {
        let numbered = |n: u32| match parts {
            Parts::Folder(name) => Some(format!("{name} ({n})")),
            Parts::Files(names) if names.len() == 1 => {
                let path = Path::new(&names[0]);
                match (path.file_stem().and_then(|s| s.to_str()), path.extension().and_then(|s| s.to_str())) {
                    (Some(stem), Some(ext)) if !ext.contains(' ') => Some(format!("{stem} ({n}).{ext}")),
                    _ => Some(format!("{} ({n})", names[0])),
                }
            }
            // The volumes of an archive find each other by name.
            Parts::Files(_) => None,
        };
        let names = match parts {
            Parts::Folder(name) => std::slice::from_ref(name),
            Parts::Files(names) => names.as_slice(),
        };
        let leaf = names[0].clone();
        let first_own = own.map(Path::to_path_buf);
        let free = |planner: &mut Self, folder: &Path, name: &str, i: usize| {
            // Volumes that are here already are all in the same folder as the first.
            let own = first_own.as_ref().map(|p| if i == 0 { p.clone() } else { p.with_file_name(name) });
            !planner.taken(folder, name, own.as_deref())
        };
        if names.iter().enumerate().all(|(i, name)| free(self, &folder, name, i)) {
            for name in names {
                self.claim(&folder, name);
            }
            return Place { folder, leaf };
        }
        for n in 2.. {
            if let Some(name) = numbered(n).filter(|name| name.len() <= LONGEST_NAME) {
                if free(self, &folder, &name, 0) {
                    self.claim(&folder, &name);
                    return Place { folder, leaf: name };
                }
                continue;
            }
            // Too long for a number, or volumes: they go into a folder of their own instead.
            let name = format!("({n})");
            let inner = folder.join(&name);
            let ours = own.is_some_and(|own| own.parent() == Some(inner.as_path()));
            if ours || !self.taken(&folder, &name, None) {
                self.claim(&folder, &name);
                return Place { folder: inner, leaf };
            }
        }
        unreachable!()
    }
}
/// The folders a work already has in the library, also while a move into them is only half done.
pub fn filed(c: &Connection, work: &str) -> R<Option<(String, String)>> {
    let mut s = sql(c.prepare_cached(
        "SELECT r.relative_path FROM resources r JOIN roots t ON t.id=r.root_id WHERE r.work_id=?1 AND t.role='managed'
         UNION ALL SELECT l.relative_path FROM plan_locations l JOIN plans p ON p.id=l.plan_id JOIN resources r ON r.id=l.resource_id
          WHERE r.work_id=?1 AND p.kind='organize' AND p.state IN ('executing','partial') ORDER BY 1",
    ))?;
    let mut rows = sql(s.query([work]))?;
    while let Some(row) = sql(rows.next())? {
        let path: String = sql(row.get(0))?;
        if let Some(found) = folders(&path) {
            return Ok(Some(found));
        }
    }
    Ok(None)
}
/// The studio and work folder a path in the library lies in, unless it is somewhere else, such as under old names.
pub fn folders(relative: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = Path::new(relative).components().filter_map(|p| p.as_os_str().to_str()).collect();
    (parts.len() > 2 && looks_like_work(parts[1]) && !is_unmatched(parts[0]))
        .then(|| (parts[0].to_owned(), parts[1].to_owned()))
}
/// Whether files of another work lie in this work folder.
fn holds_another(c: &Connection, folder: &Path, work: &str) -> R<bool> {
    let (from, to) = crate::scan::below(&folder.to_string_lossy());
    sql(c.query_row(
        "SELECT EXISTS(SELECT 1 FROM resources r JOIN roots t ON t.id=r.root_id WHERE t.role='managed' AND r.relative_path>=?1 AND r.relative_path<?2 AND r.work_id IS NOT NULL AND r.work_id!=?3)",
        params![from, to, work],
        |r| r.get(0),
    ))
}
/// Keeps what an approved plan settles: the layout itself and the folder of the studio. Refuses a plan whose work
/// folder has meanwhile become that of another work.
pub fn settle(c: &Connection, pid: &str) -> R<()> {
    let (relative, work): (String, Option<String>) = sql(c.query_row(
        "SELECT l.relative_path,r.work_id FROM plan_locations l JOIN resources r ON r.id=l.resource_id WHERE l.plan_id=?1",
        [pid],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ))?;
    let Some(mut layout) = current(c, Language::default())? else { return Ok(()) };
    let (Some((studio, name)), Some(work)) = (folders(&relative), work) else { return store(c, &layout) };
    if holds_another(c, &Path::new(&studio).join(&name), &work)? {
        return Err(say::PLAN_CHANGED.into());
    }
    if let Some(m) = maker(c, &Pages::beside(c), &work)? {
        layout.studios.entry(m.key).or_insert(Studio { name: studio, custom: false });
    }
    store(c, &layout)
}

/// How many of the first folders of a path in the library are Galroon's own, so that a scan groups what comes after
/// them the way it groups the top of a source. `is_studio` looks whether a top folder has work folders in it.
pub fn own_depth(parts: &[&str], mut is_studio: impl FnMut(&str) -> bool) -> usize {
    let depth = match parts {
        [top, ..] if is_unmatched(top) => 1,
        [top, work, kind, ..] if looks_like_work(work) && is_studio(top) => 2 + usize::from(is_type(kind)),
        [top, _, ..] if is_studio(top) => 1,
        _ => 0,
    };
    // The last part is the file itself.
    depth.min(parts.len().saturating_sub(1))
}
pub fn is_studio(folder: &Path) -> bool {
    fs::read_dir(folder).is_ok_and(|entries| {
        entries.filter_map(Result::ok).any(|e| {
            e.file_name().to_str().is_some_and(looks_like_work) && e.file_type().is_ok_and(|t| t.is_dir())
        })
    })
}

/// The settings: the library folder, the language, and every studio with the folder it has or would get.
pub fn overview(c: &Connection) -> R<Value> {
    let managed = managed_folder(c)?;
    let layout = stored(c)?;
    let known = layout.clone().unwrap_or_else(|| Layout::new(Language::default()));
    let pages = Pages::beside(c);
    let works: Vec<String> = sql(c
        .prepare("SELECT DISTINCT w.id FROM works w JOIN resources r ON r.work_id=w.id WHERE w.merged_into IS NULL")
        .and_then(|mut s| s.query_map([], |r| r.get(0))?.collect()))?;
    let mut studios: BTreeMap<String, (String, usize)> = BTreeMap::new();
    for work in &works {
        if let Some(m) = maker(c, &pages, work)? {
            studios.entry(m.key).or_insert((m.name, 0)).1 += 1;
        }
    }
    let studios: Vec<Value> = studios
        .into_iter()
        .map(|(key, (name, works))| {
            let kept = known.studios.get(&key);
            let folder = folder_name(kept.map_or(name.as_str(), |k| &k.name));
            json!({"key":key,"name":name,"folder":folder,"custom":kept.is_some_and(|k| k.custom),"works":works})
        })
        .collect();
    let languages: BTreeMap<Language, &Words> = Language::ALL.iter().map(|l| (*l, l.words())).collect();
    Ok(json!({
        "managed_root": managed,
        "legacy": managed.is_some() && layout.is_none(),
        "personal": known.personal,
        "notes": known.notes,
        "language": layout.map(|l| l.language),
        "languages": languages,
        "studios": studios,
    }))
}
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    /// Also moves a library with old names on to the new ones. Files that are filed already stay where they are.
    language: Option<Language>,
    studio: Option<StudioChange>,
    personal: Option<bool>,
    notes: Option<bool>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StudioChange {
    key: String,
    /// None goes back to the name VNDB has.
    folder: Option<String>,
}
pub fn change(c: &Connection, change: Change) -> R<()> {
    let mut layout = match (stored(c)?, change.language) {
        (Some(layout), None) => layout,
        (Some(layout), Some(language)) => Layout { language, ..layout },
        (None, Some(language)) => Layout::new(language),
        (None, None) => return Err(say::FILING_LANGUAGE_FIRST.into()),
    };
    if let Some(StudioChange { key, folder }) = change.studio {
        match folder {
            None => {
                layout.studios.remove(&key);
            }
            Some(folder) => {
                let name = folder.trim();
                if name.is_empty() || name.len() > NAME_BYTES || folder_name(name) != name {
                    return Err(say::FILING_FOLDER_INVALID.into());
                }
                layout.studios.insert(key, Studio { name: name.to_owned(), custom: true });
            }
        }
    }
    layout.personal = change.personal.unwrap_or(layout.personal);
    layout.notes = change.notes.unwrap_or(layout.notes);
    store(c, &layout)?;
    // The files that explain the library follow the settings.
    sql(crate::catalog_changes::bump(c))
}
/// With what keeps the files that explain the library from being written, if something does.
fn described(a: &crate::App) -> R<Value> {
    let mut found = overview(&a.db.read())?;
    found["info_error"] = json!(a.library_info.error());
    say::label(&mut found, "info_error");
    Ok(found)
}
pub async fn read(
    axum::extract::State(a): axum::extract::State<crate::App>,
    h: axum::http::HeaderMap,
) -> crate::Result<Value> {
    crate::access::authenticate(&a, &h)?;
    let found = tokio::task::spawn_blocking(move || described(&a))
        .await
        .map_err(|e| crate::ApiError(e.to_string()))??;
    Ok(axum::Json(found))
}
pub async fn save(
    axum::extract::State(a): axum::extract::State<crate::App>,
    h: axum::http::HeaderMap,
    axum::Json(v): axum::Json<Change>,
) -> crate::Result<Value> {
    crate::access::authenticate(&a, &h)?;
    let found = tokio::task::spawn_blocking(move || {
        let _lock = a.mutation_lock.lock().map_err(|e| e.to_string())?;
        {
            let mut c = a.db.lock().map_err(|e| e.to_string())?;
            let tx = sql(c.transaction())?;
            change(&tx, v)?;
            sql(tx.commit())?;
        }
        described(&a)
    })
    .await
    .map_err(|e| crate::ApiError(e.to_string()))??;
    Ok(axum::Json(found))
}
/// Whether scans of this source group files by where Galroon put them.
pub fn applies(c: &Connection, root_id: &str) -> R<bool> {
    let managed: bool =
        sql(c.query_row("SELECT role='managed' FROM roots WHERE id=?1", [root_id], |r| r.get(0)))?;
    Ok(managed && stored(c)?.is_some())
}
/// The parts of a resource as they are on the disk.
pub fn parts(source: &Path, title: &str, files: &[PathBuf], is_root: bool) -> R<Parts> {
    if source.is_dir() {
        let own = (!is_root).then(|| source.file_name().and_then(|n| n.to_str())).flatten();
        let name = own.map(str::to_owned).unwrap_or_else(|| folder_name(title));
        return Ok(Parts::Folder(if name.is_empty() { "Files".into() } else { name }));
    }
    let entry = source.file_name();
    let mut names = Vec::new();
    for file in files {
        let name = file.file_name().ok_or("Invalid filename")?;
        let text = name.to_str().ok_or("Invalid UTF-8 file name")?.to_owned();
        if Some(name) == entry {
            names.insert(0, text);
        } else {
            names.push(text);
        }
    }
    if names.is_empty() {
        return Err(say::NOTHING_TO_MOVE.into());
    }
    Ok(Parts::Files(names))
}
/// The same from the catalog alone, for a list of many.
pub fn parts_in_catalog(relative: &str, title: &str, files: &[String]) -> Parts {
    let base = Path::new(relative);
    let inside = |f: &String| Path::new(f).strip_prefix(base).is_ok_and(|rest| !rest.as_os_str().is_empty());
    if relative.is_empty() || files.iter().any(inside) {
        let own = base.file_name().and_then(|n| n.to_str()).map(str::to_owned);
        let name = own.unwrap_or_else(|| folder_name(title));
        return Parts::Folder(if name.is_empty() { "Files".into() } else { name });
    }
    let name = |f: &str| Path::new(f).file_name().and_then(|n| n.to_str()).unwrap_or(f).to_owned();
    let entry = name(relative);
    let mut names: Vec<String> = files.iter().map(|f| name(f)).collect();
    if let Some(at) = names.iter().position(|n| *n == entry) {
        names[..=at].rotate_right(1);
    }
    if names.is_empty() {
        names.push(entry);
    }
    Parts::Files(names)
}
/// Where a resource is in the library now, relative to it, unless it is still in a source.
pub fn position(c: &Connection, rid: &str) -> R<Option<PathBuf>> {
    let found: Option<String> = sql(c
        .query_row(
            "SELECT r.relative_path FROM resources r JOIN roots t ON t.id=r.root_id WHERE r.id=?1 AND t.role='managed'",
            [rid],
            |r| r.get(0),
        )
        .optional())?;
    Ok(found.map(PathBuf::from))
}
#[cfg(test)]
#[path = "filing_tests.rs"]
pub(crate) mod tests;
