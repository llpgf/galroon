use super::*;
use crate::finder::Person;

fn collection() -> (tempfile::TempDir, crate::db::Db) {
    let temp = tempfile::tempdir().unwrap();
    let db = crate::db::open(&temp.path().join("library.sqlite")).unwrap();
    db.lock().unwrap().execute_batch("INSERT INTO works(id,title,original_title,developer,released,tags,status,favorite,personal_rating) VALUES
        ('a','A','','Key','2004-04-28','[\"Drama\",\"School\"]','completed',1,90),
        ('b','B','','Key','2004-12-24','[\"Drama\"]','backlog',0,70),
        ('c','C','','Leaf','2010-04','[\"School\"]','completed',0,NULL),
        ('d','D','','Leaf','2010','[]','none',0,NULL),
        ('e','E','','','','[]','none',0,NULL);
    INSERT INTO roots(id,path,label) VALUES('r','generated','R');
    INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES('ra','r','a','A','archive'),('rb','r','b','B','archive');
    INSERT INTO resource_bindings(resource_id,work_id,role) VALUES('ra','a','main'),('rb','b','main'),('rb','a','extra');
    INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job,availability) VALUES
        ('f1','r','a','a',100,'1','zip','s','present'),('f2','r','b','b',30,'1','zip','s','present'),('f3','r','x','x',999,'1','zip','s','missing');
    INSERT INTO resource_files VALUES('ra','f1'),('rb','f2'),('ra','f3');
    UPDATE works SET vndb_id='v'||(rowid) WHERE id IN ('a','b','c');
    INSERT INTO settings(key,value) VALUES('vndb.score.v1','{\"checked\":1,\"rating\":80,\"votes\":900,\"minutes\":600}'),('vndb.score.v2','{\"checked\":1,\"rating\":85.5,\"votes\":10,\"minutes\":60}'),
        ('bangumi.title.d','{\"checked\":1,\"subject\":7,\"score\":7.4,\"rank\":99}'),('bangumi.title.e','{\"checked\":1,\"subject\":8,\"score\":6.6,\"rank\":5000}');
    INSERT INTO bangumi_links(work_id,subject_id) VALUES('a',5),('b',6);
    INSERT INTO bangumi_remote VALUES(5,2,'{\"id\":5,\"score\":7.5,\"rank\":120}'),(6,1,'{\"id\":6,\"score\":0,\"rank\":0}');").unwrap();
    (temp, db)
}
fn stats(db: &crate::db::Db, change: impl FnOnce(&mut Query)) -> Value {
    let mut query = Query::default();
    change(&mut query);
    let person = |id: &str, works: &[&str]| Person {
        id: id.into(),
        name: id.into(),
        original: None,
        works: works.iter().map(|id| (*id).into()).collect(),
    };
    let people = vec![person("s1", &["a", "c", "gone"]), person("s2", &["b"])];
    let credits = Credits { pages: Default::default(), crafts: vec![("voice", people)], pending: false };
    let roots = Roots::from([("r".into(), true)]);
    read(&db.lock().unwrap(), &roots, &query, &credits, None, &|| false).unwrap_or_else(|e| panic!("{}", e.0))
}
fn row<'a>(ranking: &'a Value, label: &str) -> &'a Value {
    let rows = ranking["rows"].as_array().unwrap();
    rows.iter().find(|r| r["label"] == label || r["id"] == label).unwrap_or(&Value::Null)
}

#[test]
fn the_whole_collection_adds_up() {
    let (_t, db) = collection();
    let s = stats(&db, |_| {});
    assert_eq!(s["total"], 5);
    // The file two works share takes its space once; a missing file takes none.
    let found = |key: &str| &s["found"][key];
    assert_eq!((found("count"), found("bytes"), found("completed")), (&json!(5), &json!(130), &json!(2)));
    assert_eq!((found("rated"), found("average")), (&json!(2), &json!(8.0)));
    assert_eq!((found("minutes"), found("played")), (&json!(660), &json!(600)));
    assert_eq!(s["statuses"], json!({"backlog":[1,30],"completed":[2,130],"none":[2,0]}));
    assert_eq!(s["favorites"], json!([1, 130]));
    assert_eq!(s["ratings"], json!({"7":[1,30],"9":[1,130]}));
    assert_eq!(s["availability"]["no_resources"], json!([3, 0]));
    let years = s["years"]["rows"].as_array().unwrap();
    assert_eq!(years.iter().map(|y| y["label"].as_str().unwrap()).collect::<Vec<_>>(), ["2004", "2010"]);
    assert_eq!(years[0]["statuses"], json!({"backlog":[1,30],"completed":[1,130]}));
    assert_eq!((&years[0]["months"][3], &years[0]["months"][11]), (&json!([1, 130]), &json!([1, 30])));
    // A work with only a year belongs to no month.
    assert_eq!(years[1]["count"], 2);
    let months = years[1]["months"].as_array().unwrap();
    assert_eq!(months.iter().map(|m| m[0].as_u64().unwrap()).sum::<u64>(), 1);
    assert_eq!(s["years"]["undated"]["count"], 1);
    assert_eq!(row(&s["studios"], "Key")["average"], 8.0);
    assert_eq!(row(&s["people"]["voice"], "s1")["count"], 2);
    let records = s["records"].as_array().unwrap();
    let record = |kind: &str| records.iter().find(|r| r["kind"] == kind).unwrap()["work"]["id"].clone();
    assert_eq!(
        [record("best"), record("largest"), record("oldest"), record("newest")],
        ["a", "a", "a", "c"].map(Value::from)
    );
}
#[test]
fn a_chart_ignores_its_own_filter_and_follows_all_others() {
    let (_t, db) = collection();
    let s = stats(&db, |q| q.filters.year = "value:2004".into());
    assert_eq!(s["found"]["count"], 2);
    assert_eq!(s["total"], 5);
    assert_eq!(s["years"]["rows"].as_array().unwrap().len(), 2);
    assert_eq!(s["studios"]["total"], 1);
    let s = stats(&db, |q| q.filters.studio = "value:leaf".into());
    assert_eq!(
        (s["years"]["rows"].as_array().unwrap().len(), &s["years"]["span"]),
        (1, &json!([2004, 2010]))
    );
    let s = stats(&db, |q| q.filters.year = "value:2004".into());
    assert_eq!(s["statuses"], json!({"backlog":[1,30],"completed":[1,130]}));
    assert_eq!(row(&s["people"]["voice"], "s1")["count"], 1);

    let s = stats(&db, |q| q.status = "completed".into());
    assert_eq!(s["statuses"]["none"], json!([2, 0]));
    assert_eq!(s["years"]["rows"][0]["count"], 1);
    assert_eq!(row(&s["people"]["voice"], "s2"), &Value::Null);

    let s = stats(&db, |q| q.filters.tags = vec!["value:drama".into()]);
    assert_eq!(row(&s["tags"], "Drama")["count"], 2);
    assert_eq!(row(&s["tags"], "School")["count"], 1);

    let s = stats(&db, |q| q.filters.studio = "value:nobody".into());
    assert_eq!(s["found"]["count"], 0);
    assert_eq!(s["found"]["average"], Value::Null);
    assert_eq!(s["studios"]["total"], 2);
    assert_eq!(s["records"], json!([]));
}
#[test]
fn public_scores_stand_next_to_the_own_ones() {
    let (_t, db) = collection();
    let s = stats(&db, |_| {});
    let (vndb, bangumi) = (&s["sites"]["vndb"], &s["sites"]["bangumi"]);
    assert_eq!((&vndb["linked"], &vndb["scored"], &vndb["average"]), (&json!(3), &json!(2), &json!(8.275)));
    // A score of zero means that too few have voted. One found by title counts without being linked.
    assert_eq!((&bangumi["linked"], &bangumi["scored"]), (&json!(4), &json!(3)));
    assert_eq!(vndb["ratings"], json!({"8":[1,130],"9":[1,30]}));
    assert_eq!(bangumi["shared"], json!({"count":1,"mine":9.0,"theirs":7.5}));
    // e is below the threshold of the high-score preview.
    let unplayed = |site: &Value| {
        site["unplayed"].as_array().unwrap().iter().map(|g| g["work"]["id"].clone()).collect::<Vec<_>>()
    };
    assert_eq!((unplayed(vndb), unplayed(bangumi)), (vec![json!("b")], vec![json!("d")]));
    assert_eq!(bangumi["unplayed"][0]["rank"], 99);
    let points = s["sites"]["points"].as_array().unwrap();
    assert_eq!(points.len(), 2);
    assert_eq!((&points[1]["vndb"], &points[1]["bangumi"]), (&json!(8.55), &Value::Null));
    // c is on VNDB, but has not been asked for yet.
    assert_eq!(s["sites"]["pending"], 1);
    let s = stats(&db, |q| q.status = "backlog".into());
    assert_eq!(s["sites"]["vndb"]["scored"], 1);
}

#[test]
fn every_shared_score_reaches_the_comparison_even_when_sites_have_different_coverage() {
    let (_t, db) = collection();
    db.lock()
        .unwrap()
        .execute_batch(
            "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<2001)
        INSERT INTO works(id,title,original_title,vndb_id,personal_rating,status)
        SELECT 'w'||i, printf('W%04d', i), '', 'v'||(10000+i), 80, 'completed' FROM n;
        INSERT INTO settings(key,value) SELECT 'vndb.score.'||vndb_id,
        json_object('rating', CASE WHEN id='w2001' THEN 40 ELSE 80 END) FROM works WHERE id LIKE 'w%';
        INSERT INTO settings VALUES('bangumi.title.w2001','{\"subject\":2001,\"score\":4}');",
        )
        .unwrap();
    let s = stats(&db, |_| {});
    let points = s["sites"]["points"].as_array().unwrap();
    for site in ["vndb", "bangumi"] {
        let count = points.iter().filter(|p| !p[site].is_null()).count();
        assert_eq!(s["sites"][site]["shared"]["count"], count, "{site}");
    }
    assert_eq!(points.len(), 2003);
    let last = points.iter().find(|p| p["id"] == "w2001").unwrap();
    assert_eq!(last["vndb"], 4.0);
    assert_eq!(last["bangumi"], 4.0);
}

#[test]
fn all_unplayed_includes_unrated_works_and_those_below_or_beyond_the_preview() {
    let (_t, db) = collection();
    db.lock().unwrap().execute_batch(
        "UPDATE works SET status='completed';
        WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<15)
        INSERT INTO works(id,title,original_title,vndb_id,status)
        SELECT 'w'||i, 'Book '||i, '', 'v'||(100+i), 'backlog' FROM n;
        INSERT INTO settings(key,value) SELECT 'vndb.score.'||vndb_id,
        json_object('rating', CASE WHEN id='w14' THEN 69 ELSE 70 END) FROM works WHERE id LIKE 'w%' AND id<>'w15';"
    ).unwrap();
    let s = stats(&db, |_| {});
    let sites = &s["sites"];
    let all = sites["unplayed_all"].as_array().unwrap();
    assert_eq!(all.len(), 15);
    assert_eq!(all.iter().filter(|w| w["vndb"].as_f64().is_some_and(|s| s >= 7.0)).count(), 13);
    assert_eq!(all.iter().filter(|w| w["vndb"].is_null()).count(), 1);
    assert_eq!(sites["vndb"]["unplayed"].as_array().unwrap().len(), 12);
}

#[test]
fn a_ranking_returns_every_nonempty_row() {
    let tally = |count, bytes, rated, points| Tally { count, bytes, rated, points, ..Default::default() };
    let mut rows = (0..100).map(|i| (i, tally(200 - i as usize, 1, 0, 0))).collect::<Vec<_>>();
    rows.push((100, tally(3, 900, 0, 0)));
    rows.push((101, tally(2, 1, 2, 190)));
    // One perfect score is not a record.
    rows.push((102, tally(1, 1, 1, 100)));
    let kept = ranking(rows, |key, _| json!(key));
    let kept_rows = kept["rows"].as_array().unwrap();
    assert_eq!(kept["total"], 103);
    assert!(kept_rows.contains(&json!(100)) && kept_rows.contains(&json!(101)));
    assert_eq!(kept_rows.len(), 103);
    assert_eq!(kept_rows[0], 0);
}
#[test]
fn taste_is_what_the_favourites_have_in_common() {
    let (_t, db) = collection();
    let score = |tags: &str, voices: &str| {
        format!("{{\"checked\":1,\"rating\":80,\"votes\":900,\"minutes\":600,\"tags\":{tags},\"voices\":{voices}}}")
    };
    let cast = |characters: &str| format!("{{\"checked\":1,\"characters\":{characters}}}");
    let term = |name: &str, group: &str, sexual: bool| {
        json!({"name":name,"group":group,"sexual":sexual}).to_string()
    };
    {
        let c = db.lock().unwrap();
        c.execute_batch("UPDATE works SET favorite=1 WHERE id='d';
            INSERT INTO entity_favourites(entity_id,added,data) VALUES('c1',1,'{}'),('c2',1,'{}'),('c90',1,'{}'),('s7',1,'{\"name\":\"Seven\"}'),('s8',1,'{\"name\":\"Never heard\"}');").unwrap();
        for (key, value) in [
            ("score.v1", score("[1,2,3]", "[[7,1],[7,2]]")),
            ("score.v2", score("[1]", "[[7,3]]")),
            ("score.v3", score("[3]", "[]")),
            // Different reported ages, including an unknown one. Character 1 recurs in v2.
            ("cast.v1", cast("[[1,20,[1,2,4]],[2,null,[1,2,4]],[3,15,[2,4]],[4,300,[3,4]]]")),
            ("cast.v2", cast("[[5,19,[2]],[1,20,[1,2,4]]]")),
            ("cast.c90", cast("[[90,null,[1]]]")),
            ("term.g1", term("Outdoor", "ero", true)),
            ("term.g2", term("Lolicon", "ero", true)),
            ("term.g3", term("Drama", "cont", false)),
            ("term.i1", term("Kind", "Personality", false)),
            ("term.i2", term("Long", "Hair", false)),
            ("term.i3", term("Kid", "Body", false)),
            ("term.i4", term("Something", "Engages in (Sexual)", true)),
        ] {
            c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('vndb.'||?1,?2)", [key, &value])
                .unwrap();
        }
    }
    let s = stats(&db, |_| {});
    let taste = &s["taste"];
    // c is on VNDB, and nobody has asked for its characters; the favourites from elsewhere are not known either.
    assert_eq!(taste["pending"], 3);
    let kinks = &taste["kinks"];
    assert_eq!(
        kinks["tags"],
        json!([
            {"id":"g1","label":"Outdoor","value":null,"matches":[{"id":"a","title":"A","original":""},{"id":"b","title":"B","original":""}],"liked":1,"all":2},
            {"id":"g2","label":"Lolicon","value":null,"matches":[{"id":"a","title":"A","original":""}],"liked":1,"all":1}
        ])
    );
    assert_eq!(
        kinks["other_tags"],
        json!([{"id":"g3","label":"Drama","value":"value:drama","matches":[{"id":"a","title":"A","original":""},{"id":"c","title":"C","original":""}],"liked":1,"all":2}])
    );
    assert_eq!(kinks["characters"], 5, "every character once, including unknown ages");
    assert_eq!(
        kinks["groups"],
        json!([
            {"group":"Body","rows":[{"id":"i3","label":"Kid","all":1}]},
            {"group":"Engages in (Sexual)","rows":[{"id":"i4","label":"Something","all":4}]},
            {"group":"Hair","rows":[{"id":"i2","label":"Long","all":4}]},
            {"group":"Personality","rows":[{"id":"i1","label":"Kind","all":2}]},
        ])
    );
    let likes = &taste["likes"];
    assert_eq!(likes["works"], json!({"liked":2,"all":5}));
    let characters = &likes["characters"];
    assert_eq!((&characters["characters"], &characters["marked"]), (&json!({"liked":3,"all":6}), &json!(3)));
    // Only Kind is more common among the favourites than in this collection.
    assert_eq!(
        characters["traits"],
        json!([{"id":"i1","label":"Kind","group":"Personality","liked":3,"all":3}])
    );
    let voices = likes["voices"].as_array().unwrap();
    assert_eq!(voices.len(), 1);
    assert_eq!(
        (&voices[0]["id"], &voices[0]["count"], &voices[0]["characters"]),
        (&json!("s7"), &json!(2), &json!(3))
    );
    // Under a filter, only what appears in those works counts.
    let s = stats(&db, |q| q.filters.studio = "value:leaf".into());
    assert_eq!(s["taste"]["likes"]["characters"]["characters"], json!({"liked":0,"all":0}));
    assert_eq!(s["taste"]["kinks"]["characters"], 0);
}

#[test]
fn changing_age_language_and_category_keeps_the_same_members_and_counts() {
    let (_t, db) = collection();
    let c = db.lock().unwrap();
    c.execute_batch(
        r#"INSERT INTO settings(key,value) VALUES
        ('vndb.cast.v1','{"characters":[[10,21,[41]],[11,null,[41]]]}'),
        ('vndb.cast.v2','{"characters":[[10,21,[41]]]}'),
        ('vndb.term.i41','{"name":"Dress","group":"Clothes"}'),
        ('vndb.term.g51','{"name":"Spring","group":"cont"}');
        UPDATE settings SET value='{"tags":[51]}' WHERE key='vndb.score.v1';"#,
    )
    .unwrap();
    drop(c);
    for (age, label, group) in
        [(Some(21), "Dress", "Clothes"), (None, "制服", "新分類"), (Some(15), "Student", "Role")]
    {
        {
            let c = db.lock().unwrap();
            c.execute(
                "UPDATE settings SET value=?1 WHERE key='vndb.cast.v1'",
                [json!({"characters":[[10,age,[41]],[11,null,[41]]]}).to_string()],
            )
            .unwrap();
            c.execute(
                "UPDATE settings SET value=?1 WHERE key IN ('vndb.term.i41','vndb.term.g51')",
                [json!({"name":label,"group":group}).to_string()],
            )
            .unwrap();
        }
        let s = stats(&db, |_| {});
        let k = &s["taste"]["kinks"];
        assert_eq!(k["characters"], 2);
        assert_eq!(k["groups"], json!([{"group":group,"rows":[{"id":"i41","label":label,"all":2}]}]));
        assert_eq!(k["other_tags"][0]["id"], "g51");
        assert_eq!(k["other_tags"][0]["matches"][0]["id"], "a");
    }
}

#[test]
fn statistics_keep_every_tag_and_trait_group_beyond_the_preview() {
    let (_t, db) = collection();
    let ids: Vec<_> = (1..=45).collect();
    {
        let c = db.lock().unwrap();
        c.execute(
            "UPDATE settings SET value=?1 WHERE key='vndb.score.v1'",
            [json!({"tags":ids}).to_string()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO settings(key,value) VALUES('vndb.cast.v1',?1)",
            [json!({"characters":[[1,null,ids],[2,25,[]]]}).to_string()],
        )
        .unwrap();
        for i in ids {
            let group = match i {
                1 => "Eyes",
                2 => "Items",
                3 => "Subject of",
                4 => "Role",
                5 => "Engages in",
                _ => "Hair",
            };
            for (kind, name, group) in [("g", format!("Tag {i}"), "ero"), ("i", format!("Trait {i}"), group)]
            {
                c.execute(
                    "INSERT INTO settings(key,value) VALUES(?1,?2)",
                    [
                        format!("vndb.term.{kind}{i}"),
                        json!({"name":name,"group":group,"sexual":kind=="g"}).to_string(),
                    ],
                )
                .unwrap();
            }
        }
    }
    let s = stats(&db, |_| {});
    let k = &s["taste"]["kinks"];
    assert_eq!(k["characters"], 1);
    assert_eq!(k["tags"].as_array().unwrap().len(), 45);
    let groups = k["groups"].as_array().unwrap();
    assert_eq!(groups.len(), 6);
    assert_eq!(groups.iter().find(|g| g["group"] == "Hair").unwrap()["rows"].as_array().unwrap().len(), 40);
}

#[test]
fn saved_pages_override_stale_names_groups_and_membership() {
    let t = tempfile::tempdir().unwrap();
    let app = crate::initialize(t.path().join("data")).unwrap();
    let library = crate::artwork_library::Library::open(&app.state_dir).unwrap();
    app.db.lock().unwrap().execute_batch(r#"
      INSERT INTO works(id,title,original_title,vndb_id) VALUES('w','Work','Original','v1');
      INSERT INTO settings VALUES('vndb.score.v1','{"tags":[12]}'),('vndb.cast.v1','{"characters":[[7,null,[11]],[8,19,[11]]]}'),
      ('vndb.term.i11','{"name":"Outdated","group":"Hair"}');
    "#).unwrap();
    library.save_profile("exploration.v4.work.v1.1",&json!({
        "vn":{"id":"v1","tags":[{"id":"g1090","name":"Theme","spoiler":0},{"id":"g12","name":"Hidden","spoiler":2}]},
        "characters":[{"id":"c7","vns":[{"id":"v1","spoiler":0}]},{"id":"c8","vns":[{"id":"v1","spoiler":1}]}]
    })).unwrap();
    library
        .save_profile(
            "collection.v1.character.c7",
            &json!({"character":{"id":"c7","traits":[
                {"id":"i11","name":"Updated","group_name":"Eyes","spoiler":0},
                {"id":"i80","name":"Added","group_name":"Role","spoiler":0},
                {"id":"i22","name":"Disputed","group_name":"Body","lie":true,"spoiler":0}
            ]}}),
        )
        .unwrap();
    let credits = crate::finder::credits(&app).map_err(|e| e.0).unwrap();
    assert!(credits.pending);
    let stats = read(&app.db.read(), &Roots::default(), &Query::default(), &credits, None, &|| false)
        .map_err(|e| e.0)
        .unwrap();
    let k = &stats["taste"]["kinks"];
    assert_eq!(k["tags"][0]["id"], "g1090");
    assert_eq!(k["tags"][0]["matches"][0]["id"], "w");
    assert_eq!(k["other_tags"], json!([]));
    assert_eq!(k["characters"], 1);
    assert_eq!(
        k["groups"],
        json!([
            {"group":"Eyes","rows":[{"id":"i11","label":"Updated","all":1}]},
            {"group":"Role","rows":[{"id":"i80","label":"Added","all":1}]}
        ])
    );
}
