//! What kind of material a resource holds: the game itself, a patch, save data, a soundtrack,
//! a drama or voice bonus, or other bonus material. Pure functions over names and file lists,
//! so automatic matching and the library-wide review use the same rules.
use regex::Regex;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

/// Every role a resource binding may carry, in the order a person reads them.
pub const ROLES: [&str; 7] = ["main", "patch", "extra", "soundtrack", "drama", "save", "unknown"];
/// The schema's CHECK for those roles. Schema 56 widened the old four-role check to this one.
pub const ROLE_CHECK: &str = "CHECK(role IN ('main','patch','extra','soundtrack','drama','save','unknown'))";
pub const OLD_ROLE_CHECK: &str = "CHECK(role IN ('main','patch','extra','unknown'))";
/// Patches and save data are small. Anything larger is treated as a game even when its name
/// mentions a patch ("Title + update 1.02", "パッチ適用済み").
pub const SMALL_BYTES: i64 = 2 * 1024 * 1024 * 1024;

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).unwrap())
}
fn save(s: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"(?i)セーブ|save[ _-]?(?:data|files?)|savedata|存档|存檔|存盘|存盤").is_match(s)
}
fn patch(s: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R,r"(?i)パッチ|修正(?:ファイル|プログラム|データ)|アップデート|(?:^|[^a-z])(?:update|patch|crack)|補丁|补丁|クラック|認証回避|免认证|免認證|no[ _-]?dvd|免dvd").is_match(s)
}
fn drama(s: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"(?i)ドラマ|drama|シチュエーション|音声(?:特典|データ|cd)|ボイス(?:特典|データ|cd)|ボイスドラマ")
        .is_match(s)
}
fn soundtrack(s: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"(?i)サウンドトラック|サントラ|soundtrack|\bost\b|ボーカル|vocal|主題歌|bgm|音楽集|music")
        .is_match(s)
}
fn audio(ext: &str) -> bool {
    matches!(
        ext,
        "wav"
            | "flac"
            | "mp3"
            | "ogg"
            | "m4a"
            | "ape"
            | "tak"
            | "opus"
            | "aac"
            | "wv"
            | "cue"
            | "log"
            | "m3u"
            | "m3u8"
    )
}
fn ignored(ext: &str) -> bool {
    matches!(
        ext,
        "txt"
            | "nfo"
            | "url"
            | "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "bmp"
            | "ini"
            | "htm"
            | "html"
            | "md5"
            | "sfv"
            | "accurip"
    )
}
fn last(path: &str) -> &str {
    path.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or(path)
}

/// The resource holds only music or voice files (with covers, logs and notes).
pub fn audio_only(files: &[(String, String)]) -> bool {
    let mut found = false;
    for (_, ext) in files {
        let ext = ext.to_ascii_lowercase();
        if ignored(&ext) {
            continue;
        }
        if !audio(&ext) {
            return false;
        }
        if !matches!(ext.as_str(), "cue" | "log" | "m3u" | "m3u8") {
            found = true;
        }
    }
    found
}

/// Pick a role for a resource that automatic matching bound to a work.
/// `path` is the resource path relative to its root, `files` the paths (relative to the resource)
/// and extensions of its files, `bytes` its total size. Returns "unknown" when nothing is clear,
/// so a game is never filed as bonus material by a guess.
pub fn classify(path: &str, files: &[(String, String)], bytes: i64) -> &'static str {
    let name: String = last(path).nfkc().collect();
    let nested = path.trim_end_matches(['/', '\\']).contains(['/', '\\']);
    if bytes <= SMALL_BYTES {
        if save(&name) {
            return "save";
        }
        if patch(&name) {
            return "patch";
        }
    }
    if audio_only(files) {
        let inner = files.iter().any(|(p, _)| {
            let p: String = p.nfkc().collect();
            drama(&p)
        });
        return if drama(&name) || inner { "drama" } else { "soundtrack" };
    }
    if nested && crate::matching::bonus_name(path) {
        return bonus_kind(&name);
    }
    if !nested && crate::matching::bonus_only_files(files) {
        let all: String =
            files.iter().map(|(p, _)| p.nfkc().collect::<String>()).collect::<Vec<_>>().join("\n");
        return bonus_kind(&all);
    }
    "unknown"
}
fn bonus_kind(text: &str) -> &'static str {
    if drama(text) {
        "drama"
    } else if soundtrack(text) {
        "soundtrack"
    } else {
        "extra"
    }
}

/// A more specific role for a resource already bound with `current`, or None to leave it.
/// Only unknown and generic bonus bindings are ever changed; a person's main, patch, soundtrack,
/// drama or save choice is kept.
pub fn refine(current: &str, path: &str, files: &[(String, String)], bytes: i64) -> Option<&'static str> {
    let next = classify(path, files, bytes);
    match current {
        "unknown" if next != "unknown" => Some(next),
        "extra" if matches!(next, "soundtrack" | "drama" | "save" | "patch") => Some(next),
        _ => None,
    }
}

/// Library-wide review: resources bound as unknown or generic bonus whose names or contents
/// point to a more specific kind. Nothing changes until a person applies the ones they keep.
pub fn suggestions(c: &rusqlite::Connection, limit: usize) -> Result<serde_json::Value, String> {
    let mut s=c.prepare("SELECT b.resource_id,b.work_id,b.role,r.revision,r.title,r.relative_path,w.title FROM resource_bindings b JOIN resources r ON r.id=b.resource_id JOIN works w ON w.id=b.work_id WHERE b.role IN ('unknown','extra') AND w.merged_into IS NULL ORDER BY r.relative_path,b.work_id").map_err(|e|e.to_string())?;
    let rows = s
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, String>(6)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    let mut more = false;
    let mut files: Option<(String, Vec<(String, String)>, i64)> = None;
    for (rid, wid, role, revision, title, path, work_title) in rows {
        if files.as_ref().is_none_or(|(id, _, _)| *id != rid) {
            let (list, bytes) = crate::automatch::resource_files(c, &rid, &path)?;
            files = Some((rid.clone(), list, bytes));
        }
        let (_, list, bytes) = files.as_ref().unwrap();
        if let Some(next) = refine(&role, &path, list, *bytes) {
            if items.len() == limit {
                more = true;
                break;
            }
            items.push(serde_json::json!({"resource_id":rid,"revision":revision,"title":title,"path":path,"work_id":wid,"work_title":work_title,"current":role,"suggested":next,"bytes":bytes}));
        }
    }
    Ok(serde_json::json!({"items":items,"more":more}))
}
#[derive(serde::Deserialize)]
pub struct Change {
    pub resource_id: String,
    pub revision: i64,
    pub work_id: String,
    pub role: String,
}
#[derive(serde::Deserialize)]
pub struct Apply {
    pub items: Vec<Change>,
}
/// Set the chosen kinds in one transaction. A resource that changed since the review fails the whole apply.
pub fn apply(c: &mut rusqlite::Connection, input: Apply) -> Result<serde_json::Value, String> {
    if input.items.is_empty() {
        return Err("Choose at least one resource".into());
    }
    if input.items.len() > 1000 {
        return Err("Apply at most 1000 changes at a time".into());
    }
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let mut grouped: std::collections::BTreeMap<String, (i64, Vec<(String, String)>)> =
        std::collections::BTreeMap::new();
    for item in input.items {
        if !ROLES.contains(&item.role.as_str()) {
            return Err("Invalid resource role".into());
        }
        let entry = grouped.entry(item.resource_id.clone()).or_insert((item.revision, Vec::new()));
        if entry.0 != item.revision {
            return Err("Resource changed. Review the suggestions again.".into());
        }
        entry.1.push((item.work_id, item.role));
    }
    let mut changed = 0;
    for (rid, (revision, roles)) in grouped {
        let primary: Option<String> = tx
            .query_row("SELECT work_id FROM resources WHERE id=?1", [&rid], |r| r.get(0))
            .map_err(|_| "Resource is unavailable".to_string())?;
        let mut list = crate::editions::bindings(&tx, &rid)?;
        for (wid, role) in roles {
            let b = list
                .iter_mut()
                .find(|b| b.work_id == wid)
                .ok_or("Resource changed. Review the suggestions again.")?;
            b.role = role;
        }
        crate::editions::manual_bindings_in(
            &tx,
            &rid,
            crate::editions::EditBindings { revision, primary_work_id: primary, bindings: list },
            "manual.references",
        )?;
        changed += 1;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(serde_json::json!({"changed":changed}))
}
pub async fn read_suggestions(
    axum::extract::State(a): axum::extract::State<crate::App>,
    h: axum::http::HeaderMap,
) -> crate::Result<serde_json::Value> {
    crate::access::authenticate(&a, &h)?;
    let db = a.db.clone();
    let value = tokio::task::spawn_blocking(move || {
        let c = db.lock().map_err(|e| e.to_string())?;
        suggestions(&c, 500)
    })
    .await
    .map_err(|e| crate::ApiError(e.to_string()))??;
    Ok(axum::Json(value))
}
pub async fn apply_changes(
    axum::extract::State(a): axum::extract::State<crate::App>,
    h: axum::http::HeaderMap,
    axum::Json(input): axum::Json<Apply>,
) -> crate::Result<serde_json::Value> {
    crate::access::authenticate(&a, &h)?;
    let db = a.db.clone();
    let value = tokio::task::spawn_blocking(move || {
        let mut c = db.lock().map_err(|e| e.to_string())?;
        apply(&mut c, input)
    })
    .await
    .map_err(|e| crate::ApiError(e.to_string()))??;
    Ok(axum::Json(value))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn f(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(p, e)| (p.to_string(), e.to_string())).collect()
    }
    const GB: i64 = 1024 * 1024 * 1024;
    #[test]
    fn names_and_contents_pick_the_kind() {
        assert_eq!(classify("2026/[261127] Game/セーブデータ", &f(&[("save01.dat", "dat")]), 1000), "save");
        assert_eq!(classify("[261127] Game 全CG存档.zip", &f(&[("x.zip", "zip")]), 5_000_000), "save");
        assert_eq!(
            classify("2026/[261127] Game/修正パッチ v1.02", &f(&[("patch.exe", "exe")]), 40_000_000),
            "patch"
        );
        assert_eq!(classify("[261127] Game_update_1.03.zip", &f(&[("x.zip", "zip")]), 80_000_000), "patch");
        assert_eq!(
            classify(
                "[261127] Game Original Soundtrack",
                &f(&[("01 Opening.flac", "flac"), ("cover.jpg", "jpg"), ("disc.cue", "cue")]),
                400_000_000
            ),
            "soundtrack"
        );
        assert_eq!(classify("[261127] Game ドラマCD", &f(&[("track01.mp3", "mp3")]), 90_000_000), "drama");
        assert_eq!(
            classify("[261127] Game 予約特典", &f(&[("限定版音声特典/track.wav", "wav")]), 90_000_000),
            "drama"
        );
        assert_eq!(
            classify("2026/[261127] Game/特典/設定資料集", &f(&[("book.pdf", "pdf")]), 20_000_000),
            "extra"
        );
        assert_eq!(
            classify("2026/[261127] Game/特典/サウンドトラック", &f(&[("bgm.zip", "zip")]), 200_000_000),
            "soundtrack"
        );
    }
    #[test]
    fn games_stay_unknown_even_when_their_names_mention_bonus_or_patches() {
        assert_eq!(
            classify(
                "[261127] Game (パッチ適用済み)",
                &f(&[("game.exe", "exe"), ("data.xp3", "xp3")]),
                6 * GB
            ),
            "unknown"
        );
        assert_eq!(
            classify("2026/[261127] Game 初回限定版 + update", &f(&[("game.iso", "iso")]), 3 * GB),
            "unknown"
        );
        assert_eq!(
            classify(
                "[261127] Game 特典CD同梱",
                &f(&[("setup.exe", "exe"), ("bonus/ost.flac", "flac")]),
                4 * GB
            ),
            "unknown"
        );
        assert_eq!(classify("[261127] Game", &f(&[("game.exe", "exe")]), 3 * GB), "unknown");
        assert_eq!(classify("[261127] Game", &f(&[("readme.txt", "txt")]), 10), "unknown");
    }
    #[test]
    fn refine_only_touches_unknown_and_generic_bonus() {
        let ost = f(&[("01.flac", "flac")]);
        assert_eq!(refine("unknown", "[261127] Game OST", &ost, 1), Some("soundtrack"));
        assert_eq!(refine("extra", "[261127] Game OST", &ost, 1), Some("soundtrack"));
        assert_eq!(refine("main", "[261127] Game OST", &ost, 1), None);
        assert_eq!(refine("patch", "[261127] Game OST", &ost, 1), None);
        assert_eq!(refine("unknown", "[261127] Game", &f(&[("game.exe", "exe")]), 3 * GB), None);
        assert_eq!(refine("extra", "2026/G/特典/設定資料", &f(&[("a.pdf", "pdf")]), 1), None);
    }
    #[test]
    fn the_schema_check_lists_every_role() {
        for role in ROLES {
            assert!(ROLE_CHECK.contains(&format!("'{role}'")));
        }
    }
    #[test]
    fn review_suggests_and_applies_with_history() {
        let t = tempfile::tempdir().unwrap();
        let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
        let mut c = db.lock().unwrap();
        c.execute_batch("INSERT INTO roots(id,path,label) VALUES('r','/lib','Lib');INSERT INTO works(id,title,original_title) VALUES('w','Game','Game');
   INSERT INTO resources(id,root_id,relative_path,title,kind,work_id) VALUES('game','r','G','G','folder','w'),('ost','r','G OST','G OST','folder','w'),('mine','r','G Soundtrack','G Soundtrack','folder','w');
   INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job) VALUES('f1','r','/lib/G/game.exe','G/game.exe',3000000000,'0','exe','j'),('f2','r','/lib/G OST/01.flac','G OST/01.flac',30000000,'0','flac','j'),('f3','r','/lib/G Soundtrack/01.flac','G Soundtrack/01.flac',30000000,'0','flac','j');
   INSERT INTO resource_files VALUES('game','f1'),('ost','f2'),('mine','f3');
   INSERT INTO resource_bindings(resource_id,work_id,role) VALUES('game','w','unknown'),('ost','w','extra'),('mine','w','main');").unwrap();
        let found = suggestions(&c, 10).unwrap();
        let items = found["items"].as_array().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["resource_id"], "ost");
        assert_eq!(items[0]["suggested"], "soundtrack");
        assert_eq!(found["more"], false);
        assert!(apply(
            &mut c,
            Apply {
                items: vec![Change {
                    resource_id: "ost".into(),
                    revision: 7,
                    work_id: "w".into(),
                    role: "soundtrack".into()
                }]
            }
        )
        .is_err());
        assert!(apply(
            &mut c,
            Apply {
                items: vec![Change {
                    resource_id: "ost".into(),
                    revision: 1,
                    work_id: "w".into(),
                    role: "boss".into()
                }]
            }
        )
        .is_err());
        apply(
            &mut c,
            Apply {
                items: vec![Change {
                    resource_id: "ost".into(),
                    revision: 1,
                    work_id: "w".into(),
                    role: "soundtrack".into(),
                }],
            },
        )
        .unwrap();
        assert_eq!(crate::editions::bindings(&c, "ost").unwrap()[0].role, "soundtrack");
        assert_eq!(
            c.query_row("SELECT count(*) FROM resource_history WHERE resource_id='ost'", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert!(suggestions(&c, 10).unwrap()["items"].as_array().unwrap().is_empty());
    }
    #[test]
    fn schema_55_collections_accept_the_new_roles_after_upgrade() {
        let t = tempfile::tempdir().unwrap();
        let path = t.path().join("library.sqlite");
        {
            let db = crate::db::open(&path).unwrap();
            let c = db.lock().unwrap();
            let schema: i64 = c.query_row("PRAGMA schema_version", [], |r| r.get(0)).unwrap();
            c.pragma_update(None, "writable_schema", true).unwrap();
            c.execute("UPDATE sqlite_schema SET sql=replace(sql,?1,?2) WHERE type='table' AND name='resource_bindings'",rusqlite::params![ROLE_CHECK,OLD_ROLE_CHECK]).unwrap();
            c.pragma_update(None, "schema_version", schema + 1).unwrap();
            c.pragma_update(None, "writable_schema", false).unwrap();
            c.pragma_update(None, "user_version", 55).unwrap();
            c.execute_batch("INSERT INTO roots(id,path,label) VALUES('r','/lib','Lib');INSERT INTO works(id,title,original_title) VALUES('w','Game','Game');INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES('x','r','X','X','folder');INSERT INTO resource_bindings(resource_id,work_id,role) VALUES('x','w','extra');").unwrap();
            assert!(c.execute("UPDATE resource_bindings SET role='soundtrack'", []).is_err());
        }
        let db = crate::db::open(&path).unwrap();
        let c = db.lock().unwrap();
        assert_eq!(
            c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(),
            crate::db::SCHEMA_VERSION
        );
        for role in ["soundtrack", "drama", "save", "extra"] {
            c.execute("UPDATE resource_bindings SET role=?1", [role]).unwrap();
        }
        assert!(c.execute("UPDATE resource_bindings SET role='boss'", []).is_err());
        assert_eq!(c.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0)).unwrap(), "ok");
    }
}
