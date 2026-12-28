//! Play status and favourite of several works in one step, with what is needed to take it back.
//!
//! The answer carries what each changed work had before, and an undo sends that back. So nothing has to be stored,
//! and a work that somebody changed in the meantime keeps the newer change.
use crate::{ApiError, App, Result};
use axum::{extract::State, http::HeaderMap, Json};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
type R<T> = std::result::Result<T, ApiError>;

const MAX_WORKS: usize = 10_000;
pub(crate) const STATUSES: [&str; 6] = ["none", "backlog", "playing", "completed", "on_hold", "dropped"];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Batch {
    work_ids: BTreeSet<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    favorite: Option<bool>,
}
/// A work as it was, and the revision it has had since.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Before {
    id: String,
    revision: i64,
    status: String,
    favorite: bool,
    /// It had a status before, so the day of its first one stays.
    dated: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Undo {
    works: Vec<Before>,
}
fn known(status: &str) -> R<()> {
    if STATUSES.contains(&status) {
        Ok(())
    } else {
        Err(ApiError(crate::say::STATUS_UNKNOWN.into()))
    }
}
fn count(works: usize) -> R<()> {
    if works == 0 {
        return Err(ApiError(crate::say::SELECT_WORKS.into()));
    }
    if works > MAX_WORKS {
        return Err(ApiError(crate::say::TAG_TOO_MANY_WORKS.into()));
    }
    Ok(())
}
/// The same columns and the same note of the person's own choice that a change of one work leaves.
fn save(c: &Connection, id: &str, status: &str, favorite: bool) -> rusqlite::Result<i64> {
    c.prepare_cached("UPDATE works SET status=?2,favorite=?3,revision=revision+1,overrides=json_patch(overrides,?4) WHERE id=?1 RETURNING revision")?
        .query_row(params![id, status, favorite, json!({"status":status,"favorite":favorite}).to_string()], |r| r.get(0))
}
fn change(c: &Connection, input: &Batch) -> R<Value> {
    count(input.work_ids.len())?;
    if let Some(status) = &input.status {
        known(status)?;
    }
    let mut changed = Vec::new();
    for id in &input.work_ids {
        let found = c
            .prepare_cached("SELECT revision,status,favorite,status_since IS NOT NULL FROM works WHERE id=?1 AND merged_into IS NULL")?
            .query_row([id], |r| {
                Ok(Before { id: id.clone(), revision: r.get(0)?, status: r.get(1)?, favorite: r.get(2)?, dated: r.get(3)? })
            })
            .optional()?;
        // One that is gone by now has nothing to change.
        let Some(mut before) = found else { continue };
        let status = input.status.as_deref().unwrap_or(&before.status);
        let favorite = input.favorite.unwrap_or(before.favorite);
        if status != before.status || favorite != before.favorite {
            before.revision = save(c, id, status, favorite)?;
            changed.push(before);
        }
    }
    Ok(json!({"changed":changed}))
}
fn take_back(c: &Connection, input: &Undo) -> R<Value> {
    count(input.works.len())?;
    let mut restored = 0;
    for before in &input.works {
        known(&before.status)?;
        let untouched: bool = c
            .prepare_cached(
                "SELECT EXISTS(SELECT 1 FROM works WHERE id=?1 AND revision=?2 AND merged_into IS NULL)",
            )?
            .query_row(params![before.id, before.revision], |r| r.get(0))?;
        if !untouched {
            continue;
        }
        save(c, &before.id, &before.status, before.favorite)?;
        if !before.dated {
            c.prepare_cached("UPDATE works SET status_since=NULL WHERE id=?1 AND status='none'")?
                .execute([&before.id])?;
        }
        restored += 1;
    }
    Ok(json!({"restored":restored,"kept":input.works.len()-restored}))
}
pub async fn batch(State(a): State<App>, h: HeaderMap, Json(input): Json<Batch>) -> Result<Value> {
    crate::auth(&a, &h)?;
    crate::tag_batches::write(a, move |c| change(c, &input)).await
}
pub async fn undo(State(a): State<App>, h: HeaderMap, Json(input): Json<Undo>) -> Result<Value> {
    crate::auth(&a, &h)?;
    crate::tag_batches::write(a, move |c| take_back(c, &input)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn row(c: &Connection, id: &str) -> (String, bool, i64, bool) {
        c.query_row(
            "SELECT status,favorite,revision,status_since IS NOT NULL FROM works WHERE id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    }
    fn batch(ids: &[&str], status: Option<&str>, favorite: Option<bool>) -> Batch {
        Batch {
            work_ids: ids.iter().map(|id| (*id).into()).collect(),
            status: status.map(Into::into),
            favorite,
        }
    }
    fn changed(result: &Value) -> Vec<Before> {
        serde_json::from_value(result["changed"].clone()).unwrap()
    }
    #[test]
    fn several_works_change_at_once_and_go_back_to_what_each_of_them_had() {
        let t = tempfile::tempdir().unwrap();
        let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
        let c = db.lock().unwrap();
        c.execute_batch("INSERT INTO works(id,title,original_title,status,favorite) VALUES('a','A','A','none',0),('b','B','B','playing',1),('c','C','C','completed',0),('m','M','M','none',0); UPDATE works SET merged_into='a' WHERE id='m';").unwrap();
        let (a, b, untouched) = (row(&c, "a"), row(&c, "b"), row(&c, "c"));

        let done = changed(
            &change(&c, &batch(&["a", "b", "c", "m", "gone"], Some("completed"), None)).ok().unwrap(),
        );
        assert_eq!(done.iter().map(|w| w.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(row(&c, "a"), ("completed".into(), false, a.2 + 1, true));
        assert_eq!(row(&c, "b"), ("completed".into(), true, b.2 + 1, true));
        assert_eq!(row(&c, "c"), untouched, "nothing to change, so nobody else's edit is disturbed");
        let own: String =
            c.query_row("SELECT overrides->>'status' FROM works WHERE id='a'", [], |r| r.get(0)).unwrap();
        assert_eq!(own, "completed");

        // `b` was changed again: that is newer than what is taken back.
        c.execute("UPDATE works SET status='dropped',revision=revision+1 WHERE id='b'", []).unwrap();
        assert_eq!(
            take_back(&c, &Undo { works: done.clone() }).ok().unwrap(),
            json!({"restored":1,"kept":1})
        );
        assert_eq!(row(&c, "a"), ("none".into(), false, a.2 + 2, false));
        assert_eq!(row(&c, "b").0, "dropped");
        assert_eq!(take_back(&c, &Undo { works: done }).ok().unwrap(), json!({"restored":0,"kept":2}));

        let hearts = changed(&change(&c, &batch(&["a", "b"], None, Some(true))).ok().unwrap());
        assert_eq!(hearts.len(), 1);
        assert!(row(&c, "a").1);
    }
    #[test]
    fn a_wrong_request_changes_nothing() {
        let t = tempfile::tempdir().unwrap();
        let db = crate::db::open(&t.path().join("library.sqlite")).unwrap();
        let c = db.lock().unwrap();
        c.execute_batch("INSERT INTO works(id,title,original_title,status) VALUES('a','A','A','none');")
            .unwrap();
        assert!(change(&c, &batch(&[], Some("playing"), None)).is_err());
        assert!(change(&c, &batch(&["a"], Some("finished"), None)).is_err());
        assert_eq!(changed(&change(&c, &batch(&["a"], None, None)).ok().unwrap()), []);
        let before =
            Before { id: "a".into(), revision: 1, status: "?".into(), favorite: false, dated: false };
        assert!(take_back(&c, &Undo { works: vec![before] }).is_err());
        assert_eq!(row(&c, "a").0, "none");
    }
}
