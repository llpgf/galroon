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
    let found = answer(a, query, Some(Files { waiting: true })).map_err(|e| e.0).unwrap();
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
fn an_exact_short_alias_finds_the_same_works_as_a_long_one() {
    let (_t, a) = collection();
    Library::open(&a.state_dir)
        .unwrap()
        .save_profile(
            "collection.v1.person.s1",
            &json!({"person":{"id":"s1","name":"Saegusa Yuika","aliases":[
            {"aid":3,"name":"凛","latin":"Rin","ismain":false}]},"fetched_at":2}),
        )
        .unwrap();
    ready(&a);
    assert_eq!(group(&a, "凛", "person")[0]["id"], "s1");
    let expected = BTreeSet::from(["sky".to_string(), "radio".to_string()]);
    for query in ["凛", "Rin"] {
        assert_eq!(works(&a, query).map_err(|e| e.0).unwrap(), expected);
        assert_eq!(titles(&a, query).into_iter().collect::<BTreeSet<_>>(), expected);
    }
    assert!(works(&a, "Ri").map_err(|e| e.0).unwrap().is_empty());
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
    assert_eq!(answer(&a, "！？", None).map_err(|e| e.0).unwrap()["groups"], json!([]));
    assert_eq!(answer(&a, "zzzzzz", None).map_err(|e| e.0).unwrap()["groups"], json!([]));
}
#[test]
fn a_tag_is_found_by_its_translated_names_and_by_ones_own() {
    let (_t, a) = collection();
    a.db.lock().unwrap().execute("UPDATE works SET tags='[\"Drama\"]' WHERE id='sky'", []).unwrap();
    ready(&a);
    let built_in = crate::translation::terms::spoken("drama").next().unwrap();
    assert_eq!(titles(&a, built_in), ["sky"]);
    a.db.lock()
        .unwrap()
        .execute("INSERT INTO term_names VALUES('n:Drama','zh-TW','獨門稱呼',1,1)", [])
        .unwrap();
    a.finder.tell();
    assert_eq!(titles(&a, "獨門稱呼"), ["sky"]);
    assert_eq!(titles(&a, "drama"), ["sky"]);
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
        let found = answer(&a, query, None).map_err(|e| e.0).unwrap();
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

/// A stand-in for VNDB that counts what it is asked, and refuses the endpoints named in `down`.
struct Provider {
    vndb: online::Vndb,
    asked: std::sync::Arc<std::sync::Mutex<Vec<(String, Value)>>>,
    down: std::sync::Arc<std::sync::Mutex<Vec<(&'static str, u16)>>>,
    server: tokio::task::JoinHandle<()>,
}
impl Provider {
    async fn start() -> Self {
        let asked = std::sync::Arc::<std::sync::Mutex<Vec<(String, Value)>>>::default();
        let down = std::sync::Arc::<std::sync::Mutex<Vec<(&'static str, u16)>>>::default();
        let (seen, refuse) = (asked.clone(), down.clone());
        let answer = move |axum::extract::Path(endpoint): axum::extract::Path<String>,
                           Json(body): Json<Value>| {
            seen.lock().unwrap().push((endpoint.clone(), body));
            let refused = refuse.lock().unwrap().iter().find(|(name, _)| *name == endpoint).map(|(_, s)| *s);
            async move {
                if let Some(status) = refused {
                    return (axum::http::StatusCode::from_u16(status).unwrap(), Json(json!("refused")));
                }
                let results = match endpoint.as_str() {
                    "vn" => json!([
                        {"id":"v9","title":"Natsuzora Fandisc","alttitle":"夏空のアステリズム FD","titles":[{"title":"夏空的星群 粉絲碟"}],"aliases":[],"released":"2026-01-30","image":null,"developers":[{"id":"p1","name":"Clover Garden","original":"クローバーガーデン"}]},
                        {"id":"v1","title":"Natsuzora no Asterism","alttitle":"夏空のアステリズム","titles":[],"aliases":["夏空"],"released":"2024-01-30","image":null,"developers":[]},
                        {"id":"1;x","title":"Broken"}
                    ]),
                    "staff" => json!([
                        {"id":"s1","name":"Satou Shino","original":"佐藤 詩乃","ismain":false,"aliases":[{"name":"佐藤 詩乃","latin":"Satou Shino","ismain":false},{"name":"七種 結花","latin":"Saegusa Yuika","ismain":true}]},
                        {"id":"s1","name":"Satou Shizuku","original":"佐藤 雫","ismain":false,"aliases":[{"name":"七種 結花","latin":"Saegusa Yuika","ismain":true}]},
                        {"id":"s77","name":"佐藤","original":null,"ismain":true,"aliases":[{"name":"佐藤","latin":null,"ismain":true}]}
                    ]),
                    "character" => json!([
                        {"id":"c7","name":"Hidden Twin","original":"佐藤 双子","aliases":[],"image":null,"vns":[{"id":"v9","title":"T","alttitle":null,"role":"main","spoiler":2}]},
                        {"id":"c8","name":"Satou Akari","original":"佐藤 灯","aliases":[],"image":{"url":"https://t.vndb.org/ch/2.jpg","sexual":0,"violence":0},"vns":[{"id":"v8","title":"Side","alttitle":null,"role":"side","spoiler":0},{"id":"v9","title":"Natsuzora Fandisc","alttitle":"夏空のアステリズム FD","role":"main","spoiler":0},{"id":"v10","title":"Secret","alttitle":null,"role":"main","spoiler":1}]}
                    ]),
                    "release" => json!([
                        {"official":true,"patch":false,"released":"2024-02-01","extlinks":[{"name":"steam","id":"10"}],"vns":[{"id":"v1","rtype":"trial","title":"Natsuzora no Asterism","alttitle":"夏空のアステリズム","released":"2024-01-30"}]},
                        {"official":true,"patch":false,"released":"2025-02-01","extlinks":[{"name":"gog","id":"9"},{"name":"steam","id":"11"}],"vns":[{"id":"v1","rtype":"complete","title":"Natsuzora no Asterism","alttitle":"夏空のアステリズム","released":"2024-01-30"}]}
                    ]),
                    _ => json!([]),
                };
                (axum::http::StatusCode::OK, Json(json!({"results":results,"more":false})))
            }
        };
        let router = axum::Router::new().route("/{endpoint}", axum::routing::post(answer));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        Self { vndb: online::Vndb { base, spacing: std::time::Duration::ZERO }, asked, down, server }
    }
    fn asked(&self) -> usize {
        self.asked.lock().unwrap().len()
    }
}
impl Drop for Provider {
    fn drop(&mut self) {
        self.server.abort();
    }
}
async fn online(a: &App, provider: &Provider, query: &str) -> Result<Value, String> {
    online::vndb(a, &provider.vndb, query.trim(), 1).await.map_err(|e| e.0)
}
fn items<'a>(found: &'a Value, kind: &str) -> &'a [Value] {
    let groups = found["groups"].as_array().unwrap();
    groups.iter().find(|g| g["kind"] == kind).map_or(&[], |g| g["items"].as_array().unwrap())
}

#[tokio::test(flavor = "multi_thread")]
async fn vndb_is_asked_once_and_says_what_the_collection_has() {
    let (_t, a) = collection();
    ready(&a);
    let provider = Provider::start().await;
    let found = online(&a, &provider, " 佐藤 詩乃 ").await.unwrap();
    assert_eq!(provider.asked(), 4);
    for (_, body) in provider.asked.lock().unwrap().iter() {
        // The words and nothing else of the collection.
        assert_eq!(body["filters"], json!(["search", "=", "佐藤 詩乃"]));
        assert_eq!(body["sort"], "searchrank");
    }
    assert_eq!(found["failed"], Value::Null);
    let works = items(&found, "work");
    assert_eq!(works.iter().map(|w| &w["vndb_id"]).collect::<Vec<_>>(), ["v9", "v1"], "in VNDB's order");
    assert_eq!(works[0]["owned"], Value::Null);
    assert_eq!(works[1]["owned"]["id"], "sky");
    // Two names of one person are one person, under the name they go by.
    let people = items(&found, "person");
    assert_eq!(people.len(), 2);
    assert_eq!((&people[0]["name"], &people[0]["original"]), (&json!("Saegusa Yuika"), &json!("七種 結花")));
    assert_eq!((&people[0]["matched"], &people[0]["works"]), (&json!("佐藤 詩乃"), &json!(2)));
    assert_eq!((&people[1]["name"], &people[1]["original"]), (&json!("佐藤"), &Value::Null));
    assert_eq!((&people[1]["matched"], &people[1]["works"]), (&Value::Null, &json!(0)));
    // Whoever is only in works as a spoiler is not named, nor is a work that would give someone away.
    let characters = items(&found, "character");
    assert_eq!(characters.len(), 1);
    assert_eq!((&characters[0]["id"], &characters[0]["title"]), (&json!("c8"), &json!("Natsuzora Fandisc")));
    assert_eq!(found["groups"][0]["kind"], "person", "the name itself before titles that do not have it");

    // Answers are kept, but not what the collection had then.
    a.db.lock().unwrap().execute("UPDATE works SET vndb_id='v9' WHERE id='alone'", []).unwrap();
    a.finder.tell();
    let again = online(&a, &provider, "佐藤 詩乃").await.unwrap();
    assert_eq!(provider.asked(), 4);
    assert_eq!(items(&again, "work")[0]["owned"]["id"], "alone");
    let translated = online(&a, &provider, "夏空的星群").await.unwrap();
    assert_eq!(items(&translated, "work")[0]["matched"], "夏空的星群 粉絲碟");
}
#[tokio::test(flavor = "multi_thread")]
async fn a_part_vndb_refuses_does_not_take_the_rest_with_it() {
    let (_t, a) = collection();
    ready(&a);
    let provider = Provider::start().await;
    *provider.down.lock().unwrap() = vec![("staff", 429), ("producer", 400)];
    let found = online(&a, &provider, "夏空").await.unwrap();
    assert_eq!(found["failed"]["code"], "vndb_refused");
    assert_eq!(items(&found, "work").len(), 2);
    assert_eq!(items(&found, "person").len(), 0);
    // Only what failed is asked again.
    provider.down.lock().unwrap().clear();
    let found = online(&a, &provider, "夏空").await.unwrap();
    assert_eq!((provider.asked(), &found["failed"]), (5, &Value::Null));
    assert_eq!(items(&found, "person").len(), 2);

    *provider.down.lock().unwrap() = vec![("vn", 500), ("staff", 500), ("character", 500), ("producer", 500)];
    assert!(online(&a, &provider, "雪").await.unwrap_err().starts_with("VNDB returned 500"));
    // Nothing to look for is not worth a request.
    let before = provider.asked();
    assert_eq!(online(&a, &provider, " ！？ ").await.unwrap()["groups"], json!([]));
    assert_eq!(provider.asked(), before);
}

/// A stand-in for any other site, answering every address with `answer`.
async fn site<F>(answer: F) -> (String, tokio::task::JoinHandle<()>)
where
    F: Fn(&str) -> Option<Value> + Clone + Send + Sync + 'static,
{
    let router = axum::Router::new().fallback(move |uri: axum::http::Uri| {
        let found = answer(&uri.to_string());
        async move {
            match found {
                Some(found) => (axum::http::StatusCode::OK, Json(found)),
                None => (axum::http::StatusCode::BAD_GATEWAY, Json(json!({}))),
            }
        }
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    (base, tokio::spawn(async move { axum::serve(listener, router).await.unwrap() }))
}
#[tokio::test(flavor = "multi_thread")]
async fn bangumi_results_open_the_same_work_as_everywhere_else() {
    let (_t, a) = collection();
    ready(&a);
    a.db.lock().unwrap().execute_batch("INSERT INTO settings(key,value) VALUES('bangumi.title.alone','{\"checked\":1,\"subject\":5,\"name\":\"x\",\"name_cn\":\"y\"}');INSERT INTO bangumi_entity_links(entity_id,kind,remote_id,data) VALUES('c1','character',70,'{}');").unwrap();
    let provider = Provider::start().await;
    let (base, server) = site(|address| {
        let cover = |n: u8| json!({"large":format!("https://lain.bgm.tv/pic/cover/l/00/0{n}/{n}_abc.jpg")});
        Some(json!({"data": if address.contains("/subjects") {
            json!([
                {"id":4,"type":4,"name":"無関係","name_cn":"无关","date":"2024-01-30"},
                {"id":1,"type":4,"name":"夏空のアステリズム","name_cn":"夏空的星座","date":"2024-01-30","images":cover(1)},
                {"id":2,"type":4,"name":"夏空 FD","name_cn":"夏空的粉丝碟","date":"2020-01-01","infobox":[{"key":"链接","value":[{"k":"VNDB","v":"https://vndb.org/v9"}]}]},
                {"id":3,"type":4,"name":"夏空のアステリズム 体験版","name_cn":"","date":"2023-01-01","nsfw":true,"images":cover(3)},
                {"id":5,"type":4,"name":"夏空ひとり","name_cn":"","date":null}
            ])
        } else if address.contains("/characters") {
            json!([{"id":70,"name":"広瀬 夏空","infobox":[{"key":"简体中文名","value":"广濑夏空"}]},{"id":71,"name":"夏空 花","infobox":[]}])
        } else {
            json!([{"id":80,"type":1,"name":"夏空 太郎"},{"id":81,"type":2,"name":"夏空ソフト"}])
        }}))
    })
    .await;
    let mut bangumi =
        online::Bangumi { client: crate::bangumi::Client::at(String::new(), base).unwrap(), account: None };
    let found = online::bangumi(&a, &provider.vndb, &bangumi, "夏空", 1).await.map_err(|e| e.0).unwrap();
    assert_eq!((&found["limited"], &found["failed"]), (&json!(true), &Value::Null));
    let works = items(&found, "work");
    assert_eq!(works.iter().map(|w| &w["bangumi_id"]).collect::<Vec<_>>(), [1, 2, 3, 5]);
    // The same title and day; what the entry says itself; only alike; and known from the collection.
    assert_eq!((&works[0]["vndb_id"], &works[0]["owned"]["id"]), (&json!("v1"), &json!("sky")));
    assert_eq!((&works[1]["vndb_id"], &works[1]["title"]), (&json!("v9"), &json!("Natsuzora Fandisc")));
    assert_eq!((&works[2]["vndb_id"], &works[2]["owned"]), (&Value::Null, &Value::Null));
    assert_eq!(
        (&works[2]["page"], &works[2]["image"]["sexual"]),
        (&json!("https://bgm.tv/subject/3"), &json!(2))
    );
    assert_eq!((&works[3]["vndb_id"], &works[3]["owned"]["id"]), (&Value::Null, &json!("alone")));
    assert_eq!(works[3]["owned"]["bangumi_page"], 5);
    // Its pictures may be shown, and no others.
    assert!(a.finder.shows("https://lain.bgm.tv/pic/cover/l/00/03/3_abc.jpg"));
    assert!(!a.finder.shows("https://lain.bgm.tv/pic/cover/l/00/04/4_abc.jpg"));
    let characters = items(&found, "character");
    assert_eq!((&characters[0]["id"], &characters[0]["works"]), (&json!("c1"), &json!(1)));
    assert_eq!(
        (&characters[1]["id"], &characters[1]["page"]),
        (&Value::Null, &json!("https://bgm.tv/character/71"))
    );
    assert_eq!(items(&found, "person")[0]["page"], "https://bgm.tv/person/80");
    assert_eq!(items(&found, "company")[0]["bangumi_id"], 81);
    // One request to VNDB for all of them.
    assert_eq!(provider.asked(), 1);
    let chinese =
        online::bangumi(&a, &provider.vndb, &bangumi, "夏空的星座", 1).await.map_err(|e| e.0).unwrap();
    assert_eq!(items(&chinese, "work")[0]["matched"], "夏空的星座");
    // An account is shown more, so its answers are its own; without VNDB they still open on Bangumi.
    bangumi.account = Some("someone".into());
    a.finder.online_forget();
    *provider.down.lock().unwrap() = vec![("vn", 500)];
    let found = online::bangumi(&a, &provider.vndb, &bangumi, "夏空", 1).await.map_err(|e| e.0).unwrap();
    assert_eq!((&found["limited"], &found["failed"]["code"]), (&json!(false), &json!("vndb_refused")));
    assert_eq!(items(&found, "work")[1]["page"], "https://bgm.tv/subject/2");
    server.abort();
    let (base, server) = site(|_| None).await;
    bangumi.client = crate::bangumi::Client::at(String::new(), base).unwrap();
    let error = online::bangumi(&a, &provider.vndb, &bangumi, "雪", 1).await.unwrap_err().0;
    assert_eq!(error, crate::say::BANGUMI_SEARCH_FAILED.text);
    server.abort();
}
#[tokio::test(flavor = "multi_thread")]
async fn steam_results_are_the_works_their_releases_belong_to() {
    let (_t, a) = collection();
    ready(&a);
    let provider = Provider::start().await;
    let (base, server) = site(|address| {
        let game = |id: u64, name: &str| json!({"type":"app","id":id,"name":name});
        Some(json!({"items": if address.contains("cc=US") {
            vec![game(10, "夏空 Demo"), game(12, "Unrelated"), game(11, "夏空のアステリズム")]
        } else {
            vec![game(11, "夏空のアステリズム"), game(13, "夏空ゴルフ")]
        }}))
    })
    .await;
    let search = |words: &'static str| online::steam(&a, &provider.vndb, &base, words);
    let found = search("夏空").await.map_err(|e| e.0).unwrap();
    let works = items(&found, "work");
    assert_eq!(works.len(), 2, "{works:?}");
    // The trial leads to the work, whose page is that of the whole game.
    assert_eq!((&works[0]["vndb_id"], &works[0]["steam_id"]), (&json!("v1"), &json!(11)));
    assert_eq!(
        (&works[0]["owned"]["id"], &works[0]["page"]),
        (&json!("sky"), &json!("https://store.steampowered.com/app/11/"))
    );
    assert_eq!((&works[1]["vndb_id"], &works[1]["title"]), (&Value::Null, &json!("夏空ゴルフ")));
    assert!(crate::artwork::allowed(works[1]["image"]["url"].as_str().unwrap()));
    assert_eq!(provider.asked(), 1);
    a.finder.online_forget();
    *provider.down.lock().unwrap() = vec![("release", 500)];
    let found = search("夏空").await.map_err(|e| e.0).unwrap();
    assert_eq!(found["failed"]["code"], "vndb_refused");
    assert_eq!(items(&found, "work").len(), 3, "they still open on Steam");
    server.abort();
}

#[test]
fn a_work_is_found_by_its_folder_its_archive_or_a_product_code() {
    let (_t, a) = collection();
    a.db.lock()
        .unwrap()
        .execute_batch(
            "INSERT INTO roots(id,path,label) VALUES('nas','/generated','NAS');
             INSERT INTO resources(id,root_id,relative_path,title,kind) VALUES
                ('game','nas','2026-12/[Clover] 夏空 RJ01234567','夏空','folder'),('ost','nas','2026-12/AsteriSound','AsteriSound','folder'),
                ('new','nas','2026-12/RJ07654321 届いたばかり','届いたばかり','folder'),('empty','nas','RJ07654321 old','old','folder');
             INSERT INTO files(id,root_id,path,relative_path,size,mtime,ext,seen_job) VALUES
                ('f1','nas','/generated/a','2026-12/[Clover] 夏空 RJ01234567/NTZR_disc.iso',1,'1','iso','j'),('f2','nas','/generated/b','2026-12/[Clover] 夏空 RJ01234567/bgm_secret.dat',1,'1','dat','j'),
                ('f3','nas','/generated/c','2026-12/AsteriSound/01.flac',1,'1','flac','j'),('f4','nas','/generated/d','2026-12/RJ07654321 届いたばかり/x.zip',1,'1','zip','j');
             INSERT INTO resource_files VALUES('game','f1'),('game','f2'),('ost','f3'),('new','f4');
             INSERT INTO resource_bindings(resource_id,work_id,role) VALUES('game','sky','main'),('ost','sky','soundtrack');",
        )
        .unwrap();
    ready(&a);
    let why = |query: &str| group(&a, query, "work").first().map(|w| w["why"].clone());
    let named = |name: &str| Some(json!({"kind":"file","name":name}));
    assert_eq!(why("RJ01234567"), named("[Clover] 夏空 RJ01234567"));
    assert_eq!(why("rj 01234567"), named("[Clover] 夏空 RJ01234567"));
    assert_eq!(why("ntzr"), named("NTZR_disc.iso"));
    assert_eq!(why("asterisound"), named("AsteriSound"));
    // The batch of a month, and never twice.
    assert_eq!(titles(&a, "2026-12"), ["sky"]);
    // What a title says comes before what a folder is called, and nobody remembers the insides of a game.
    assert_eq!(why("夏空").unwrap()["kind"], "alias");
    assert_eq!(why("secret"), None);
    assert_eq!(why("rj"), None);
    // One that has no work yet, with where it is. A group that lost all its files is nowhere.
    let waiting = |files| answer(&a, "RJ07654321", files).map_err(|e| e.0).unwrap()["waiting"].clone();
    assert_eq!(
        waiting(Some(Files { waiting: true })),
        json!({"total":1,"items":[{"id":"new","title":"届いたばかり","path":"2026-12/RJ07654321 届いたばかり","source":"NAS"}]})
    );
    assert_eq!(waiting(Some(Files { waiting: false })), Value::Null);
    assert_eq!(waiting(None), Value::Null);
    // An app that does not ask for files is not told a reason it has no words for.
    assert_eq!(answer(&a, "RJ01234567", None).map_err(|e| e.0).unwrap()["groups"], json!([]));
    assert_eq!(works(&a, "RJ01234567").map_err(|e| e.0).unwrap(), BTreeSet::from(["sky".to_owned()]));
    // Renamed on disk, found by the new name at once.
    a.db.lock()
        .unwrap()
        .execute("UPDATE resources SET relative_path='Filed/Natsuzora/Main' WHERE id='game'", [])
        .unwrap();
    assert_eq!(why("RJ01234567"), None);
}

#[tokio::test(flavor = "multi_thread")]
async fn online_pages_have_independent_results_and_cache_keys() {
    let (_t, a) = collection();
    let provider = Provider::start().await;
    for page in [1, 2, 2] {
        online::vndb(&a, &provider.vndb, "summer", page).await.map_err(|e| e.0).unwrap();
    }
    let calls = provider.asked.lock().unwrap();
    assert_eq!(calls.len(), 8);
    assert_eq!(calls.iter().filter(|(_, body)| body["page"] == 2).count(), 4);
}
