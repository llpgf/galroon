use super::*;
use crate::{db::Db, plans, scan, undo};

pub(crate) struct Shelf {
    pub t: tempfile::TempDir,
    pub db: Db,
    pub library: PathBuf,
}
impl Shelf {
    /// A source with these files (each holds its own name), and an empty folder beside it to file into.
    pub fn new(files: &[&str]) -> Self {
        let t = tempfile::tempdir().unwrap();
        let library = t.path().join("Library");
        fs::create_dir(&library).unwrap();
        fs::create_dir(t.path().join("Incoming")).unwrap();
        let db = crate::db::open(&t.path().join("state/library.sqlite")).unwrap();
        db.lock()
            .unwrap()
            .execute(
                "INSERT INTO roots(id,path,label) VALUES('in',?1,'Incoming')",
                [t.path().join("Incoming").to_string_lossy()],
            )
            .unwrap();
        let shelf = Self { t, db, library };
        shelf.add(files);
        shelf
    }
    pub fn add(&self, files: &[&str]) {
        for file in files {
            write(&self.t.path().join("Incoming").join(file));
        }
        self.scan("in");
    }
    pub fn scan(&self, root: &str) {
        let spec = scan::ScanSpec { root_id: root.into(), scope: String::new(), exclude: vec![] };
        let job = scan::create(&self.db, spec).unwrap();
        scan::run(self.db.clone(), job);
    }
    pub fn library_id(&self) -> String {
        self.one("SELECT id FROM roots WHERE role='managed'")
    }
    pub fn one(&self, query: &str) -> String {
        self.db.lock().unwrap().query_row(query, [], |r| r.get(0)).unwrap()
    }
    pub fn count(&self, query: &str) -> i64 {
        self.db.lock().unwrap().query_row(query, [], |r| r.get(0)).unwrap()
    }
    pub fn language(&self, language: Language) {
        change(&self.db.lock().unwrap(), Change { language: Some(language), ..Default::default() }).unwrap();
    }
    pub fn work(&self, id: &str, title: &str, released: &str, developer: &str) {
        self.db
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO works(id,title,original_title,released,developer,vndb_id) VALUES(?1,?2,?2,?3,?4,?1)",
                params![id, title, released, developer],
            )
            .unwrap();
    }
    /// What VNDB says about the studio of a work, as the downloaded page has it.
    pub fn page(&self, work: &str, developers: Value) {
        let library = crate::artwork_library::Library::open(&self.t.path().join("state")).unwrap();
        let page = json!({"vn":{"id":work,"developers":developers}});
        library.save_profile(&format!("exploration.v4.work.{work}.1"), &page).unwrap();
    }
    pub fn matched(&self, path: &str, work: &str, role: &str) -> String {
        let c = self.db.lock().unwrap();
        let rid: String = c
            .query_row("SELECT id FROM resources WHERE relative_path=?1", [path], |r| r.get(0))
            .unwrap_or_else(|_| panic!("no resource {path}"));
        c.execute("UPDATE resources SET work_id=?2 WHERE id=?1", params![rid, work]).unwrap();
        c.execute(
            "INSERT OR REPLACE INTO resource_bindings(resource_id,work_id,role) VALUES(?1,?2,?3)",
            params![rid, work, role],
        )
        .unwrap();
        rid
    }
    pub fn plan(&self, rid: &str) -> Value {
        plans::organize(&self.db, rid, self.library.to_str().unwrap()).unwrap()
    }
    pub fn carry_out(&self, plan: &Value) {
        let pid = plan["id"].as_str().unwrap();
        plans::approve(&self.db, pid, plan["digest"].as_str().unwrap()).unwrap();
        assert_eq!(plans::execute(&self.db, pid).unwrap()["state"], "completed");
    }
    pub fn file(&self, path: &str, work: &str, role: &str) -> Value {
        let plan = self.plan(&self.matched(path, work, role));
        self.carry_out(&plan);
        plan
    }
    /// Every file in the library, relative to it.
    pub fn tree(&self) -> Vec<String> {
        let mut found = Vec::new();
        let mut pending = vec![self.library.clone()];
        while let Some(dir) = pending.pop() {
            for entry in fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    pending.push(path);
                } else {
                    let relative: Vec<String> = path
                        .strip_prefix(&self.library)
                        .unwrap()
                        .components()
                        .map(|p| p.as_os_str().to_str().unwrap().nfc().collect())
                        .collect();
                    found.push(relative.join("/"));
                }
            }
        }
        found.sort();
        found
    }
}
fn write(path: &Path) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, path.to_string_lossy().as_bytes()).unwrap();
}

#[test]
fn a_filed_library_reads_like_one_without_galroon() {
    let shelf = Shelf::new(&[
        "(18禁ゲーム) [231027] アイコトバ.rar",
        "Bonus/voice.mp3",
        "Set.part1.rar",
        "Set.part2.rar",
        "Loose/setup.exe",
        "Loose/data/a.bin",
    ]);
    shelf.language(Language::TraditionalChinese);
    shelf.work("v1", "アイコトバ-Silver Snow Sister-", "2023-10-27", "Azarashi Soft+1, Other");
    shelf.page("v1", json!([{"id":"p1","name":"Azarashi Soft+1","original":"あざらしそふと＋1"},{"id":"p9","name":"Other"}]));
    shelf.work("v2", "Fate/stay night", "2004-01", "Type-Moon");
    shelf.work("v3", "無題", "TBA", "");
    shelf.file("(18禁ゲーム) [231027] アイコトバ.rar", "v1", "unknown");
    shelf.file("Bonus", "v1", "extra");
    shelf.file("Set.part1.rar", "v2", "main");
    shelf.file("Loose", "v3", "main");
    assert_eq!(
        shelf.tree(),
        [
            "Type-Moon/[2004-01] Fate／stay night/遊戲本體/Set.part1.rar",
            "Type-Moon/[2004-01] Fate／stay night/遊戲本體/Set.part2.rar",
            "_未知品牌/[日期不明] 無題/遊戲本體/Loose/data/a.bin",
            "_未知品牌/[日期不明] 無題/遊戲本體/Loose/setup.exe",
            "あざらしそふと＋1/[2023-10-27] アイコトバ-Silver Snow Sister-/特典/Bonus/voice.mp3",
            "あざらしそふと＋1/[2023-10-27] アイコトバ-Silver Snow Sister-/遊戲本體/(18禁ゲーム) [231027] アイコトバ.rar",
        ]
    );
    // Nothing is left of the folders the files came from, and a scan finds nothing new.
    assert_eq!(fs::read_dir(shelf.t.path().join("Incoming")).unwrap().count(), 0);
    let before = shelf.count("SELECT count(*) FROM resources");
    shelf.scan(&shelf.library_id());
    assert_eq!(shelf.count("SELECT count(*) FROM resources"), before);
    assert_eq!(shelf.count("SELECT count(*) FROM files WHERE availability!='present'"), 0);
}
#[test]
fn filing_and_undoing_brings_everything_back() {
    let shelf = Shelf::new(&["One.zip", "Two/a.bin", "V.part1.rar", "V.part2.rar"]);
    shelf.work("v1", "Game", "2020-01-01", "Studio");
    let plans: Vec<Value> =
        ["One.zip", "Two", "V.part1.rar"].iter().map(|p| shelf.file(p, "v1", "main")).collect();
    assert_eq!(shelf.tree().len(), 4);
    for plan in plans.iter().rev() {
        let undo = undo::prepare(&shelf.db, plan["id"].as_str().unwrap()).unwrap();
        shelf.carry_out(&undo);
    }
    assert_eq!(fs::read_dir(&shelf.library).unwrap().count(), 0);
    for file in ["One.zip", "Two/a.bin", "V.part1.rar", "V.part2.rar"] {
        assert!(shelf.t.path().join("Incoming").join(file).is_file(), "{file}");
    }
}
#[test]
fn a_work_stays_in_one_folder_whatever_changes() {
    let shelf = Shelf::new(&["game.zip", "patch.zip", "ost.zip", "other.zip"]);
    shelf.language(Language::Japanese);
    shelf.work("v1", "Old title", "2020-01-01", "Studio");
    shelf.page("v1", json!([{"id":"p1","name":"Studio","original":"スタジオ"}]));
    shelf.file("game.zip", "v1", "main");
    let c = "UPDATE works SET original_title='New title',released='2021-02-02'";
    shelf.db.lock().unwrap().execute(c, []).unwrap();
    shelf.page("v1", json!([{"id":"p1","name":"Studio","original":"新スタジオ"}]));
    shelf.file("patch.zip", "v1", "patch");
    shelf.language(Language::English);
    shelf.file("ost.zip", "v1", "soundtrack");
    // Nothing moved by itself, and a second work of the studio joins the folder it has.
    shelf.work("v2", "Second", "2022-01-01", "Studio");
    shelf.page("v2", json!([{"id":"p1","name":"Studio","original":"新スタジオ"}]));
    shelf.file("other.zip", "v2", "main");
    assert_eq!(
        shelf.tree(),
        [
            "スタジオ/[2020-01-01] Old title/Soundtrack/ost.zip",
            "スタジオ/[2020-01-01] Old title/ゲーム本編/game.zip",
            "スタジオ/[2020-01-01] Old title/パッチ/patch.zip",
            "スタジオ/[2022-01-01] Second/Game files/other.zip",
        ]
    );
}
#[test]
fn names_that_are_taken_get_something_to_tell_them_apart() {
    let shelf = Shelf::new(&["a/Game.zip", "b/Game.zip", "x/Set/1", "y/Set/1", "s.7z.001", "s.7z.002"]);
    for (work, title) in [("v1", "Same"), ("v2", "SAME"), ("v3", "Same")] {
        shelf.work(work, title, "2020-01-01", "Studio");
    }
    // Files of one name from different folders, as separate resources.
    shelf.db.lock().unwrap().execute_batch("DELETE FROM resource_files; DELETE FROM resources").unwrap();
    // As the catalog of this system writes it.
    let native = |path: &str| path.replace('/', std::path::MAIN_SEPARATOR_STR);
    let make = |id: &str, path: &str| {
        let path = &native(path);
        let c = shelf.db.lock().unwrap();
        c.execute(
            "INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES(?1,'in',?2,?2,'x')",
            [id, path.as_str()],
        )
        .unwrap();
        let (from, to) = scan::below(path);
        c.execute(
            "INSERT INTO resource_files SELECT ?1,id FROM files WHERE relative_path=?2 OR (relative_path>=?3 AND relative_path<?4)",
            params![id, path, from, to],
        )
        .unwrap();
    };
    for (id, path) in [("1", "a/Game.zip"), ("2", "b/Game.zip"), ("3", "x/Set"), ("4", "y/Set")] {
        make(id, path);
        shelf.file(&native(path), "v1", "main");
    }
    make("5", "s.7z.001");
    shelf
        .db
        .lock()
        .unwrap()
        .execute("INSERT INTO resource_files SELECT '5',id FROM files WHERE relative_path='s.7z.002'", [])
        .unwrap();
    write(&shelf.library.join("Studio/[2020-01-01] Same/Game files/S.7z.002"));
    shelf.file("s.7z.001", "v1", "main");
    let tree = shelf.tree();
    for wanted in ["Game.zip", "Game (2).zip", "Set/1", "Set (2)/1", "(2)/s.7z.001", "(2)/s.7z.002"] {
        let wanted = format!("Studio/[2020-01-01] Same/Game files/{wanted}");
        assert!(tree.contains(&wanted), "{wanted} in {tree:?}");
    }
    // Another work of the same name, also when only the case differs, gets a folder of its own.
    let mut planner =
        Planner::new(&shelf.db.lock().unwrap(), Some(&shelf.library), Language::English).unwrap().unwrap();
    let c = shelf.db.lock().unwrap();
    assert_eq!(planner.work(&c, "v2").unwrap().1, "[2020-01-01] SAME [v2]");
    assert_eq!(planner.work(&c, "v3").unwrap().1, "[2020-01-01] Same [v3]");
    assert_eq!(planner.work(&c, "v1").unwrap().1, "[2020-01-01] Same");
}
#[test]
fn a_plan_does_not_put_files_into_the_folder_of_another_work() {
    let shelf = Shelf::new(&["a.zip", "b.zip"]);
    shelf.work("v1", "Same", "2020-01-01", "Studio");
    shelf.work("v2", "Same", "2020-01-01", "Studio");
    let first = shelf.plan(&shelf.matched("a.zip", "v1", "main"));
    let second = shelf.plan(&shelf.matched("b.zip", "v2", "main"));
    shelf.carry_out(&first);
    let approved =
        plans::approve(&shelf.db, second["id"].as_str().unwrap(), second["digest"].as_str().unwrap());
    assert_eq!(approved.unwrap_err(), crate::say::PLAN_CHANGED.text);
    shelf.file("b.zip", "v2", "main");
    assert_eq!(shelf.tree()[1], "Studio/[2020-01-01] Same/Game files/a.zip");
}
#[test]
fn studios_have_one_folder_and_can_be_given_a_name() {
    let shelf = Shelf::new(&["a.zip", "b.zip", "c.zip", "d.zip"]);
    shelf.language(Language::English);
    for (work, id) in [("v1", "p1"), ("v2", "p2"), ("v3", "p1"), ("v4", "p1")] {
        shelf.work(work, work, "2020-01-01", "Romanised");
        shelf.page(work, json!([{"id":id,"name":"Romanised","original":null}]));
    }
    let name = |key: &str, folder: Option<&str>| {
        let studio = StudioChange { key: key.into(), folder: folder.map(Into::into) };
        change(&shelf.db.lock().unwrap(), Change { studio: Some(studio), ..Default::default() })
    };
    for bad in ["", "a/b", "ends.", ".hidden", "CON"] {
        assert!(name("p1", Some(bad)).is_err(), "{bad}");
    }
    name("p1", Some("My name")).unwrap();
    name("p2", Some("My name")).unwrap();
    shelf.file("a.zip", "v1", "main");
    shelf.file("b.zip", "v2", "main");
    // A studio written on the work itself goes before all of that.
    let own = r#"UPDATE works SET developer='Mine',overrides='{"developer":"Mine"}' WHERE id='v3'"#;
    shelf.db.lock().unwrap().execute(own, []).unwrap();
    shelf.file("c.zip", "v3", "main");
    name("p1", None).unwrap();
    shelf.file("d.zip", "v4", "main");
    assert_eq!(
        shelf.tree(),
        [
            "Mine/[2020-01-01] v3/Game files/c.zip",
            "My name/[2020-01-01] v1/Game files/a.zip",
            "My name/[2020-01-01] v2/Game files/b.zip",
            "Romanised/[2020-01-01] v4/Game files/d.zip",
        ]
    );
    let found = overview(&shelf.db.lock().unwrap()).unwrap();
    assert_eq!((&found["legacy"], &found["language"]), (&json!(false), &json!("en")));
    assert_eq!(found["languages"]["ja"]["patch"], "パッチ");
    let p2 = found["studios"].as_array().unwrap().iter().find(|s| s["key"] == "p2").unwrap();
    assert_eq!((&p2["folder"], &p2["custom"], &p2["works"]), (&json!("My name"), &json!(true), &json!(1)));
}
#[test]
fn a_library_with_old_names_keeps_them_until_asked() {
    let shelf = Shelf::new(&["a.zip", "b.zip"]);
    shelf.work("v1", "Game", "2020-01-01", "Studio");
    shelf
        .db
        .lock()
        .unwrap()
        .execute(
            "INSERT INTO settings(key,value) VALUES(?1,?2)",
            [crate::managed_root::KEY, scan::canonical(&shelf.library).unwrap().to_str().unwrap()],
        )
        .unwrap();
    shelf.file("a.zip", "v1", "patch");
    assert!(shelf.tree()[0].starts_with("Game [v1]/Patches/a ["), "{:?}", shelf.tree());
    assert_eq!(stored(&shelf.db.lock().unwrap()).unwrap(), None);
    shelf.language(Language::English);
    shelf.file("b.zip", "v1", "main");
    assert_eq!(shelf.tree()[1], "Studio/[2020-01-01] Game/Game files/b.zip");
}
#[test]
fn files_put_into_the_library_by_hand_are_grouped_by_where_they_are() {
    let shelf = Shelf::new(&["a.zip"]);
    shelf.language(Language::TraditionalChinese);
    shelf.work("v1", "Game", "2020-01-01", "Studio");
    shelf.file("a.zip", "v1", "main");
    let work = "Studio/[2020-01-01] Game";
    for file in [
        "Studio/[2020-01-01] Game/遊戲本體/new.zip",
        "Studio/[2020-01-01] Game/遊戲本體/Disc/a.iso",
        "Studio/[2020-01-01] Game/遊戲本體/Disc/b/c.iso",
        "Studio/[2020-01-01] Game/Patches/p.part1.rar",
        "Studio/[2020-01-01] Game/Patches/p.part2.rar",
        "Studio/[2020-01-01] Game/OST/1.flac",
        "Studio/[2020-01-01] Game/readme.pdf",
        "Studio/Artbook/1.png",
        "New download/data/x.bin",
        "New download/setup.exe",
        "_未辨識/What/a.bin",
        "_未辨識/what.zip",
        "top.zip",
    ] {
        write(&shelf.library.join(file));
    }
    shelf.scan(&shelf.library_id());
    let c = shelf.db.lock().unwrap();
    let found: Vec<String> = c
        .prepare("SELECT relative_path FROM resources ORDER BY relative_path")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .map(|p| p.unwrap().replace('\\', "/").nfc().collect())
        .collect();
    let mut wanted: Vec<String> =
        ["Patches/p.part1.rar", "OST", "readme.pdf", "遊戲本體/new.zip", "遊戲本體/Disc", "遊戲本體/a.zip"]
            .iter()
            .map(|p| format!("{work}/{p}"))
            .chain(
                ["Studio/Artbook", "New download", "_未辨識/What", "_未辨識/what.zip", "top.zip"]
                    .map(Into::into),
            )
            .collect();
    wanted.sort();
    assert_eq!(found, wanted);
}
#[test]
fn folder_names_work_everywhere_and_never_end_in_the_middle_of_a_character() {
    assert_eq!(folder_name("a:b*c?\"d\"<e>|f\\g/h"), "a：b＊c？＂d＂＜e＞｜f＼g／h");
    assert_eq!(folder_name(" Ends with dots... "), "Ends with dots");
    assert_eq!(folder_name(".hack"), "．hack");
    assert_eq!(
        (folder_name("con.x"), folder_name("COM5"), folder_name("Compass")),
        ("_con.x".into(), "_COM5".into(), "Compass".into())
    );
    let long = folder_name(&"長い題名。".repeat(40));
    assert!(
        long.len() <= NAME_BYTES && long.len() > NAME_BYTES - 4 && "長い題名。".repeat(40).starts_with(&long)
    );
    let words = Language::Japanese.words();
    let work = work_name("2020-02-03", &"長".repeat(200), words);
    assert!(work.len() <= NAME_BYTES && work.starts_with("[2020-02-03] 長"));
    let told_apart = with_suffix(&work, " [v12345]");
    assert!(told_apart.len() <= NAME_BYTES && told_apart.ends_with("長 [v12345]"));
    assert_eq!(work_name("2020-02-03x", "A", words), "[発売日不明] A");
    assert_eq!(fold("ガ"), fold("か\u{3099}").replace('が', "ガ"));
}
#[test]
fn an_original_name_is_never_cut_for_a_number() {
    let shelf = Shelf::new(&[]);
    let mut planner = Planner::new(&shelf.db.lock().unwrap(), None, Language::English).unwrap().unwrap();
    let long = format!("{}.rar", "x".repeat(251));
    let file = || Parts::Files(vec![long.clone()]);
    assert_eq!(planner.fit("t".into(), &file(), None), Place { folder: "t".into(), leaf: long.clone() });
    assert_eq!(planner.fit("t".into(), &file(), None), Place { folder: "t/(2)".into(), leaf: long.clone() });
    assert_eq!(planner.fit("t".into(), &file(), None).folder, Path::new("t/(3)"));
    // What is there already stays where it is.
    let own = Path::new("t/(2)").join(&long);
    assert_eq!(planner.fit("t".into(), &file(), Some(&own)).folder, Path::new("t/(2)"));
}
#[test]
fn a_backup_keeps_the_layout() {
    let shelf = Shelf::new(&[]);
    shelf.language(Language::Japanese);
    let c = shelf.db.lock().unwrap();
    crate::backup::clean_credentials(&c).unwrap();
    assert_eq!(stored(&c).unwrap().unwrap().language, Language::Japanese);
}
#[test]
fn every_language_names_every_folder_and_no_two_types_alike() {
    for language in Language::ALL {
        let words = language.words();
        let types: std::collections::BTreeSet<_> = words.types().into_iter().collect();
        assert_eq!(types.len(), 6);
        for name in words.types().into_iter().chain([words.no_studio, words.no_date, words.unmatched]) {
            assert_eq!(folder_name(name), name);
        }
    }
}
#[test]
fn the_first_language_stays_until_it_is_changed_on_purpose() {
    let shelf = Shelf::new(&[]);
    let c = shelf.db.lock().unwrap();
    begin(&c, Language::Japanese).unwrap();
    begin(&c, Language::English).unwrap();
    assert_eq!(stored(&c).unwrap().unwrap().language, Language::Japanese);
}
#[test]
fn files_of_no_work_have_a_place_until_they_are_matched() {
    let shelf = Shelf::new(&["[2023-10-27] Odd/cover.jpg", "[2023-10-27] Odd/a.bin", "Known.rar"]);
    shelf.language(Language::TraditionalChinese);
    let rid = shelf.one("SELECT id FROM resources WHERE title LIKE '%Odd%'");
    let list = |key: &str| {
        let found =
            crate::organize_batch::candidates(&shelf.db.lock().unwrap(), 10, Language::English).unwrap();
        let items: Vec<String> =
            found[key].as_array().unwrap().iter().map(|i| i["target"].as_str().unwrap().into()).collect();
        items
    };
    assert_eq!(list("unmatched"), ["_未辨識/Known.rar", "_未辨識/[2023-10-27] Odd"]);
    assert_eq!(list("items"), Vec::<String>::new());
    // Only on purpose, not by forgetting to match.
    let library = shelf.library.to_str().unwrap();
    assert_eq!(plans::organize(&shelf.db, &rid, library).unwrap_err(), say::MATCH_FIRST.text);
    let how = plans::How { unmatched: true, ..Default::default() };
    let first = plans::organize_checked(&shelf.db, &rid, library, how).unwrap();
    shelf.carry_out(&first);
    let there = ["_未辨識/[2023-10-27] Odd/a.bin", "_未辨識/[2023-10-27] Odd/cover.jpg"];
    assert_eq!(shelf.tree(), there);
    // A folder that looks like that of a work is still one resource, and its cover is a file like others.
    shelf.scan(&shelf.library_id());
    assert_eq!(shelf.count("SELECT count(*) FROM resources"), 2);
    assert_eq!(shelf.count("SELECT count(*) FROM files WHERE root_id!='in' AND availability='present'"), 2);
    assert_eq!(list("unmatched"), ["_未辨識/Known.rar"]);
    // Once it has a work it is offered again, and moves there.
    shelf.work("v1", "Odd", "2023-10-27", "Studio");
    let path = shelf.one("SELECT relative_path FROM resources WHERE root_id!='in'");
    shelf.matched(&path, "v1", "main");
    assert_eq!(list("items"), ["Studio/[2023-10-27] Odd/遊戲本體/[2023-10-27] Odd"]);
    let second = shelf.plan(&rid);
    shelf.carry_out(&second);
    assert!(!shelf.library.join("_未辨識").exists());
    for plan in [second, first] {
        let undo = crate::undo::prepare(&shelf.db, plan["id"].as_str().unwrap()).unwrap();
        shelf.carry_out(&undo);
    }
    assert_eq!(shelf.tree(), Vec::<String>::new());
    assert!(shelf.t.path().join("Incoming/[2023-10-27] Odd/a.bin").exists());
}
#[test]
fn a_library_can_begin_with_files_of_no_work() {
    let shelf = Shelf::new(&["One/a.bin", "Two/b.bin"]);
    let library = shelf.library.to_str().unwrap().to_owned();
    begin(&shelf.db.lock().unwrap(), Language::Japanese).unwrap();
    for title in ["One", "Two"] {
        let rid = shelf.one(&format!("SELECT id FROM resources WHERE title='{title}'"));
        let how = plans::How { unmatched: true, ..Default::default() };
        let plan = plans::organize_checked(&shelf.db, &rid, &library, how).unwrap();
        shelf.carry_out(&plan);
        assert_eq!(stored(&shelf.db.lock().unwrap()).unwrap().unwrap().language, Language::Japanese);
    }
    assert_eq!(shelf.tree(), ["_未識別/One/a.bin", "_未識別/Two/b.bin"]);
    // Without the layout a scan would take the whole folder for one resource.
    shelf.scan(&shelf.library_id());
    assert_eq!(shelf.count("SELECT count(*) FROM resources"), 2);
    // Files a person puts there are grouped the same way.
    write(&shelf.library.join("_未識別/Three/c.bin"));
    shelf.scan(&shelf.library_id());
    assert_eq!(shelf.count("SELECT count(*) FROM resources"), 3);
}
