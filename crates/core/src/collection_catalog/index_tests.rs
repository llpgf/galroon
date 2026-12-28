use super::{changes, index::Index, reference, shared::SharedIndex, *};
use crate::db::Db;
use std::sync::atomic::Ordering::SeqCst;

struct Random(u64);
impl Random {
    fn below(&mut self, n: usize) -> usize {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 33) as usize % n
    }
    fn pick<'a>(&mut self, from: &[&'a str]) -> &'a str {
        from[self.below(from.len())]
    }
}
const TITLES: &[&str] = &[
    "夏空の約束",
    "Steins;Gate",
    "steins gate",
    "Café Stella",
    "マガルミナ",
    "まがるみな",
    "Episode 10",
    "Episode 2",
    "episode 2",
    "ΟΔΟΣ",
    "",
    "Ｓｔｅｉｎｓ",
    "Umineko no Naku Koro ni",
    "Zeta",
    "Ａ",
    "2004 A.D.",
    "ﾅﾂｿﾞﾗ",
    "月影 レゾナンス",
];
const STUDIOS: &[&str] = &["Key", "KEY", " key ", "Ｋｅｙ", "Nitro+", "", "Alice Soft", "  "];
const TAGS: &[&str] = &[
    "[]",
    "[\"Drama\",\"Ｄｒａｍａ\",\"drama\"]",
    "[\"Comedy\",{\"name\":\"Drama\"},{\"name\":3},7,null,[\"x\"],\" \"]",
    "not json",
    "{\"name\":\"Drama\"}",
    "[\"School Life\",\"Nakige\",\"SCHOOL LIFE\"]",
    "[\"Sch\\u00f6n\",\" Comedy \"]",
];
const RELEASED: &[&str] =
    &["", "2004", "2004-04", "2004-04-28", " 2004/5/1 ", "TBA", "1999.12.31", "2004-13-01"];
const ALIASES: &[&str] = &["[]", "[\"STEINS\",\"alias one\"]", "[1]", "broken", "[\"シュタゲ\"]"];
const STATUSES: &[&str] = &["none", "backlog", "playing", "completed", "on_hold", "dropped"];
const LANGUAGES: &[&str] = &["[]", "[\" JA \",\"en\",\"ja\"]", "[\"zh-Hans\"]", "oops", "[\"\",\"EN\"]"];
const ROLES: &[&str] = &["main", "patch", "extra", "soundtrack", "drama", "save", "unknown"];
const AVAILABILITY: &[&str] = &["present", "present", "present", "missing", "unverified", "legacy"];

fn catalog(works: usize) -> (tempfile::TempDir, Db) {
    let t = tempfile::tempdir().unwrap();
    let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
    {
        let c = db.lock().unwrap();
        c.execute_batch("INSERT INTO roots(id,path,label) VALUES('on','p-on','On'),('off','p-off','Off'),('new','p-new','New');
            INSERT INTO custom_tags(id,name,name_key) VALUES('t1','Drama','drama'),('t2','Mine','mine'),('t3','Gone','gone');
            UPDATE custom_tags SET deleted=1 WHERE id='t3';").unwrap();
        let mut random = Random(7);
        for i in 0..works {
            add_work(&c, &mut random, &format!("w{i:03}"));
        }
        for i in 0..works / 10 {
            // Chains of merges, whose custom tags surface on the last work.
            c.execute(
                "UPDATE works SET merged_into=?2 WHERE id=?1",
                [format!("w{i:03}"), format!("w{:03}", i * 2 + 1)],
            )
            .unwrap();
        }
    }
    (t, db)
}
fn add_work(c: &Connection, random: &mut Random, id: &str) {
    c.execute(
        "INSERT INTO works(id,title,original_title,developer,released,tags,status,favorite,aliases,personal_rating) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        rusqlite::params![
            id,
            random.pick(TITLES),
            random.pick(TITLES),
            random.pick(STUDIOS),
            random.pick(RELEASED),
            random.pick(TAGS),
            random.pick(STATUSES),
            random.below(3) == 0,
            random.pick(ALIASES),
            [None, Some(10), Some(74), Some(75), Some(100)][random.below(5)],
        ],
    )
    .unwrap();
    // Around the turn of the year, which comes at another moment elsewhere.
    let added = [None, Some(1_798_740_000), Some(1_798_700_000), Some(1_798_770_000)][random.below(4)];
    c.execute("UPDATE works SET added_at=?2 WHERE id=?1", rusqlite::params![id, added]).unwrap();
    for tag in ["t1", "t2", "t3"] {
        if random.below(4) == 0 {
            c.execute("INSERT INTO custom_tag_works VALUES(?1,?2)", [tag, id]).unwrap();
        }
    }
    for i in 0..random.below(3) {
        let edition = format!("{id}-e{i}");
        c.execute(
            "INSERT INTO releases(id,label,languages) VALUES(?1,'E',?2)",
            [&edition, random.pick(LANGUAGES)],
        )
        .unwrap();
        c.execute("INSERT INTO work_releases VALUES(?1,?2)", [id, &edition]).unwrap();
    }
    for i in 0..random.below(4) {
        add_resource(c, random, id, &format!("{id}-r{i}"));
    }
}
fn add_resource(c: &Connection, random: &mut Random, work: &str, id: &str) {
    let root = random.pick(&["on", "on", "off", "new"]);
    c.execute(
        "INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES(?1,?2,?1,?1,'folder')",
        [id, root],
    )
    .unwrap();
    c.execute(
        "INSERT INTO resource_bindings(resource_id,work_id,role) VALUES(?1,?2,?3)",
        [id, work, random.pick(ROLES)],
    )
    .unwrap();
    for i in 0..random.below(3) {
        let file = format!("{id}-f{i}");
        c.execute("INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job,availability) VALUES(?1,?2,?1,?1,1,'1','bin','j',?3)",[&file,root,random.pick(AVAILABILITY)]).unwrap();
        c.execute("INSERT INTO resource_files VALUES(?1,?2)", [id, &file]).unwrap();
    }
}
/// 'new' is missing on purpose: a source that appeared after the check has an unknown state.
fn roots() -> Roots {
    Roots::from([("on".into(), true), ("off".into(), false)])
}
fn random_query(random: &mut Random) -> Query {
    let mut q = Query {
        query: random
            .pick(&[
                "",
                "",
                "",
                "steins",
                "stiens gate",
                "マガルミナ",
                "ガル",
                "drama",
                "episode 2",
                "key",
                "comdy",
                "夏",
                "schön",
                "alias on",
                "zzzz",
                "no naku",
                "2004",
                "a",
                "-",
                "school lief",
            ])
            .into(),
        status: random.pick(&["all", "all", "all", "favorite", "none", "playing", "dropped"]).into(),
        sort: random
            .pick(&["added", "title", "newest", "oldest", "status_changed", "released", "rating"])
            .into(),
        title_mode: random.pick(&["display", "original"]).into(),
        locale: random.pick(&["en", "ja", "zh-Hant", "de"]).into(),
        utc_offset: [0, 480, -300][random.below(3)],
        ..Default::default()
    };
    let tags =
        ["value:drama", "value:comedy", "custom:t1", "custom:t2", "custom:t3", "unknown", "value:absent", ""];
    let f = &mut q.filters;
    if random.below(3) == 0 {
        f.studio = random.pick(&["value:key", "value:nitro+", "unknown", "value:Key", "key"]).into();
    }
    if random.below(4) == 0 {
        f.year = random.pick(&["value:2004", "value:1999", "unknown", "value:1800"]).into();
    }
    if random.below(4) == 0 {
        f.language = random.pick(&["value:ja", "value:en", "value:zh-hans", "unknown", "value:xx"]).into();
    }
    if random.below(4) == 0 {
        f.tag = random.pick(&tags).into();
    }
    if random.below(4) == 0 {
        f.availability = random
            .pick(&[
                "has_resources",
                "available",
                "missing",
                "unverified",
                "offline",
                "unknown",
                "no_resources",
            ])
            .into();
    }
    if random.below(3) == 0 {
        f.tags = (0..=random.below(3)).map(|_| random.pick(&tags).into()).collect();
        f.excluded_tags = (0..random.below(3)).map(|_| random.pick(&tags).into()).collect();
        f.all_tags = random.below(2) == 0;
    }
    if random.below(4) == 0 {
        f.kinds = (0..=random.below(2)).map(|_| random.pick(ROLES).into()).collect();
    }
    if random.below(4) == 0 {
        f.without_kinds = (0..=random.below(2)).map(|_| random.pick(ROLES).into()).collect();
    }
    if random.below(5) == 0 {
        f.added = random.pick(&["2026-12", "2027-01", "unknown", "1999-01"]).into();
    }
    f.favorites = random.below(8) == 0;
    f.hide_bonus_only = random.below(4) == 0;
    q
}
fn indexed(index: &Index, q: &Query) -> (Vec<String>, Value) {
    let ids = index.select(q).map_err(|e| e.0).unwrap();
    let f = index.facets();
    let facts = json!({"total":index.len(),"filtered":ids.len(),"options":index.options(&q.locale).map_err(|e|e.0).unwrap(),"tag_counts":f.tags,"studio_counts":f.studios,"year_counts":f.years,"language_counts":f.languages,"availability_counts":f.availability,"kind_counts":f.kinds,"added_counts":index.months(q.utc_offset),"headings":index.headings(q,&ids),"rating_counts":f.ratings,"favorite_count":f.favorites,"status_counts":f.statuses});
    (ids.iter().map(|id| id.to_string()).collect(), facts)
}
fn assert_parity(c: &Connection, index: &Index, roots: &Roots, q: &Query, context: &str) {
    let expected = reference::answer(c, roots, q).map_err(|e| e.0).unwrap();
    let actual = indexed(index, q);
    let query = serde_json::to_string(q).unwrap();
    assert_eq!(actual.0, expected.0, "{context}: {query}");
    // Compared as text, because the order of fields and options is part of the response.
    assert_eq!(actual.1.to_string(), expected.1.to_string(), "{context}: {query}");
}
fn get(shared: &SharedIndex, c: &Connection, roots: &Roots) -> Arc<Index> {
    shared.get(c, roots, &|| false).map_err(|e| e.0).unwrap()
}

#[test]
fn indexed_answers_equal_the_direct_computation() {
    let (_t, db) = catalog(300);
    let (c, roots) = (db.read(), roots());
    let index = Index::build(&c, &roots, &|| false).map_err(|e| e.0).unwrap();
    let mut random = Random(11);
    let mut found = 0;
    for i in 0..400 {
        let q = random_query(&mut random);
        found += usize::from(!index.select(&q).map_err(|e| e.0).unwrap().is_empty());
        assert_parity(&c, &index, &roots, &q, &format!("query {i}"));
    }
    // The queries have to find something for the comparison to mean anything.
    assert!(found > 150, "{found}");
}
#[test]
fn cached_pages_equal_pages_computed_from_scratch() {
    let (_t, db) = catalog(150);
    let roots = roots();
    let mut random = Random(5);
    let reuse = Reuse { instance: &crate::db::id(), index: Some(db.collection()) };
    for _ in 0..40 {
        let q = random_query(&mut random);
        let c = db.read();
        let mut before: Option<String> = None;
        loop {
            let page = |reuse| {
                page_from(&c, &roots, &q, before.as_deref(), Some(50), reuse, &|| false)
                    .map_err(|e| e.0)
                    .unwrap()
            };
            let (fresh, reused) = (page(None), page(Some(reuse)));
            assert_eq!(reused.to_string(), fresh.to_string());
            before = fresh["next"].as_str().map(str::to_owned);
            if before.is_none() {
                break;
            }
        }
    }
    assert_eq!(db.collection().made.full.load(SeqCst), 1);
}
/// Each edit the catalog can make to something the index shows, and whether it may be narrowed to works.
const EDITS: &[(&str, bool)] = &[
    ("UPDATE works SET title='Aardvark' WHERE id='w100'", true),
    ("UPDATE works SET original_title='Zz' WHERE id='w100'", true),
    ("UPDATE works SET developer='New Studio' WHERE id='w101'", true),
    ("UPDATE works SET released='1980-01-01' WHERE id='w101'", true),
    ("UPDATE works SET tags='[\"Fresh Tag\"]' WHERE id='w102'", true),
    ("UPDATE works SET status='playing' WHERE id='w103'", true),
    ("UPDATE works SET status='none' WHERE id='w103'", true),
    ("UPDATE works SET status_since=5 WHERE id='w104'", true),
    ("UPDATE works SET added_at=5 WHERE id='w104'", true),
    ("UPDATE works SET favorite=1-favorite WHERE id='w105'", true),
    ("UPDATE works SET aliases='[\"Fresh alias\"]' WHERE id='w106'", true),
    ("UPDATE works SET personal_rating=55 WHERE id='w107'", true),
    ("UPDATE works SET merged_into='w109' WHERE id='w108'", true),
    ("UPDATE works SET merged_into='w110' WHERE id='w109'", true),
    ("UPDATE works SET merged_into=NULL WHERE id='w108'", true),
    ("INSERT INTO works(id,title,original_title,tags) VALUES('x','マ','','[\"Drama\"]')", true),
    ("INSERT INTO custom_tag_works VALUES('t2','x')", true),
    ("UPDATE custom_tag_works SET tag_id='t1' WHERE work_id='x'", true),
    ("DELETE FROM custom_tag_works WHERE work_id='x'", true),
    ("DELETE FROM works WHERE id='x'", true),
    ("UPDATE custom_tags SET deleted=1 WHERE id='t1'", true),
    ("UPDATE custom_tags SET deleted=0 WHERE id='t3'", true),
    ("INSERT INTO releases(id,label,languages) VALUES('e','E','[\"ko\"]')", true),
    ("INSERT INTO work_releases VALUES('w111','e'),('w112','e')", true),
    ("UPDATE releases SET languages='[\"fr\"]' WHERE id='e'", true),
    ("UPDATE work_releases SET work_id='w113' WHERE release_id='e' AND work_id='w112'", true),
    ("DELETE FROM work_releases WHERE release_id='e'", true),
    ("DELETE FROM releases WHERE id='e'", true),
    ("INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES('r','on','r','R','folder')", true),
    ("INSERT INTO resource_bindings(resource_id,work_id,role) VALUES('r','w114','extra')", true),
    ("INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job) VALUES('f','on','f','f',1,'1','bin','j')", true),
    ("INSERT INTO resource_files VALUES('r','f')", true),
    ("UPDATE resource_bindings SET role='main' WHERE resource_id='r'", true),
    ("UPDATE resource_bindings SET work_id='w115' WHERE resource_id='r'", true),
    ("UPDATE resources SET root_id='off' WHERE id='r'", true),
    ("UPDATE files SET availability='missing' WHERE id='f'", false),
    ("DELETE FROM resource_files WHERE resource_id='r'", true),
    ("DELETE FROM resource_bindings WHERE resource_id='r'", true),
    ("DELETE FROM resources WHERE id='r'", true),
    ("DELETE FROM files WHERE id='f'", true),
    ("INSERT INTO bangumi_links(work_id,subject_id,hidden) VALUES('w116',9001,1)", true),
    ("UPDATE bangumi_links SET hidden=0 WHERE subject_id=9001", true),
    ("UPDATE bangumi_links SET hidden=1,work_id='w117' WHERE subject_id=9001", true),
    ("DELETE FROM bangumi_links WHERE subject_id=9001", true),
    ("INSERT INTO vndb_sync_links(work_id,subject_id,hidden) VALUES('w118',9002,1)", true),
    ("UPDATE vndb_sync_links SET hidden=0 WHERE subject_id=9002", true),
    ("DELETE FROM vndb_sync_links WHERE subject_id=9002", true),
    ("INSERT INTO roots(id,path,label) VALUES('extra','p-extra','Extra')", true),
    ("UPDATE roots SET label='Renamed' WHERE id='extra'", true),
    ("DELETE FROM roots WHERE id='extra'", true),
];
#[test]
fn every_edit_reaches_the_index_and_small_ones_avoid_a_rebuild() {
    let (_t, db) = catalog(150);
    let (shared, roots) = (db.collection(), roots());
    let q = |sort: &str| Query { sort: sort.into(), locale: "ja".into(), ..Default::default() };
    get(shared, &db.read(), &roots).select(&q("title")).map_err(|e| e.0).unwrap();
    let mut random = Random(3);
    for (sql, narrow) in EDITS {
        assert!(db.lock().unwrap().execute(sql, []).unwrap() > 0, "{sql}");
        let full = shared.made.full.load(SeqCst);
        let c = db.read();
        let index = get(shared, &c, &roots);
        assert_eq!(shared.made.full.load(SeqCst) - full, usize::from(!narrow), "{sql}");
        for sort in ["title", "added", "rating", "status_changed"] {
            assert_parity(&c, &index, &roots, &q(sort), sql);
        }
        for _ in 0..3 {
            assert_parity(&c, &index, &roots, &random_query(&mut random), sql);
        }
    }
}
#[test]
fn every_table_behind_the_collection_revision_reports_its_changes() {
    // A revision that moves without a report costs a full rebuild, so a new trigger in smart_updates or a
    // new dependency should be added to changes::triggers as well.
    let (_t, db) = catalog(5);
    let c = db.lock().unwrap();
    let tables = c
        .prepare("SELECT DISTINCT tbl_name FROM sqlite_schema WHERE type='trigger' AND sql LIKE '%collection_revision=collection_revision+1%'")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .collect::<rusqlite::Result<BTreeSet<_>>>()
        .unwrap();
    let watched = c
        .prepare("SELECT DISTINCT tbl_name FROM sqlite_temp_schema WHERE type='trigger'")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .collect::<rusqlite::Result<BTreeSet<_>>>()
        .unwrap();
    assert!(tables.len() >= 12, "{tables:?}");
    assert!(tables.is_subset(&watched), "{tables:?} {watched:?}");
}
#[test]
fn an_unreported_change_and_sources_going_offline_rebuild_the_index() {
    let (_t, db) = catalog(60);
    let (shared, mut roots) = (db.collection(), roots());
    get(shared, &db.read(), &roots);
    // Another connection has no reporting triggers, only the ones stored in the catalog.
    let path = db.read().path().unwrap().to_owned();
    Connection::open(path)
        .unwrap()
        .execute("UPDATE works SET title='Elsewhere' WHERE id='w030'", [])
        .unwrap();
    let check = |roots: &Roots, full: usize| {
        let c = db.read();
        let index = get(shared, &c, roots);
        assert_parity(&c, &index, roots, &Query::default(), "after rebuild");
        assert_eq!(shared.made.full.load(SeqCst), full);
    };
    check(&roots, 2);
    roots.insert("on".into(), false);
    check(&roots, 3);
    roots.insert("on".into(), true);
    // Still remembered from before, because nothing else changed.
    check(&roots, 3);
    // Recording the same transition in the catalog does not cost another build.
    crate::smart_updates::observe_roots(&db.lock().unwrap(), &roots).unwrap();
    let latest = Roots::from([("on".into(), false), ("off".into(), false)]);
    check(&latest, 3);
    crate::smart_updates::observe_roots(&db.lock().unwrap(), &latest).unwrap();
    check(&latest, 3);
}
#[test]
fn scans_that_change_nothing_keep_the_index_and_rolled_back_edits_do_not_stick() {
    let (_t, db) = catalog(60);
    let (shared, roots) = (db.collection(), roots());
    let first = get(shared, &db.read(), &roots);
    db.lock()
        .unwrap()
        .execute_batch("UPDATE files SET seen_job='again'; UPDATE works SET revision=revision+1;")
        .unwrap();
    assert_eq!(get(shared, &db.read(), &roots).content, first.content);
    {
        let mut c = db.lock().unwrap();
        let tx = c.transaction().unwrap();
        tx.execute("UPDATE works SET title='Never saved' WHERE id='w040'", []).unwrap();
        // Another request builds from the committed state while the edit is still open.
        let (other, roots) = (db.clone(), roots.clone());
        let seen = std::thread::spawn(move || get(other.collection(), &other.read(), &roots).content);
        assert_eq!(seen.join().unwrap(), first.content);
        tx.rollback().unwrap();
        c.execute("UPDATE works SET favorite=1-favorite WHERE id='w041'", []).unwrap();
    }
    let c = db.read();
    assert_parity(&c, &get(shared, &c, &roots), &roots, &Query::default(), "after rollback");
    assert_eq!((shared.made.full.load(SeqCst), shared.made.refreshed.load(SeqCst)), (1, 1));
}
#[test]
fn a_snapshot_from_before_an_edit_gets_the_index_of_that_moment() {
    let (_t, db) = catalog(60);
    let (shared, roots) = (db.collection(), roots());
    let mut snapshots = Vec::new();
    for i in 0..4 {
        db.lock()
            .unwrap()
            .execute("UPDATE works SET title=?1 WHERE id='w050'", [format!("Edit {i}")])
            .unwrap();
        let c = db.read();
        // Pin the snapshot before the next edit; SQLite only takes it at the first read.
        c.query_row("SELECT count(*) FROM works", [], |r| r.get::<_, i64>(0)).unwrap();
        snapshots.push(c);
    }
    for at in [3, 0, 2, 3, 1] {
        let index = get(shared, &snapshots[at], &roots);
        assert_parity(&snapshots[at], &index, &roots, &Query::default(), &format!("snapshot {at}"));
    }
}
#[test]
fn concurrent_requests_for_a_missing_index_share_one_build_and_a_cancelled_one_leaves_nothing() {
    let (_t, db) = catalog(300);
    let (shared, roots) = (db.collection(), roots());
    let mut checks = std::cell::Cell::new(0);
    let cancelled = || {
        checks.set(checks.get() + 1);
        checks.get() > 100
    };
    assert!(shared.get(&db.read(), &roots, &cancelled).is_err());
    assert!(*checks.get_mut() > 100);
    shared.made.full.store(0, SeqCst);
    let start = std::sync::Barrier::new(8);
    let contents = std::thread::scope(|scope| {
        let request = || {
            start.wait();
            get(shared, &db.read(), &roots).content
        };
        let running = (0..8).map(|_| scope.spawn(request)).collect::<Vec<_>>();
        running.into_iter().map(|r| r.join().unwrap()).collect::<BTreeSet<_>>()
    });
    assert_eq!((contents.len(), shared.made.full.load(SeqCst)), (1, 1));
}
#[test]
fn many_edits_and_forgotten_ones_fall_back_to_reading_everything() {
    let (_t, db) = catalog(20);
    let log = Arc::new(changes::ChangeLog::default());
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch("CREATE TABLE smart_catalog_state(revision INTEGER)").unwrap();
    assert!(log.watch(&c).is_err(), "watching needs the catalog tables");
    assert_eq!(log.since(0), changes::Changes::Unreported);
    log.forget_before(5);
    assert_eq!(log.since(4), changes::Changes::Everything);
    assert_eq!(log.since(5), changes::Changes::Unreported);
    let (shared, roots) = (db.collection(), roots());
    get(shared, &db.read(), &roots);
    db.lock().unwrap().execute_batch("WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<1999) INSERT INTO works(id,title,original_title) SELECT 'bulk'||i,'Bulk '||i,'' FROM n").unwrap();
    let c = db.read();
    assert_parity(&c, &get(shared, &c, &roots), &roots, &Query::default(), "after an import");
    assert_eq!((shared.made.full.load(SeqCst), shared.made.refreshed.load(SeqCst)), (2, 0));
}
#[test]
fn a_new_rating_reorders_the_first_page_at_once() {
    // The rating is not part of the view token, so the cached view has to notice it another way.
    let (_t, db) = catalog(0);
    db.lock().unwrap().execute_batch("INSERT INTO works(id,title,original_title,personal_rating) VALUES('a','A','',90),('b','B','',80)").unwrap();
    let instance = crate::db::id();
    let q = Query { sort: "rating".into(), ..Default::default() };
    let first = || {
        let reuse = Reuse { instance: &instance, index: Some(db.collection()) };
        let page = page_from(&db.read(), &roots(), &q, None, None, Some(reuse), &|| false);
        page.map_err(|e| e.0).unwrap()["items"][0]["id"].as_str().unwrap().to_owned()
    };
    assert_eq!(first(), "a");
    db.lock().unwrap().execute("UPDATE works SET personal_rating=100 WHERE id='b'", []).unwrap();
    assert_eq!(first(), "b");
}
