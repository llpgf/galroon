//! Which source the collection prefers for each metadata field. A person's own text and a work's own choice always
//! come first, and a source without a value for a work gives way to the usual order.
use crate::{
    db::Db,
    metadata::{non_empty, resolve_field, synthesize_providers, validate, FIELDS, PROVIDERS},
    ApiError, App,
};
use axum::{extract::State, http::HeaderMap, Json};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
type R<T> = Result<T, String>;
/// Field to source. A field that is not here keeps the usual order.
pub type Defaults = BTreeMap<String, String>;
const KEY: &str = "metadata_defaults";
const SAMPLES: usize = 12;
fn sql<T>(r: rusqlite::Result<T>) -> R<T> {
    r.map_err(|e| e.to_string())
}
pub fn read(c: &Connection) -> R<Defaults> {
    let raw: Option<String> =
        sql(c.query_row("SELECT value FROM settings WHERE key=?1", [KEY], |r| r.get(0)).optional())?;
    Ok(raw.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}
fn check(defaults: &Defaults) -> R<()> {
    for (field, source) in defaults {
        if !FIELDS.contains(&field.as_str()) || !PROVIDERS.contains(&source.as_str()) {
            return Err("Unknown metadata field or source".into());
        }
    }
    Ok(())
}

struct Row {
    id: String,
    vndb_id: Option<String>,
    baseline: Value,
    overrides: Value,
    /// The values shown now, in the order of [`FIELDS`].
    shown: Vec<String>,
}
fn row(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    let parsed = |raw: String| serde_json::from_str(&raw).unwrap_or(Value::Null);
    Ok(Row {
        id: r.get(0)?,
        vndb_id: r.get(1)?,
        baseline: parsed(r.get(2)?),
        overrides: parsed(r.get(3)?),
        shown: (0..FIELDS.len()).map(|i| r.get(4 + i)).collect::<rusqlite::Result<_>>()?,
    })
}
fn select(more: &str) -> String {
    format!(
        "SELECT id,vndb_id,source_json,overrides,{} FROM works WHERE merged_into IS NULL{more}",
        FIELDS.join(",")
    )
}
fn shows(shown: &str, value: &Value) -> bool {
    match value {
        Value::String(s) => s == shown,
        list => serde_json::from_str::<Value>(shown).is_ok_and(|now| now == *list),
    }
}
struct Change {
    field: &'static str,
    before: String,
    after: String,
}
/// What a work shows differently once `old` becomes `new`. With both the same it is what still has to follow the
/// preference, such as a work matched since.
///
/// Only a value that the preference decides is touched: everything else on a work stays exactly as it is.
fn changes(c: &Connection, work: &Row, old: &Defaults, new: &Defaults) -> Vec<Change> {
    let (providers, _) = synthesize_providers(c, &work.id, work.vndb_id.as_deref(), &work.baseline);
    let of = |defaults: &Defaults, field: &str| {
        let value = &providers[defaults.get(field)?.as_str()][field];
        non_empty(value).then(|| value.clone())
    };
    let mut found = Vec::new();
    for (field, before) in FIELDS.into_iter().zip(&work.shown) {
        let own = work.baseline["_preferences"][field].as_str().is_some_and(|p| p != "auto");
        if own || work.overrides.get(field).is_some() {
            continue;
        }
        let after = match (of(new, field), of(old, field)) {
            (Some(value), _) => value,
            // The old preference put this value here, so without it the usual order decides again.
            (None, Some(value)) if shows(before, &value) => {
                match resolve_field(field, "auto", None, &providers, &work.baseline, &work.overrides) {
                    Some(value) => value.clone(),
                    None => continue,
                }
            }
            _ => continue,
        };
        if !shows(before, &after) && validate(field, &after).is_ok() {
            let after = after.as_str().map(str::to_owned).unwrap_or_else(|| after.to_string());
            found.push(Change { field, before: before.clone(), after });
        }
    }
    found
}
fn preview(c: &Connection, new: &Defaults) -> R<Value> {
    let old = read(c)?;
    let (mut works, mut fields, mut samples) = (0, BTreeMap::<&str, i64>::new(), Vec::new());
    let mut s = sql(c.prepare(&select(" ORDER BY title,id")))?;
    for work in sql(s.query_map([], row))? {
        let work = sql(work)?;
        let found = changes(c, &work, &old, new);
        works += usize::from(!found.is_empty());
        for change in &found {
            *fields.entry(change.field).or_default() += 1;
        }
        // One example of a work says more than eight fields of the same one.
        if let Some(change) = found.first().filter(|_| samples.len() < SAMPLES) {
            samples.push(json!({"id":work.id,"title":work.shown[0],"field":change.field,"before":change.before,"after":change.after}));
        }
    }
    Ok(json!({"works":works,"fields":fields,"samples":samples}))
}
/// Writes the changes of the given works, or of all. Returns how many works changed.
fn write(c: &Connection, ids: Option<&[String]>, old: &Defaults, new: &Defaults) -> R<usize> {
    let ids = ids.map(|ids| json!(ids).to_string());
    let mut s = sql(c.prepare(&select(" AND (?1 IS NULL OR id IN (SELECT value FROM json_each(?1)))")))?;
    let rows = sql(sql(s.query_map([ids], row))?.collect::<rusqlite::Result<Vec<_>>>())?;
    let mut changed = 0;
    for work in rows {
        let found = changes(c, &work, old, new);
        if found.is_empty() {
            continue;
        }
        for change in &found {
            sql(c.execute(
                &format!("UPDATE works SET {}=?2 WHERE id=?1", change.field),
                params![work.id, change.after],
            ))?;
        }
        sql(c.execute("UPDATE works SET revision=revision+1 WHERE id=?1", [&work.id]))?;
        changed += 1;
    }
    Ok(changed)
}
fn save(db: &Db, new: &Defaults) -> R<usize> {
    let mut c = db.lock().map_err(|e| e.to_string())?;
    let tx = sql(c.transaction())?;
    let old = read(&tx)?;
    let changed = write(&tx, None, &old, new)?;
    sql(tx.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![KEY, json!(new).to_string()],
    ))?;
    sql(tx.commit())?;
    Ok(changed)
}
/// Lets works added or linked since follow the preference. Every place that adds a work writes the one source it
/// has, so this is the only place that has to know. Looking costs no writer; only works that change take it.
pub fn settle(db: &Db) -> R<usize> {
    let ids = {
        let c = db.read();
        let defaults = read(&c)?;
        if defaults.is_empty() {
            return Ok(0);
        }
        let mut s = sql(c.prepare(&select("")))?;
        let mut ids = Vec::new();
        for work in sql(s.query_map([], row))? {
            let work = sql(work)?;
            if !changes(&c, &work, &defaults, &defaults).is_empty() {
                ids.push(work.id);
            }
        }
        ids
    };
    if ids.is_empty() {
        return Ok(0);
    }
    let mut c = db.lock().map_err(|e| e.to_string())?;
    let tx = sql(c.transaction())?;
    let defaults = read(&tx)?;
    let changed = write(&tx, Some(&ids), &defaults, &defaults)?;
    sql(tx.commit())?;
    Ok(changed)
}

#[derive(Deserialize)]
pub struct Choice {
    defaults: Defaults,
}
pub async fn current(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>, ApiError> {
    crate::blocking_read(&a, &h, |c| Ok(Json(json!({"defaults":read(c)?})))).await
}
pub async fn preview_choice(
    State(a): State<App>,
    h: HeaderMap,
    Json(v): Json<Choice>,
) -> Result<Json<Value>, ApiError> {
    check(&v.defaults)?;
    crate::blocking_read(&a, &h, move |c| Ok(Json(preview(c, &v.defaults)?))).await
}
pub async fn choose(
    State(a): State<App>,
    h: HeaderMap,
    Json(v): Json<Choice>,
) -> Result<Json<Value>, ApiError> {
    crate::access::authenticate(&a, &h)?;
    check(&v.defaults)?;
    crate::off_thread(move || {
        let works = save(&a.db, &v.defaults)?;
        Ok(Json(json!({"defaults":v.defaults,"works":works})))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::LockExt;
    fn collection() -> (tempfile::TempDir, Db) {
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("state")).unwrap();
        let both = json!({"title":"V","description":"From VNDB","tags":["a"],"_providers":{
            "vndb":{"title":"V","description":"From VNDB","tags":["a"]},
            "bangumi":{"title":"B","description":"From Bangumi","tags":[]}}});
        let mut own = both.clone();
        own["_preferences"] = json!({"title":"vndb"});
        let c = app.db.lock_or_recover();
        for (id, source, overrides) in [
            ("both", &both, json!({})),
            ("own", &own, json!({"description":"Mine"})),
            ("one", &json!({"title":"V","_providers":{"vndb":{"title":"V"}}}), json!({})),
        ] {
            let description = overrides["description"].as_str().unwrap_or("From VNDB");
            c.execute("INSERT INTO works(id,title,original_title,description,tags,notes,source_json,overrides) VALUES(?1,'V','Original',?2,'[ \"a\" ]','Note',?3,?4)", params![id, description, source.to_string(), overrides.to_string()]).unwrap();
        }
        drop(c);
        (t, app.db)
    }
    fn choice(pairs: &[(&str, &str)]) -> Defaults {
        pairs.iter().map(|(f, p)| (f.to_string(), p.to_string())).collect()
    }
    fn all(db: &Db) -> Vec<String> {
        let c = db.lock_or_recover();
        let mut s = c.prepare("SELECT id||'|'||title||'|'||description||'|'||tags||'|'||notes||'|'||revision FROM works ORDER BY id").unwrap();
        let rows = s.query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap();
        rows
    }
    #[test]
    fn a_preference_changes_only_what_nobody_decided_and_can_be_taken_back() {
        let (_t, db) = collection();
        let before = all(&db);
        let wanted = choice(&[("title", "bangumi"), ("description", "bangumi"), ("tags", "bangumi")]);
        let shown = preview(&db.read(), &wanted).unwrap();
        assert_eq!(shown["works"], 1);
        assert_eq!(shown["fields"], json!({"title":1,"description":1}));
        assert_eq!(shown["samples"][0]["before"], "V");
        assert_eq!(all(&db), before);
        assert_eq!(save(&db, &wanted).unwrap(), 1);
        // Bangumi has no tags for it, so they stay. A work's own choice, own text or only source stay too.
        assert_eq!(
            all(&db),
            [
                "both|B|From Bangumi|[ \"a\" ]|Note|2",
                "one|V|From VNDB|[ \"a\" ]|Note|1",
                "own|V|Mine|[ \"a\" ]|Note|1"
            ]
        );
        assert_eq!(settle(&db).unwrap(), 0);
        assert_eq!(preview(&db.read(), &wanted).unwrap()["works"], 0);
        // Back to the usual order.
        assert_eq!(preview(&db.read(), &choice(&[])).unwrap()["works"], 1);
        assert_eq!(save(&db, &choice(&[])).unwrap(), 1);
        assert!(all(&db)[0].starts_with("both|V|From VNDB|"));
    }
    #[test]
    fn works_linked_later_follow_and_so_does_every_other_save() {
        let (_t, db) = collection();
        save(&db, &choice(&[("title", "bangumi")])).unwrap();
        {
            let c = db.lock_or_recover();
            c.execute("INSERT INTO bangumi_links(work_id,subject_id) VALUES('one',7)", []).unwrap();
            c.execute(
                "INSERT INTO bangumi_remote(subject_id,status,subject) VALUES(7,0,?1)",
                [json!({"id":7,"name":"原","name_cn":"中"}).to_string()],
            )
            .unwrap();
        }
        assert_eq!(settle(&db).unwrap(), 1);
        assert!(all(&db)[1].starts_with("one|中|"));
        // Saving something else about the work resolves the title the same way.
        crate::metadata::apply(&db, "one", 2, &json!({"description":"New"}), &[], None).unwrap();
        assert!(all(&db)[1].starts_with("one|中|New|"));
        assert_eq!(crate::metadata::snapshot(&db, "one").unwrap()["defaults"], json!({"title":"bangumi"}));
        // A title typed by hand wins from then on.
        crate::metadata::apply(&db, "one", 3, &json!({"title":"Mine"}), &[], None).unwrap();
        assert_eq!(settle(&db).unwrap(), 0);
        assert!(all(&db)[1].starts_with("one|Mine|"));
    }
    #[test]
    fn unknown_fields_and_sources_are_refused() {
        assert!(check(&choice(&[("notes", "vndb")])).is_err());
        assert!(check(&choice(&[("title", "manual")])).is_err());
        assert!(check(&choice(&[("title", "steam")])).is_ok());
    }
}
