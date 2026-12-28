//! Which works changed since the collection index was built.
//!
//! The writer connection carries temporary triggers that report every change the index depends on. They
//! live only in memory on that connection, so the catalog file and its schema are untouched. A report
//! carries the catalog revision at the time of the change. Reports from a transaction that is rolled back
//! stay in the log; they only cause a work to be read again.
use crate::LockExt;
use rusqlite::{functions::FunctionFlags, Connection};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

const REPORT: &str = "collection_index_changed";
/// Past this many changed works, reading everything again costs about the same.
const MAX_WORKS: usize = 500;

#[derive(Default)]
pub(crate) struct ChangeLog(Mutex<Reports>);
#[derive(Default)]
struct Reports {
    /// The latest revision at which each work was reported.
    works: HashMap<String, i64>,
    /// The latest change that cannot be tied to particular works.
    everything: Option<i64>,
    /// The latest change that is known not to alter any indexed work.
    harmless: Option<i64>,
    /// Reports from before this revision have been dropped.
    kept_from: i64,
}
#[derive(Debug, PartialEq)]
pub(super) enum Changes {
    /// No report at all, so an index revision that moved anyway cannot be explained.
    Unreported,
    /// Exactly these works may differ. Empty when the changes are known to be irrelevant.
    Works(Vec<String>),
    Everything,
}
impl ChangeLog {
    fn report(&self, revision: i64, work: Option<&str>) {
        let mut log = self.0.lock_or_recover();
        match work {
            Some("") => log.harmless = Some(revision),
            Some(id) if log.works.len() < MAX_WORKS || log.works.contains_key(id) => {
                log.works.insert(id.to_owned(), revision);
            }
            _ => {
                log.works.clear();
                log.everything = Some(revision);
            }
        }
    }
    /// Changes committed after a snapshot at `revision`. A report may be stamped with the revision before
    /// or after its own change, so the bound is inclusive: at worst a work is read once more.
    pub(super) fn since(&self, revision: i64) -> Changes {
        let log = self.0.lock_or_recover();
        if revision < log.kept_from || log.everything.is_some_and(|at| at >= revision) {
            return Changes::Everything;
        }
        let works =
            log.works.iter().filter(|(_, at)| **at >= revision).map(|(id, _)| id.clone()).collect::<Vec<_>>();
        if works.is_empty() && log.harmless.is_none_or(|at| at < revision) {
            Changes::Unreported
        } else {
            Changes::Works(works)
        }
    }
    /// Drop reports that an index at `revision` already includes.
    pub(super) fn forget_before(&self, revision: i64) {
        let mut log = self.0.lock_or_recover();
        log.kept_from = log.kept_from.max(revision);
        let kept_from = log.kept_from;
        log.works.retain(|_, at| *at >= kept_from);
        log.everything = log.everything.filter(|at| *at >= kept_from);
        log.harmless = log.harmless.filter(|at| *at >= kept_from);
    }
    /// Start reporting changes made through the writer connection.
    pub(super) fn watch(self: &Arc<Self>, writer: &Connection) -> rusqlite::Result<()> {
        let log = self.clone();
        writer.create_scalar_function(REPORT, 2, FunctionFlags::SQLITE_UTF8, move |context| {
            log.report(context.get(0)?, context.get_raw(1).as_str_or_null()?);
            Ok(rusqlite::types::Null)
        })?;
        for (number, (event, reports)) in triggers().into_iter().enumerate() {
            writer.execute_batch(&format!(
                "CREATE TEMP TRIGGER collection_index_{number} AFTER {event} BEGIN {reports} END;"
            ))?;
        }
        Ok(())
    }
}

fn report(work: &str) -> String {
    format!("SELECT {REPORT}((SELECT revision FROM smart_catalog_state),{work});")
}
fn report_from(work: &str, source: &str) -> String {
    format!("SELECT {REPORT}((SELECT revision FROM smart_catalog_state),{work}) FROM {source};")
}
fn differs(columns: &[&str]) -> String {
    columns.iter().map(|c| format!("OLD.{c} IS NOT NEW.{c}")).collect::<Vec<_>>().join(" OR ")
}
/// Every table that moves the collection revision (see smart_updates::migrate) plus the works columns that
/// only the index uses. Each event reports the works whose entry it can alter, or `''` for none.
fn triggers() -> Vec<(String, String)> {
    let (none, everything) = (report("''"), report("NULL"));
    let own = differs(&[
        "title",
        "original_title",
        "developer",
        "released",
        "tags",
        "status",
        "favorite",
        "aliases",
        "personal_rating",
    ]);
    let mut all = vec![
        ("INSERT ON works".to_owned(), report("NEW.id")),
        ("DELETE ON works".into(), report("OLD.id")),
        (format!("UPDATE ON works WHEN {own}"), report("NEW.id")),
        // Not named in a condition: a WHEN clause would tie the column to this trigger in ALTER TABLE.
        ("UPDATE OF status_since,added_at ON works".into(), report("NEW.id")),
        // A merged work passes its custom tags on, so both the old and the new target change.
        (
            format!("UPDATE ON works WHEN {}", differs(&["id", "merged_into"])),
            ["OLD.id", "NEW.id", "coalesce(OLD.merged_into,'')", "coalesce(NEW.merged_into,'')"]
                .map(report)
                .concat(),
        ),
        // No index leads from a file to its resource, so a changed availability cannot be narrowed down.
        (format!("UPDATE ON files WHEN {}", differs(&["availability"])), everything),
        ("UPDATE OF root_digest ON smart_catalog_state".into(), none.clone()),
    ];
    for table in
        ["bangumi_links", "vndb_sync_links", "custom_tag_works", "work_releases", "resource_bindings"]
    {
        all.push((format!("INSERT ON {table}"), report("NEW.work_id")));
        all.push((format!("UPDATE ON {table}"), report("OLD.work_id") + &report("NEW.work_id")));
        all.push((format!("DELETE ON {table}"), report("OLD.work_id")));
    }
    for (table, key, members) in [
        ("custom_tags", "id", "custom_tag_works WHERE tag_id"),
        ("releases", "id", "work_releases WHERE release_id"),
        ("resources", "id", "resource_bindings WHERE resource_id"),
        ("resource_files", "resource_id", "resource_bindings WHERE resource_id"),
    ] {
        for (action, rows) in [("INSERT", &["NEW"][..]), ("UPDATE", &["OLD", "NEW"]), ("DELETE", &["OLD"])] {
            let condition = match (table, action) {
                ("custom_tags", "UPDATE") => format!("WHEN {}", differs(&["deleted"])),
                ("releases", "UPDATE") => format!("WHEN {}", differs(&["languages"])),
                ("resources", "UPDATE") => format!("WHEN {}", differs(&["root_id"])),
                _ => String::new(),
            };
            let works = rows.iter().map(|row| report_from("work_id", &format!("{members}={row}.{key}")));
            all.push((format!("{action} ON {table} {condition}"), works.collect()));
        }
    }
    // The rest of what moves the revision. New files and resources join a work through the tables above.
    for table in ["custom_tags", "releases", "resources", "resource_files", "roots"] {
        for action in ["INSERT", "UPDATE", "DELETE"] {
            all.push((format!("{action} ON {table}"), none.clone()));
        }
    }
    all.push(("INSERT ON files".into(), none.clone()));
    all.push((format!("UPDATE ON files WHEN {}", differs(&["root_id"])), none.clone()));
    all.push(("DELETE ON files".into(), none));
    all
}
