use super::*;
use crate::{filing::tests::Shelf, plans};
use serde_json::json;

const JPG: &[u8] = b"\xff\xd8\xff\xe0 the cover \xff\xd9";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n another cover";
const WORK: &str = "あざらしそふと/[2023-10-27] アイコトバ";

/// The background work of one collection, including follow-up rounds on slower disks.
struct Pen<'a> {
    shelf: &'a Shelf,
    state: State,
}
impl<'a> Pen<'a> {
    fn new(shelf: &'a Shelf) -> Self {
        Self { shelf, state: State::default() }
    }
    fn base(&self) -> PathBuf {
        self.shelf.t.path().join("state")
    }
    fn turn(&self) -> Outcome {
        update(&self.shelf.db, &self.base(), &self.state, || Some(())).unwrap()
    }
    fn write(&self) -> Outcome {
        let mut total = self.turn();
        while total.more {
            let next = self.turn();
            total.written += next.written;
            total.removed += next.removed;
            total.more = next.more;
            total.waiting = next.waiting;
        }
        total
    }
    fn picture(&self, url: &str, mime: &str, bytes: &[u8]) {
        let image = crate::artwork_cache::Image { mime: mime.into(), bytes: bytes.to_vec() };
        crate::artwork_library::Library::open(&self.base()).unwrap().put(url, &image).unwrap();
        self.shelf.db.lock().unwrap().execute("UPDATE works SET cover=?1 WHERE id='v1'", [url]).unwrap();
    }
    fn at(&self, path: &str) -> PathBuf {
        join(&self.shelf.library, path)
    }
    fn read(&self, path: &str) -> String {
        fs::read_to_string(self.at(path)).unwrap()
    }
    fn info(&self, folder: &str) -> Info {
        read(&self.at(&format!("{folder}/{DATA}"))).unwrap()
    }
    fn set(&self, sql: &str) {
        self.shelf.db.lock().unwrap().execute_batch(sql).unwrap();
    }
}
/// One work, filed under Traditional Chinese names.
fn filed() -> (Shelf, Value) {
    let shelf = Shelf::new(&["アイコトバ.rar", "Bonus/voice.mp3"]);
    shelf.language(Language::TraditionalChinese);
    shelf.work("v1", "アイコトバ", "2023-10-27", "あざらしそふと");
    let plan = shelf.file("アイコトバ.rar", "v1", "main");
    (shelf, plan)
}
fn undo(shelf: &Shelf, plan: &Value) {
    let undo = crate::undo::prepare(&shelf.db, plan["id"].as_str().unwrap()).unwrap();
    let (id, digest) = (undo["id"].as_str().unwrap(), undo["digest"].as_str().unwrap());
    plans::approve(&shelf.db, id, digest).unwrap();
    assert_eq!(plans::execute(&shelf.db, id).unwrap()["state"], "completed");
}

#[test]
fn a_work_folder_explains_itself_without_galroon() {
    let (shelf, _) = filed();
    let pen = Pen::new(&shelf);
    pen.picture("https://t.vndb.org/cv/1.jpg", "image/jpeg", JPG);
    pen.set(
        "UPDATE works SET title='Aikotoba',aliases='[\"Password\"]',description='A [b]town[/b] of [url=/c1]snow[/url]. [spoiler]She is a ghost.[/spoiler]',tags='[\"ADV\"]',status='completed',personal_rating=85,notes='my secret' WHERE id='v1';
         INSERT INTO custom_tags(id,name,name_key) VALUES('t','冬天看','冬天看'); INSERT INTO custom_tag_works(tag_id,work_id) VALUES('t','v1');
         INSERT INTO bangumi_links(work_id,subject_id) VALUES('v1',42);",
    );
    let out = pen.write();
    assert_eq!((out.written, out.removed, out.more, out.waiting), (4, 0, false, false));
    let about = pen.read(&format!("{WORK}/作品資訊.txt"));
    for line in [
        "\u{feff}アイコトバ\r\n",
        "標題：Aikotoba\r\n",
        "別名：Password\r\n",
        "品牌：あざらしそふと\r\n",
        "發售日：2023-10-27\r\n",
        "狀態：已完成\r\n",
        "評分：8.5 / 10\r\n",
        "標籤：冬天看\r\n",
        "https://vndb.org/v1\r\n",
        "https://bgm.tv/subject/42\r\n",
        "A town of snow.\r\n",
        "[遊戲本體]\r\n  アイコトバ.rar (",
    ] {
        assert!(about.contains(line), "{line:?} in {about}");
    }
    assert!(!about.contains("ghost") && !about.contains("my secret"));
    assert_eq!(fs::read(pen.at(&format!("{WORK}/cover.jpg"))).unwrap(), JPG);

    let info = pen.info(WORK);
    assert_eq!((info.vndb_id.as_deref(), info.bangumi_id, info.id.as_str()), (Some("v1"), Some(42), "v1"));
    assert_eq!(info.files[0].path, "遊戲本體/アイコトバ.rar");
    assert_eq!((info.files[0].role.as_str(), info.files[0].files), ("main", 1));
    let personal = info.personal.unwrap();
    assert_eq!((personal.status.as_str(), personal.rating), ("completed", Some(85)));
    assert_eq!((personal.tags, personal.notes), (vec!["冬天看".to_owned()], String::new()));

    let page = pen.read(INDEX);
    assert!(page.contains(&format!("\"f\":\"{WORK}\"")) && page.contains("\"c\":\"cover.jpg\""));
    assert!(!page.contains("{{") && page.contains("lang=\"zh-TW\""));
    // Nothing is written twice, also not by a Core that has just started.
    assert_eq!(pen.write(), Outcome::default());
    assert_eq!(Pen::new(&shelf).write(), Outcome::default());
}
#[test]
fn a_scan_does_not_take_the_files_for_parts_of_a_work() {
    let (shelf, _) = filed();
    let pen = Pen::new(&shelf);
    pen.picture("https://t.vndb.org/cv/1.jpg", "image/jpeg", JPG);
    pen.write();
    // The same names one folder deeper belong to the person.
    fs::write(pen.at(&format!("{WORK}/遊戲本體/cover.jpg")), JPG).unwrap();
    shelf.scan(&shelf.library_id());
    assert_eq!(shelf.count("SELECT count(*) FROM files WHERE root_id!='in'"), 2);
}
#[test]
fn what_a_person_changed_is_never_written_or_removed() {
    let (shelf, plan) = filed();
    let pen = Pen::new(&shelf);
    pen.picture("https://t.vndb.org/cv/1.jpg", "image/jpeg", JPG);
    pen.write();
    let (about, cover) = (format!("{WORK}/作品資訊.txt"), format!("{WORK}/cover.jpg"));
    let mine = pen.read(&about).replace("由 Galroon", "由我");
    fs::write(pen.at(&about), &mine).unwrap();
    fs::write(pen.at(&cover), "my own picture").unwrap();
    pen.picture("https://t.vndb.org/cv/2.jpg", "image/jpeg", &[JPG, b"2"].concat());
    pen.set("UPDATE works SET title='Changed' WHERE id='v1'");
    // The data file and the page only, whether Core knew the files before or not.
    assert_eq!(pen.write().written, 2);
    pen.set("UPDATE works SET title='Changed again' WHERE id='v1'");
    assert_eq!(Pen::new(&shelf).write().written, 2);
    assert_eq!(pen.info(WORK).title, "Changed again");
    undo(&shelf, &plan);
    pen.write();
    assert_eq!(pen.read(&about), mine);
    assert_eq!(pen.read(&cover), "my own picture");
    // One that was thrown away comes back.
    let plan = shelf.file("アイコトバ.rar", "v1", "main");
    fs::remove_file(pen.at(&about)).unwrap();
    Pen::new(&shelf).write();
    assert!(pen.read(&about).contains("由 Galroon"));
    drop(plan);
}
#[test]
fn an_undo_leaves_nothing_of_galroon_behind() {
    let (shelf, main) = filed();
    let pen = Pen::new(&shelf);
    pen.picture("https://t.vndb.org/cv/1.jpg", "image/jpeg", JPG);
    let extra = shelf.file("Bonus", "v1", "extra");
    pen.write();
    undo(&shelf, &extra);
    assert!(pen.at(&format!("{WORK}/{DATA}")).exists(), "the game is still there");
    undo(&shelf, &main);
    assert_eq!(shelf.tree(), Vec::<String>::new());
    assert_eq!(fs::read_dir(&shelf.library).unwrap().count(), 0);
    // Filed again, everything is written again.
    shelf.file("アイコトバ.rar", "v1", "main");
    assert_eq!(pen.write().written, 4);
}
#[test]
fn covers_follow_the_work_and_wait_for_their_download() {
    let (shelf, _) = filed();
    let pen = Pen::new(&shelf);
    pen.set("UPDATE works SET cover='https://t.vndb.org/cv/1.jpg' WHERE id='v1'");
    let out = pen.write();
    assert_eq!((out.written, out.waiting), (3, true));
    pen.picture("https://t.vndb.org/cv/1.jpg", "image/jpeg", JPG);
    let out = pen.write();
    assert_eq!((out.written, out.waiting), (3, false), "the cover, its hash and the page");
    pen.picture("https://t.vndb.org/cv/2.png", "image/png", PNG);
    let out = pen.write();
    assert_eq!((out.written, out.removed), (3, 1));
    assert_eq!(fs::read(pen.at(&format!("{WORK}/cover.png"))).unwrap(), PNG);
    assert!(!pen.at(&format!("{WORK}/cover.jpg")).exists());
}
#[test]
fn the_settings_say_what_is_written() {
    let (shelf, _) = filed();
    let pen = Pen::new(&shelf);
    pen.set("UPDATE works SET status='playing',notes='remember the ending' WHERE id='v1'");
    // A layout stored by an earlier version does not have the two switches.
    pen.set(
        "UPDATE settings SET value=json_remove(value,'$.personal','$.notes') WHERE key='organization.layout'",
    );
    pen.write();
    assert_eq!(pen.info(WORK).personal.unwrap().status, "playing");
    let seq = || crate::catalog_changes::seq(&shelf.db.read()).unwrap();
    let before = seq();
    let set =
        |v: Value| filing::change(&shelf.db.lock().unwrap(), serde_json::from_value(v).unwrap()).unwrap();
    set(json!({"personal":false,"notes":true}));
    assert!(seq() > before, "the background work hears of it");
    pen.write();
    let personal = pen.info(WORK).personal.unwrap();
    assert_eq!((personal.status.as_str(), personal.notes.as_str()), ("", "remember the ending"));
    set(json!({"notes":false}));
    pen.write();
    assert_eq!(pen.info(WORK).personal, None);
    assert!(!pen.read(&format!("{WORK}/作品資訊.txt")).contains("遊玩中"));
    // The language of the text changes; the file keeps its name, like the folders.
    set(json!({"language":"ja"}));
    pen.write();
    assert!(pen.read(&format!("{WORK}/作品資訊.txt")).contains("発売日：2023-10-27"));
    assert!(!pen.at(&format!("{WORK}/作品情報.txt")).exists());
}
#[test]
fn an_older_catalog_or_a_new_one_carries_on_with_the_same_files() {
    let (shelf, _) = filed();
    Pen::new(&shelf).write();
    // The catalog of a backup knows an older title, and another collection another id.
    let pen = Pen::new(&shelf);
    pen.set("UPDATE works SET title='Older' WHERE id='v1'");
    assert_eq!(pen.write().written, 3);
    let path = pen.at(&format!("{WORK}/{DATA}"));
    let foreign =
        pen.read(&format!("{WORK}/{DATA}")).replace("\"title\": \"Older\"", "\"title\": \"Not mine\"");
    assert!(!sealed(&foreign));
    fs::write(&path, &foreign).unwrap();
    pen.set("UPDATE works SET title='Newer' WHERE id='v1'");
    pen.write();
    assert_eq!(fs::read_to_string(&path).unwrap(), foreign);
}
#[test]
fn files_of_two_works_are_listed_with_both() {
    let (shelf, _) = filed();
    let pen = Pen::new(&shelf);
    shelf.work("v2", "二本目", "2024-01-01", "あざらしそふと");
    pen.set("INSERT INTO resource_bindings(resource_id,work_id,role) SELECT id,'v2','main' FROM resources WHERE work_id='v1'");
    pen.write();
    assert_eq!(pen.info(WORK).files[0].also[0].title, "二本目");
    assert!(pen.read(&format!("{WORK}/作品資訊.txt")).contains("＋ 二本目"));
    // It has no folder of its own yet, and is on the page all the same.
    assert!(pen.read(INDEX).contains("\"t\":\"二本目\""));
    shelf.file("Bonus", "v2", "extra");
    pen.write();
    let second = pen.info("あざらしそふと/[2024-01-01] 二本目");
    assert_eq!(second.elsewhere[0].path, format!("{WORK}/遊戲本體/アイコトバ.rar"));
}
#[test]
fn two_cards_of_one_vndb_work_do_not_share_a_folder() {
    let (shelf, _) = filed();
    let pen = Pen::new(&shelf);
    pen.write();
    shelf.work("v9", "アイコトバ", "2023-10-27", "あざらしそふと");
    pen.set("UPDATE works SET vndb_id='v1',vndb_release='r2' WHERE id='v9'");
    shelf.file("Bonus", "v9", "extra");
    pen.write();
    assert_eq!(pen.info(&format!("{WORK} [v1]")).id, "v9");
    assert_eq!(pen.info(WORK).id, "v1");
}
#[test]
fn a_seal_holds_for_the_whole_text() {
    let text = seal(format!("a galroon:ffffffffffffffffffffffffffffffff b\n{OPEN}\n"));
    assert!(sealed(&text));
    assert!(!sealed(&text.replace("b\n", "c\n")) && !sealed("nothing") && !sealed(&format!("x {OPEN}")));
}
#[test]
fn text_from_outside_cannot_break_the_page() {
    let (shelf, _) = filed();
    let pen = Pen::new(&shelf);
    pen.set("UPDATE works SET title='</script><script>alert(1)</script>' WHERE id='v1'");
    pen.write();
    let page = pen.read(INDEX);
    assert_eq!(page.matches("</script>").count(), 1);
    assert!(page.contains("\\u003c/script>"));
}
#[test]
fn a_large_library_is_written_in_turns_and_checked_quickly() {
    let shelf = Shelf::new(&[]);
    shelf.language(Language::Japanese);
    fs::create_dir_all(&shelf.library).unwrap();
    let c = shelf.db.lock().unwrap();
    c.execute(
        "INSERT INTO roots(id,path,label,role) VALUES('lib',?1,'L','managed')",
        [shelf.library.to_str()],
    )
    .unwrap();
    c.execute(
        "INSERT INTO settings(key,value) VALUES('organization.managed_root',?1)",
        [shelf.library.to_str()],
    )
    .unwrap();
    for n in 0..600 {
        let folder = format!("S{}/[2020-01-01] W{n}", n % 30);
        fs::create_dir_all(shelf.library.join(&folder)).unwrap();
        c.execute_batch(&format!("INSERT INTO works(id,title,original_title,released) VALUES('w{n}','W{n}','W{n}','2020-01-01'); INSERT INTO resources(id,root_id,relative_path,title,kind,work_id) VALUES('r{n}','lib','{folder}/ゲーム本編/a','a','archive','w{n}'); INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job) VALUES('f{n}','lib','/{n}','{folder}/ゲーム本編/a',1,'1','','j'); INSERT INTO resource_files(resource_id,file_id) VALUES('r{n}','f{n}');")).unwrap();
    }
    drop(c);
    let pen = Pen::new(&shelf);
    let mut rounds_written = 0;
    let (mut rounds, mut longest) = (0, Duration::ZERO);
    loop {
        let started = Instant::now();
        let turn = pen.turn();
        longest = longest.max(started.elapsed());
        rounds += 1;
        rounds_written += turn.written;
        if !turn.more {
            break;
        }
        assert!(turn.written > 0, "round {rounds} made no progress");
    }
    // Each work has two files, plus one shared index. Disk speed determines the number of turns.
    assert_eq!(rounds_written, 1201);
    let started = Instant::now();
    assert_eq!(pen.write(), Outcome::default());
    println!("{rounds} rounds, longest {longest:?}, then {:?}", started.elapsed());
    assert!(started.elapsed() < Duration::from_secs(5));
}
