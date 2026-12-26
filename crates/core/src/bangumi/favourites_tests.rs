use super::super::{remote::User, store::Account};
use super::*;
use axum::{
    extract::{Path, Query},
    http::StatusCode,
    routing::{get, post},
    Router,
};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};

/// Bangumi as far as favourites go. Works are given by their titles; the id of one is its place among all titles.
#[derive(Default)]
struct World {
    figures: Vec<(Kind, Figure, Vec<&'static str>)>,
    favourites: Vec<(Kind, i64)>,
    /// What its lists leave out although it is a favourite.
    hidden: Vec<(Kind, i64)>,
    writes: Vec<String>,
    down: bool,
}
type Shared = Arc<Mutex<World>>;
fn figure(id: i64, name: &str, kind: i64) -> Figure {
    let url = format!("https://lain.bgm.tv/r/400/pic/crt/l/8c/3a/{id}_prsn_tP7Ll.jpg?r=1");
    Figure { id, name: name.into(), kind, images: json!({"medium":url}) }
}
fn kind_of(plural: &str) -> Kind {
    Kind::named(plural.trim_end_matches('s')).unwrap()
}
async fn list(
    State(w): State<Shared>,
    Path((user, plural)): Path<(String, String)>,
    Query(q): Query<BTreeMap<String, usize>>,
) -> std::result::Result<Json<Value>, StatusCode> {
    assert_eq!(user, "fixture");
    let w = w.lock().unwrap();
    if w.down {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }
    let kind = kind_of(&plural);
    let mine = |id: &i64| w.favourites.contains(&(kind, *id)) && !w.hidden.contains(&(kind, *id));
    let all: Vec<_> =
        w.figures.iter().filter(|(k, f, _)| *k == kind && mine(&f.id)).map(|(_, f, _)| f).collect();
    // Pages are shorter than asked for, as a service may decide.
    let page: Vec<_> = all.iter().skip(q["offset"]).take(2).collect();
    Ok(Json(json!({"total":all.len(),"data":page})))
}
async fn one(
    State(w): State<Shared>,
    Path((_, plural, id)): Path<(String, String, i64)>,
) -> std::result::Result<Json<Value>, StatusCode> {
    if w.lock().unwrap().favourites.contains(&(kind_of(&plural), id)) {
        Ok(Json(json!({"id":id})))
    } else {
        Err(StatusCode::NOT_FOUND)
    }
}
async fn mark(w: Shared, plural: String, id: i64, on: bool) -> StatusCode {
    let mut w = w.lock().unwrap();
    let kind = kind_of(&plural);
    if !w.figures.iter().any(|(k, f, _)| *k == kind && f.id == id) {
        return StatusCode::NOT_FOUND;
    }
    w.favourites.retain(|f| *f != (kind, id));
    if on {
        w.favourites.push((kind, id));
    }
    w.writes.push(format!("{}{plural}/{id}", if on { "+" } else { "-" }));
    StatusCode::NO_CONTENT
}
async fn search(
    State(w): State<Shared>,
    Path(plural): Path<String>,
    Json(body): Json<Value>,
) -> std::result::Result<Json<Value>, StatusCode> {
    let w = w.lock().unwrap();
    if w.down {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }
    let first = body["keyword"].as_str().unwrap().chars().next().unwrap();
    let found: Vec<_> = w
        .figures
        .iter()
        .filter(|(k, f, _)| *k == kind_of(&plural) && f.name.contains(first))
        .map(|(_, f, _)| f)
        .collect();
    Ok(Json(json!({"data":found})))
}
async fn credits(State(w): State<Shared>, Path((plural, id)): Path<(String, i64)>) -> Json<Value> {
    let w = w.lock().unwrap();
    let found = w.figures.iter().find(|(k, f, _)| *k == kind_of(&plural) && f.id == id).unwrap();
    let works = found.2.iter().map(|t| json!({"id":t.len(),"name":t,"name_cn":"","type":4,"staff":""}));
    Json(works.collect())
}
struct Fixture {
    _dir: tempfile::TempDir,
    a: App,
    world: Shared,
    base: String,
    server: tokio::task::JoinHandle<()>,
    vndb: Vec<Entry>,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.server.abort();
    }
}
impl Fixture {
    async fn new(world: World, vndb: Vec<Entry>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let a = crate::initialize(dir.path().join("state")).unwrap();
        let account = Account {
            user: User { id: 9, username: "fixture".into(), nickname: String::new() },
            credential: "not-a-real-credential".into(),
            mode: "full".into(),
            automatic: false,
            initialized: false,
            last_sync: None,
            preview: String::new(),
            error: String::new(),
        };
        store::save_account(&a.db.lock().unwrap(), &account).unwrap();
        let world = Arc::new(Mutex::new(world));
        let none = || async { Json(json!([])) };
        let router = Router::new()
            .route("/v0/users/{user}/collections/-/{kinds}", get(list))
            .route("/v0/users/{user}/collections/-/{kinds}/{id}", get(one))
            .route("/v0/search/{kinds}", post(search))
            .route("/v0/{kinds}/{id}/subjects", get(credits))
            .route("/v0/{kinds}/{id}/characters", get(none))
            .route(
                "/v0/{kinds}/{id}/collect",
                post(|State(w): State<Shared>, Path((kinds, id))| mark(w, kinds, id, true))
                    .delete(|State(w): State<Shared>, Path((kinds, id))| mark(w, kinds, id, false)),
            )
            .with_state(world.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let fixture = Self { _dir: dir, a, world, base, server, vndb };
        save(&fixture.a.db.lock().unwrap(), &Setup { run: "run".into(), ..Default::default() }).unwrap();
        fixture
    }
    fn heart(&self, id: &str, on: bool) {
        let c = self.a.db.lock().unwrap();
        if on {
            let entry = self.vndb.iter().find(|entry| entry.id() == id).unwrap();
            entity_favourites::add(&c, id, &entry.data).unwrap();
        } else {
            entity_favourites::remove(&c, id).unwrap();
        }
    }
    fn here(&self) -> Vec<String> {
        let c = self.a.db.lock().unwrap();
        let mut q = c.prepare("SELECT entity_id FROM entity_favourites ORDER BY entity_id").unwrap();
        let rows = q.query_map([], |r| r.get(0)).unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    }
    fn there(&self) -> Vec<i64> {
        let mut ids: Vec<_> = self.world.lock().unwrap().favourites.iter().map(|(_, id)| *id).collect();
        ids.sort();
        ids
    }
    /// Works until there is nothing left to do. Reads Bangumi's lists first.
    async fn settle(&self) -> Result<()> {
        self.edit(|setup| setup.next = 0);
        let client = || Ok((Client::at("generated-test-token".into(), self.base.clone())?, "fixture".into()));
        let find = |side: Side, name: String| {
            let same = |e: &&Entry| Side::of(e.id()) == Some(side) && e.named(&name);
            let found: Vec<_> = self.vndb.iter().filter(same).cloned().collect();
            async move { Ok(found) }
        };
        for _ in 0..200 {
            if !step(&self.a, client, &find).await? {
                return Ok(());
            }
        }
        panic!("the sync never comes to rest");
    }
    fn edit(&self, change: impl FnOnce(&mut Setup)) {
        let c = self.a.db.lock().unwrap();
        let mut current = setup(&c).unwrap().unwrap();
        change(&mut current);
        save(&c, &current).unwrap();
    }
    fn headers(&self) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert("authorization", format!("Bearer {}", self.a.token).parse().unwrap());
        h.insert("host", "127.0.0.1".parse().unwrap());
        h
    }
    async fn agree(&self) -> std::result::Result<(), String> {
        let shown = state(&self.a).unwrap()["fingerprint"].as_str().unwrap().to_owned();
        let input = Json(Confirm { fingerprint: shown });
        confirm(State(self.a.clone()), self.headers(), input).await.map(|_| ()).map_err(|e| e.0)
    }
}
fn entry(id: &str, original: &str, works: &[(&str, &str)]) -> Entry {
    let list: Vec<_> =
        works.iter().map(|(id, title)| json!({"id":id,"title":"Latin","alttitle":title})).collect();
    Entry {
        data: json!({"id":id,"name":"Latin","original":original,"image":null}),
        names: vec![original.into()],
        works: super::works(&json!(list)),
    }
}
const SORA: &str = "ヨスガノソラ";
fn vndb() -> Vec<Entry> {
    vec![
        entry("c1", "春日野 穹", &[("v1", SORA)]),
        entry("c2", "天女目 瑛", &[("v1", SORA)]),
        entry("s1", "田口 宏子", &[("v1", SORA)]),
        entry("p1", "Sphere", &[("v1", SORA)]),
        entry("p2", "Sphere", &[("v9", "Orbs")]),
    ]
}
fn world() -> World {
    World {
        figures: vec![
            (Kind::Character, figure(11, "春日野穹", 1), vec![SORA]),
            (Kind::Character, figure(12, "天女目瑛", 1), vec![SORA]),
            (Kind::Character, figure(13, "ドラえもん", 1), vec!["ドラえもん"]),
            (Kind::Person, figure(21, "田口宏子", 1), vec![SORA, "ef"]),
            (Kind::Person, figure(22, "Sphere", 2), vec![SORA]),
            (Kind::Person, figure(23, "Sphere", 3), vec!["LET·ME·DO!!"]),
        ],
        ..Default::default()
    }
}

#[tokio::test]
async fn the_first_sync_waits_for_a_yes_and_only_adds() {
    let mut start = world();
    start.favourites =
        vec![(Kind::Character, 12), (Kind::Character, 13), (Kind::Person, 21), (Kind::Person, 22)];
    let f = Fixture::new(start, vndb()).await;
    f.heart("c1", true);
    f.heart("s1", true);
    assert_eq!(f.agree().await.unwrap_err(), crate::say::FAVOURITES_NOT_READY.text);
    f.settle().await.unwrap();
    assert!(f.world.lock().unwrap().writes.is_empty());
    assert_eq!(f.here(), ["c1", "s1"], "nothing happens before the user agrees");
    let shown = state(&f.a).unwrap();
    let actions: BTreeMap<_, _> = shown["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| (row["entity"]["id"].as_str().unwrap(), row["action"].as_str().unwrap()))
        .collect();
    assert_eq!(actions, BTreeMap::from([("c1", "add_there"), ("c2", "add_here"), ("p1", "add_here")]));
    assert_eq!(shown["alone"]["there"][0]["name"], "ドラえもん");
    // Its picture is shown, so it may be asked for; it goes with the lists.
    let url = shown["alone"]["there"][0]["image"]["url"].as_str().unwrap().to_owned();
    assert_eq!(url, "https://lain.bgm.tv/r/400/pic/crt/l/8c/3a/13_prsn_tP7Ll.jpg");
    let pictured = |url: &str| pictured(&f.a.db.read(), url).unwrap();
    assert!(pictured(&url) && !pictured(&url[..url.len() - 1]) && !pictured("https://lain.bgm.tv/x.jpg"));
    assert_eq!((&shown["comparing"], &shown["alone"]["here"]), (&json!(0), &json!([])));

    f.agree().await.unwrap();
    f.settle().await.unwrap();
    assert_eq!(f.here(), ["c1", "c2", "p1", "s1"]);
    assert_eq!(f.there(), [11, 12, 13, 21, 22]);
    assert_eq!(f.world.lock().unwrap().writes, ["+characters/11"]);
    assert_eq!(state(&f.a).unwrap()["changes"], json!([]));
}
#[tokio::test]
async fn later_changes_go_both_ways() {
    let f = Fixture::new(world(), vndb()).await;
    for id in ["c1", "c2", "s1"] {
        f.heart(id, true);
    }
    f.settle().await.unwrap();
    f.agree().await.unwrap();
    f.settle().await.unwrap();
    assert_eq!(f.there(), [11, 12, 21]);
    // Here one goes and another comes; there one goes too.
    f.heart("c1", false);
    f.heart("p1", true);
    f.world.lock().unwrap().favourites.retain(|(_, id)| *id != 12);
    f.settle().await.unwrap();
    assert_eq!((f.here(), f.there()), (vec!["p1".to_owned(), "s1".into()], vec![21, 22]));
    // What was removed can come back from either side.
    f.heart("c1", true);
    f.world.lock().unwrap().favourites.push((Kind::Character, 12));
    f.settle().await.unwrap();
    assert_eq!((f.here().len(), f.there()), (4, vec![11, 12, 21, 22]));
    // Off and on again asks again, and still only adds.
    assert!(settings(State(f.a.clone()), f.headers(), Json(Settings { enabled: false })).await.is_ok());
    f.heart("c1", false);
    assert!(settings(State(f.a.clone()), f.headers(), Json(Settings { enabled: true })).await.is_ok());
    f.settle().await.unwrap();
    assert_eq!(state(&f.a).unwrap()["changes"][0]["action"], "add_here");
    assert_eq!((f.here().len(), f.there().len()), (3, 4));
}
#[tokio::test]
async fn a_list_that_comes_back_short_takes_nothing_away() {
    let mut start = world();
    let mut entries = vndb();
    for n in 0..12 {
        let name = format!("娘{}", char::from_u32(0x4e00 + n).unwrap());
        start.figures.push((Kind::Character, figure(100 + i64::from(n), &name, 1), vec![SORA]));
        entries.push(entry(&format!("c{}", 100 + n), &name, &[("v1", SORA)]));
    }
    let f = Fixture::new(start, entries).await;
    f.heart("c1", true);
    (0..12).for_each(|n| f.heart(&format!("c{}", 100 + n), true));
    f.settle().await.unwrap();
    f.agree().await.unwrap();
    f.settle().await.unwrap();
    assert_eq!(f.there().len(), 13);
    // One is missing from the list although it is still a favourite.
    f.world.lock().unwrap().hidden = vec![(Kind::Character, 11)];
    f.settle().await.unwrap();
    assert_eq!(f.here().len(), 13);
    // Bangumi has lost them all: that many wait for the user.
    f.world.lock().unwrap().favourites.clear();
    f.settle().await.unwrap();
    assert_eq!(f.here().len(), 13);
    assert_eq!(state(&f.a).unwrap()["held"], 13);
    f.agree().await.unwrap();
    f.settle().await.unwrap();
    assert!(f.here().is_empty());
    // Bangumi out of reach changes nothing either.
    f.heart("c1", true);
    f.settle().await.unwrap();
    f.world.lock().unwrap().down = true;
    assert!(f.settle().await.is_err());
    assert_eq!((f.here().len(), f.there()), (1, vec![11]));
}
#[tokio::test]
async fn one_can_be_left_out_or_paired_by_hand() {
    let mut start = world();
    start.figures.push((Kind::Character, figure(14, "そら", 1), vec!["別の作品"]));
    let mut entries = vndb();
    entries.push(entry("c9", "そら", &[("v7", "空の作品")]));
    let f = Fixture::new(start, entries).await;
    f.heart("c1", true);
    f.heart("c9", true);
    f.settle().await.unwrap();
    assert_eq!(state(&f.a).unwrap()["alone"]["here"][0]["id"], "c9", "the same name alone is not enough");
    let out = Skip { entity_id: "c1".into(), skipped: true };
    assert!(skip(State(f.a.clone()), f.headers(), Json(out)).await.is_ok());
    {
        let c = f.a.db.lock().unwrap();
        let data = json!({"id":"c9","name":"Latin","original":"そら","image":null});
        let taken = pair_by_hand(&c, "c9", Kind::Character, &data, &figure(11, "春日野穹", 1)).unwrap_err();
        assert_eq!(taken.0, "This Bangumi entry already belongs to 春日野 穹");
        pair_by_hand(&c, "c9", Kind::Character, &data, &figure(14, "そら", 1)).unwrap();
    }
    f.agree().await.unwrap();
    f.settle().await.unwrap();
    assert_eq!(f.there(), [14]);
    let back = Skip { entity_id: "c1".into(), skipped: false };
    assert!(skip(State(f.a.clone()), f.headers(), Json(back)).await.is_ok());
    f.settle().await.unwrap();
    assert_eq!(f.there(), [11, 14]);
    // Pages of another kind, or of another site, are refused before anything is asked for.
    for (vndb, bangumi) in [
        ("https://vndb.org/c9", "https://bgm.tv/person/14"),
        ("https://vndb.org/v9", "https://bgm.tv/character/14"),
        ("c9", "https://example.org/character/14"),
        ("c9", "14"),
    ] {
        let input = Link { vndb: vndb.into(), bangumi: bangumi.into() };
        let refused = link(State(f.a.clone()), f.headers(), Json(input)).await.err().unwrap();
        assert_eq!(refused.0, crate::say::FAVOURITE_PAIR_INVALID.text, "{vndb} {bangumi}");
    }
}
#[test]
fn a_pair_needs_the_same_name_and_a_common_work_and_no_rival() {
    let titled = |titles: &[&str]| -> Vec<Credit> {
        let credit = |t: &&str| Credit { subject_id: 5, names: [(*t).to_string(), String::new()] };
        titles.iter().map(credit).collect()
    };
    let none = HashSet::new();
    let any = |_: &Entry, _: &Figure| true;
    let here = [entry("c1", "桜", &[("v1", "春の歌")])];
    let there = [(figure(1, "桜", 1), titled(&["春の歌"]))];
    assert!(pair(&here, &there, &none, any).is_some());
    assert!(pair(&here, &[(figure(1, "桜", 1), titled(&["夏の歌"]))], &none, any).is_none());
    // Two titles that differ are one work when the collection says so.
    let linked = HashSet::from([("v1".to_owned(), 5)]);
    assert!(pair(&here, &[(figure(1, "桜", 1), titled(&["夏の歌"]))], &linked, any).is_some());
    let first = |entry: &Entry, _: &Figure| entry.id() == "c1";
    let twins = [here[0].clone(), entry("c2", "桜", &[("v1", "春の歌")])];
    assert!(pair(&twins, &there, &none, first).is_none(), "two of that name in one work");
    let elsewhere = [here[0].clone(), entry("c2", "桜", &[("v2", "秋の歌")])];
    assert_eq!(pair(&elsewhere, &there, &none, first).unwrap().0.id(), "c1");
    let copies = [there[0].0.clone(), figure(2, "桜", 1)].map(|f| (f, titled(&["春の歌"])));
    assert!(pair(&here, &copies, &none, any).is_none());
}
#[tokio::test]
async fn an_answer_that_comes_after_the_switch_was_turned_off_is_dropped() {
    let f = Fixture::new(world(), vndb()).await;
    record(&f.a, "an earlier run", |_, _| panic!("must not be written")).unwrap();
    super::super::favourites::forget(&f.a.db.lock().unwrap()).unwrap();
    record(&f.a, "run", |_, _| panic!("must not be written")).unwrap();
    assert_eq!(state(&f.a).unwrap(), json!({"connected":true,"enabled":false}));
}
#[test]
fn a_person_is_shown_under_the_principal_name_whichever_was_searched_for() {
    let found = json!({"id":"s2","name":"Nasu Kinoko","original":"奈須 きのこ","aliases":[
        {"name":"奈須 きのこ","latin":"Nasu Kinoko","ismain":false},
        {"name":"奈須 國広","latin":"Nasu Kunihiro","ismain":true},
        {"name":"DEKO","latin":null,"ismain":false}]});
    let (card, names) = identity(found);
    assert_eq!((&card["name"], &card["original"]), (&json!("Nasu Kunihiro"), &json!("奈須 國広")));
    assert_eq!(names, ["奈須 國広", "奈須 きのこ", "DEKO"]);
    let company =
        json!({"id":"p42","name":"NITRO PLUS","original":"ニトロプラス","aliases":["Nitro+","Nitroplus"]});
    assert_eq!(identity(company).1, ["ニトロプラス", "NITRO PLUS", "Nitro+"]);
}
/// VNDB lists somebody by a legal name, Bangumi by a pen name.
#[tokio::test]
async fn a_person_is_found_under_a_further_name_unless_someone_else_answers_to_it() {
    let writer = |id: &str, names: &[&str], works: &[(&str, &str)]| {
        let mut writer = entry(id, names[0], works);
        writer.names = names.iter().map(|name| name.to_string()).collect();
        writer
    };
    let people = || {
        let moon = ("v7", "月姫");
        vec![
            writer("s2", &["奈須 國広", "奈須 きのこ"], &[moon]),
            writer("s3", &["前田 純", "麻枝 准"], &[("v8", "AIR")]),
            // Two on Bangumi bear a name of this one.
            writer("s4", &["田中 涼子", "一色 ヒカル", "三原 泉"], &[moon]),
            // These two share a pen name and a work.
            writer("s5", &["甲", "合作"], &[moon]),
            writer("s6", &["乙", "合作"], &[moon]),
        ]
    };
    let there = || World {
        figures: vec![
            (Kind::Person, figure(31, "奈須きのこ", 1), vec!["月姫"]),
            (Kind::Person, figure(32, "麻枝准", 1), vec!["Kanon"]),
            (Kind::Person, figure(33, "一色ヒカル", 1), vec!["月姫"]),
            (Kind::Person, figure(34, "三原泉", 1), vec!["月姫"]),
            (Kind::Person, figure(35, "合作", 1), vec!["月姫"]),
        ],
        ..Default::default()
    };
    let links = |f: &Fixture| {
        let c = f.a.db.lock().unwrap();
        let mut q = c.prepare("SELECT entity_id||'='||remote_id FROM bangumi_entity_links").unwrap();
        let rows = q.query_map([], |r| r.get::<_, String>(0)).unwrap();
        rows.collect::<rusqlite::Result<Vec<_>>>().unwrap()
    };
    let f = Fixture::new(there(), people()).await;
    for id in ["s2", "s3", "s4", "s5", "s6"] {
        f.heart(id, true);
    }
    f.settle().await.unwrap();
    assert_eq!(links(&f), ["s2=31"]);
    let mut marked = there();
    marked.favourites = (31..36).map(|id| (Kind::Person, id)).collect();
    let f = Fixture::new(marked, people()).await;
    f.settle().await.unwrap();
    assert_eq!(links(&f), ["s2=31"]);
}
