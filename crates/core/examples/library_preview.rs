//! Writes what Galroon would put beside the files of a filed collection, into empty folders. Give it a copy of the
//! catalog that nothing else uses (its sources are changed), with `artwork-library.sqlite` beside it:
//! `cargo run --release -p galroon-core --example library_preview -- copy/library.sqlite zh-TW <empty folder>`
use galroon_core::{db, filing, info, organize_batch};
use std::{fs, path::Path, time::Instant};
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let [_, catalog, language, library] = args.as_slice() else {
        panic!("usage: library_preview <catalog copy> <language> <empty folder>")
    };
    let library = fs::canonicalize(library).expect("the folder exists");
    assert!(fs::read_dir(&library).unwrap().next().is_none(), "the folder has to be empty");
    let db = db::open(Path::new(catalog)).expect("the catalog opens");
    let language = filing::Language::parse(language).expect("en, zh-TW, zh-CN or ja");
    let root = library.to_str().unwrap();
    {
        let c = db.lock().unwrap();
        let found = organize_batch::candidates(&c, usize::MAX, language).expect("a list");
        filing::begin(&c, language).unwrap();
        let set = |sql: &str, values: &[&str]| {
            c.execute(sql, rusqlite::params_from_iter(values)).unwrap();
        };
        set("INSERT INTO roots(id,path,label,role) VALUES('preview',?1,'Library','managed')", &[root]);
        set("INSERT INTO settings(key,value) VALUES('organization.managed_root',?1)", &[root]);
        for item in found["items"].as_array().unwrap() {
            let (id, target) = (item["resource_id"].as_str().unwrap(), item["target"].as_str().unwrap());
            set("UPDATE resources SET root_id='preview',relative_path=?2 WHERE id=?1", &[id, target]);
            let parent = library.join(target).parent().unwrap().to_path_buf();
            fs::create_dir_all(parent).unwrap();
        }
    }
    let (state, base) = (info::State::default(), Path::new(catalog).parent().unwrap());
    let started = Instant::now();
    let (mut rounds, mut written) = (0, 0);
    loop {
        let round = Instant::now();
        let out = info::update(&db, base, &state, || Some(())).expect("the files are written");
        rounds += 1;
        written += out.written;
        if !out.more {
            eprintln!("last round {:?}, pictures missing: {}", round.elapsed(), out.waiting);
            break;
        }
    }
    eprintln!("{written} files in {rounds} rounds and {:?}", started.elapsed());
}
