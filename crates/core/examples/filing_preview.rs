//! Prints where every matched resource of a collection would be filed, without touching a file. Give it a copy of the
//! catalog (it is upgraded when opened), with `artwork-library.sqlite` beside it:
//! `cargo run --release -p galroon-core --example filing_preview -- copy/library.sqlite zh-TW`
use galroon_core::{db, filing, organize_batch};
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let [_, catalog, language] = args.as_slice() else {
        panic!("usage: filing_preview <catalog copy> <language>")
    };
    let db = db::open(std::path::Path::new(catalog)).expect("the catalog opens");
    let language = filing::Language::parse(language).expect("en, zh-TW, zh-CN or ja");
    let c = db.lock().unwrap();
    let started = std::time::Instant::now();
    let found = organize_batch::candidates(&c, usize::MAX, language).expect("a list");
    let elapsed = started.elapsed();
    for item in found["items"].as_array().unwrap() {
        let text = |key: &str| item[key].as_str().unwrap_or_default().to_owned();
        println!("{}\t{}\t{}\t{}", text("work_id"), text("role"), text("path"), text("target"));
    }
    eprintln!("{} resources in {elapsed:?}", found["items"].as_array().unwrap().len());
}
