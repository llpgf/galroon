use super::*;
use crate::artwork_library::Library;

/// Two works by one voice under two names, a hidden character, and a work VNDB does not know.
fn collection() -> (tempfile::TempDir, App) {
    let t = tempfile::tempdir().unwrap();
    let a = crate::initialize(t.path().join("state")).unwrap();
    a.db.lock()
        .unwrap()
        .execute_batch(
            "INSERT INTO works(id,title,original_title,vndb_id,developer,aliases,tags) VALUES
        ('sky','Natsuzora no Asterism','夏空のアステリズム','v1','Clover Garden','[\"夏空\"]','[\"School\"]'),
        ('radio','Hakuchuumu Radio','白昼夢ラジオ','v2','Paper Moon','[]','[\"School\"]'),
        ('alone','Alone','ひとり',NULL,'Clover Garden','[]','[]');",
        )
        .unwrap();
    let person =
        |aid: i64, name: &str, original: &str| json!({"id":"s1","aid":aid,"name":name,"original":original});
    for (id, name, original, character, spoiler, writer) in [
        ("v1", "Satou Shino", "佐藤 詩乃", "c1", 0, "s5"),
        ("v2", "Saegusa Yuika", "七種 結花", "c2", 2, "s5"),
    ] {
        let page = json!({"vn":{"id":id,"title":"T","developers":[{"id":"p1","name":"Clover Garden","original":"クローバーガーデン"}],
            "staff":[{"id":writer,"name":"Mizuki Haru","original":"水城 ハル","role":"scenario"},{"id":"s1","aid":1,"name":name,"original":original,"role":"songs"}],
            "va":[{"staff":person(1, name, original),"character":{"id":character}}]},
            "characters":[{"id":character,"name":format!("Heroine {character}"),"original":format!("広瀬 {character}"),"vns":[{"id":id,"spoiler":spoiler}],"image":{"url":"https://t.vndb.org/ch/1.jpg","sexual":0,"violence":0}}],
            "more":false,"fetched_at":1});
        crate::exploration::save(&a, &format!("exploration.v4.work.{id}.1"), &page).unwrap();
    }
    Library::open(&a.state_dir)
        .unwrap()
        .save_profile("collection.v1.person.s1", &json!({"person":{"id":"s1","name":"Saegusa Yuika","original":"七種 結花","description":"D","aliases":[
            {"aid":1,"name":"佐藤 詩乃","latin":"Satou Shino","ismain":false},{"aid":2,"name":"七種 結花","latin":"Saegusa Yuika","ismain":true},
            {"aid":3,"name":"天津 雫","latin":"Amatsu Shizuku","ismain":false}]},"fetched_at":1}))
        .unwrap();
    (t, a)
}
fn ready(a: &App) {
    for _ in 0..500 {
        if !a.finder.snapshot(a).map_err(|e| e.0).unwrap().pending {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    panic!("names were never read");
}
fn group(a: &App, query: &str, kind: &str) -> Vec<Value> {
    let found = answer(a, query).map_err(|e| e.0).unwrap();
    let groups = found["groups"].as_array().unwrap();
    groups.iter().find(|g| g["kind"] == kind).map_or(Vec::new(), |g| g["items"].as_array().unwrap().clone())
}
fn titles(a: &App, query: &str) -> Vec<String> {
    group(a, query, "work").iter().map(|w| w["work"]["id"].as_str().unwrap().to_owned()).collect()
}

#[test]
fn every_name_of_a_voice_leads_to_the_same_person_and_all_their_works() {
    let (_t, a) = collection();
    ready(&a);
    // As credited, by the main name, by a name used in no work here, in kana, romanized, simplified, mistyped.
    for query in [
        "佐藤 詩乃",
        "佐藤诗乃",
        "七種結花",
        "天津 雫",
        "amatsu shizuku",
        "あまつしずく",
        "Sato Shino",
        "佐藤詩野",
    ] {
        let people = group(&a, query, "person");
        assert_eq!(people.len(), 1, "{query}");
        assert_eq!(people[0]["id"], "s1", "{query}");
        assert_eq!(people[0]["works"], 2, "{query}");
        assert_eq!(people[0]["name"], "Saegusa Yuika");
    }
    assert_eq!(group(&a, "天津 雫", "person")[0]["matched"], "天津 雫");
    assert_eq!(group(&a, "amatsu", "person")[0]["matched"], "天津 雫");
    assert_eq!(group(&a, "七種結花", "person")[0]["matched"], Value::Null);
    // Someone who types a voice may well want what they voiced.
    let works = group(&a, "天津 雫", "work");
    assert_eq!(works.len(), 2);
    let sky = works.iter().find(|w| w["work"]["id"] == "sky").unwrap();
    assert_eq!(
        sky["why"],
        json!({"kind":"voice","name":"佐藤 詩乃","by":"天津 雫","characters":["広瀬 c1"]})
    );
}
#[test]
fn hidden_characters_never_show_and_visible_ones_lead_to_their_work() {
    let (_t, a) = collection();
    ready(&a);
    assert_eq!(group(&a, "広瀬 c1", "character")[0]["title"], "Natsuzora no Asterism");
    assert_eq!(group(&a, "廣瀨", "character").len(), 1);
    assert!(group(&a, "Heroine c2", "character").iter().all(|c| c["id"] != "c2"));
    let radio = group(&a, "佐藤 詩乃", "work").into_iter().find(|w| w["work"]["id"] == "radio").unwrap();
    assert!(!radio.to_string().contains("c2"), "{radio}");
}
#[test]
fn works_are_ranked_by_likeness_and_say_why_they_are_there() {
    let (_t, a) = collection();
    ready(&a);
    assert_eq!(titles(&a, "夏空"), ["sky"]);
    assert_eq!(titles(&a, "なつぞら"), ["sky"]);
    assert_eq!(titles(&a, "hakuchumu"), ["radio"]);
    assert_eq!(titles(&a, "白晝夢"), ["radio"]);
    // All of a studio, also the work VNDB does not know.
    assert_eq!(titles(&a, "clover").len(), 3);
    assert_eq!(group(&a, "クローバー", "company")[0]["id"], "p1");
    assert_eq!(group(&a, "school", "work")[0]["why"]["kind"], "tag");
    assert_eq!(group(&a, "Alone", "work")[0]["why"], Value::Null);
    assert_eq!(answer(&a, "！？").map_err(|e| e.0).unwrap()["groups"], json!([]));
    assert_eq!(answer(&a, "zzzzzz").map_err(|e| e.0).unwrap()["groups"], json!([]));
}
#[test]
fn changes_are_found_at_once_without_reading_everything_again() {
    let (_t, a) = collection();
    ready(&a);
    {
        let c = a.db.lock().unwrap();
        c.execute("UPDATE works SET title='Renamed Star' WHERE id='alone'", []).unwrap();
        c.execute("INSERT INTO entity_overrides VALUES('s5',1,'{\"name\":\"My Writer\"}')", []).unwrap();
        c.execute("INSERT INTO works(id,title,original_title,vndb_id) VALUES('new','New','新作','v3')", [])
            .unwrap();
    }
    assert_eq!(titles(&a, "renamed"), ["alone"]);
    assert_eq!(group(&a, "my writer", "person")[0]["id"], "s5");
    assert_eq!(group(&a, "水城ハル", "person")[0]["name"], "My Writer");
    let page = json!({"vn":{"id":"v3","developers":[],"staff":[{"id":"s9","name":"Kawa Rin","original":"川 凛","role":"art"}],"va":[]},"characters":[],"more":false,"fetched_at":1});
    crate::exploration::save(&a, "exploration.v4.work.v3.1", &page).unwrap();
    assert_eq!(titles(&a, "川凛"), ["new"]);
    a.db.lock().unwrap().execute("UPDATE works SET merged_into='sky' WHERE id='new'", []).unwrap();
    assert!(titles(&a, "川凛").is_empty());
    assert!(group(&a, "川凛", "person").is_empty());
}
#[test]
fn each_kind_of_change_is_noticed_by_itself() {
    let (_t, a) = collection();
    ready(&a);
    let person = |name: &str| json!({"person":{"id":"s5","name":"Mizuki Haru","original":"水城 ハル","description":"","aliases":[{"aid":9,"name":name,"latin":null,"ismain":false}]},"fetched_at":1});
    let save =
        |key: &str, value: &Value| Library::open(&a.state_dir).unwrap().save_profile(key, value).unwrap();
    // A biography that arrives, and one that is replaced.
    assert!(group(&a, "別名義", "person").is_empty());
    save("collection.v1.person.s5", &person("別名義"));
    assert_eq!(group(&a, "別名義", "person")[0]["id"], "s5");
    save("collection.v1.person.s5", &person("黒田"));
    assert_eq!(group(&a, "黒田", "person")[0]["id"], "s5");
    assert!(group(&a, "別名義", "person").is_empty());
    // A work page that is only in the library, and its replacement.
    a.db.lock().unwrap().execute("UPDATE works SET vndb_id='v7' WHERE id='alone'", []).unwrap();
    assert!(group(&a, "川凛", "person").is_empty());
    let page = |id: &str, name: &str| json!({"vn":{"id":"v7","developers":[],"staff":[{"id":id,"name":"Someone","original":name,"role":"art"}],"va":[]},"characters":[],"more":false,"fetched_at":1});
    save("exploration.v4.work.v7.1", &page("s9", "川 凛"));
    assert_eq!(titles(&a, "川凛"), ["alone"]);
    save("exploration.v4.work.v7.1", &page("s8", "山 葵"));
    assert_eq!(titles(&a, "山葵"), ["alone"]);
    assert!(group(&a, "川凛", "person").is_empty());
    // A character hidden by hand, as the work page saves it.
    assert_eq!(group(&a, "広瀬 c1", "character").len(), 1);
    let hidden = json!({"characters":["c1"]}).to_string();
    a.db.lock().unwrap().execute("INSERT INTO relation_overrides VALUES('v1',1,?1)", [hidden]).unwrap();
    assert!(group(&a, "広瀬 c1", "character").is_empty());
}
#[tokio::test]
async fn the_collection_page_shows_what_search_finds() {
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;
    let (_t, a) = collection();
    ready(&a);
    let ask = async |path: &str, query: &str| {
        let query = reqwest::Url::parse_with_params(
            "http://x/",
            [(if path == "search" { "q" } else { "query" }, query)],
        )
        .unwrap();
        let request = Request::builder()
            .uri(format!("/api/{path}?{}", query.query().unwrap()))
            .header("Host", "127.0.0.1")
            .header("Authorization", format!("Bearer {}", a.token));
        let response = crate::router(a.clone()).oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
        let status = response.status();
        let body = axum::body::to_bytes(response.into_body(), 1 << 20).await.unwrap();
        (status, serde_json::from_slice::<Value>(&body).unwrap())
    };
    for (query, count) in [("天津雫", 2), ("夏空", 1), ("nobody at all", 0)] {
        let (_, page) = ask("collection", &json!({"query":query}).to_string()).await;
        assert_eq!(page["filtered"], count, "{query}");
    }
    // Filters still apply to what the names add, and a client cannot name works itself.
    let filters = json!({"query":"天津雫","filters":{"studio":"value:paper moon"}});
    assert_eq!(ask("collection", &filters.to_string()).await.1["filtered"], 1);
    assert_eq!(ask("collection", &json!({"query":"x","also":["sky"]}).to_string()).await.0, 400);
    assert_eq!(ask("search", "天津雫").await.1["groups"][0]["kind"], "person");
    // What a client takes to mean that this Core cannot search for people.
    let missing = Request::builder()
        .uri("/api/no-such-search?q=x")
        .header("Host", "127.0.0.1")
        .header("Authorization", format!("Bearer {}", a.token));
    let missing = crate::router(a.clone()).oneshot(missing.body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(missing.status(), 404);
    assert_eq!(ask("search", &"長".repeat(201)).await.0, 400);
}
/// `GALROON_FINDER_COPY=<folder with a copied catalog> cargo test finder::tests::copy -- --ignored --nocapture`
#[test]
#[ignore = "needs a copy of a real collection"]
fn copy() {
    let a = crate::initialize(std::env::var("GALROON_FINDER_COPY").unwrap().into()).unwrap();
    let start = std::time::Instant::now();
    ready(&a);
    let all = a.finder.snapshot(&a).map_err(|e| e.0).unwrap();
    println!("{} works, {} entities in {:?}", all.works.len(), all.entities.len(), start.elapsed());
    for query in std::env::var("GALROON_FINDER_QUERIES").unwrap().split('|') {
        let start = std::time::Instant::now();
        let found = answer(&a, query).map_err(|e| e.0).unwrap();
        println!(
            "\n== {query}  {:?}, collection {}",
            start.elapsed(),
            works(&a, query).map_err(|e| e.0).unwrap().len()
        );
        for group in found["groups"].as_array().unwrap() {
            println!(" {} ({})", group["kind"].as_str().unwrap(), group["total"]);
            for item in group["items"].as_array().unwrap() {
                match item.get("work") {
                    Some(work) => {
                        println!("   {} / {}  {}", work["title"], work["original_title"], item["why"])
                    }
                    None => println!(
                        "   {} {} / {} matched {} {} works {}",
                        item["id"],
                        item["name"],
                        item["original"],
                        item["matched"],
                        item["works"],
                        item["roles"]
                    ),
                }
            }
        }
    }
}
