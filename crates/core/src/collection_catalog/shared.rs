//! The one collection index that all requests of a Core share.
use super::{
    changes::{ChangeLog, Changes},
    index::Index,
    Roots,
};
use crate::{ApiError, LockExt};
use rusqlite::Connection;
use std::sync::{Arc, Mutex};

/// The latest index plus the one before it, for requests whose snapshot began just before an edit.
const KEPT: usize = 2;

#[derive(Default)]
pub(crate) struct SharedIndex {
    changes: Arc<ChangeLog>,
    /// Oldest first.
    recent: Mutex<Vec<Entry>>,
    /// Held while an index is made, so requests that need the same one wait for it instead of repeating it.
    making: Mutex<()>,
    #[cfg(test)]
    pub(super) made: Made,
}
/// How often each way of making an index was used.
#[cfg(test)]
#[derive(Default)]
pub(super) struct Made {
    pub full: std::sync::atomic::AtomicUsize,
    pub refreshed: std::sync::atomic::AtomicUsize,
}
#[derive(Clone)]
struct Entry {
    at: Moment,
    roots: Roots,
    index: Arc<Index>,
}
/// Both counters are part of the catalog, so equal moments of one catalog mean equal content.
#[derive(Clone, Copy, PartialEq)]
struct Moment {
    /// Moves with every change that could matter to anyone, including scans that only touch a file again.
    revision: i64,
    /// Moves with changes that alter which works a query finds.
    collection_revision: i64,
}
impl Moment {
    fn read(c: &Connection) -> rusqlite::Result<Self> {
        c.prepare_cached("SELECT revision,collection_revision FROM smart_catalog_state WHERE singleton=1")?
            .query_row([], |r| Ok(Self { revision: r.get(0)?, collection_revision: r.get(1)? }))
    }
}
impl SharedIndex {
    /// Must be called for the writer connection before anything is read through this index.
    pub(crate) fn watch(&self, writer: &Connection) -> rusqlite::Result<()> {
        self.changes.watch(writer)
    }
    /// The index for the snapshot that `c` reads. `c` must be inside a transaction.
    pub(super) fn get(
        &self,
        c: &Connection,
        roots: &Roots,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Arc<Index>, ApiError> {
        let at = Moment::read(c)?;
        if let Some(index) = self.find(at, roots) {
            return Ok(index);
        }
        let _making = self.making.lock_or_recover();
        if let Some(index) = self.find(at, roots) {
            return Ok(index);
        }
        super::check(cancelled)?;
        let latest = self.recent.lock_or_recover().last().cloned();
        let next = match &latest {
            Some(latest) if latest.roots == *roots && latest.at.revision < at.revision => {
                self.advance(latest, c, at, cancelled)?
            }
            _ => None,
        };
        let index = match next {
            Some(index) => index,
            None => {
                #[cfg(test)]
                self.made.full.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                Arc::new(Index::build(c, roots, cancelled)?)
            }
        };
        // A snapshot from before the latest index is served but not kept.
        if latest.is_none_or(|latest| latest.at.revision <= at.revision) {
            let mut recent = self.recent.lock_or_recover();
            if recent.len() == KEPT {
                recent.remove(0);
            }
            recent.push(Entry { at, roots: roots.clone(), index: index.clone() });
            self.changes.forget_before(at.revision);
        }
        Ok(index)
    }
    fn find(&self, at: Moment, roots: &Roots) -> Option<Arc<Index>> {
        let recent = self.recent.lock_or_recover();
        recent.iter().rev().find(|e| e.at == at && e.roots == *roots).map(|e| e.index.clone())
    }
    /// Derive the index from an earlier one, or None when that is not known to be exact.
    fn advance(
        &self,
        from: &Entry,
        c: &Connection,
        at: Moment,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Option<Arc<Index>>, ApiError> {
        match self.changes.since(from.at.revision) {
            Changes::Everything => Ok(None),
            Changes::Works(works) if works.is_empty() => Ok(Some(from.index.clone())),
            Changes::Works(works) => {
                let index = from.index.refresh(c, &from.roots, &works, cancelled)?;
                #[cfg(test)]
                self.made.refreshed.fetch_add(index.is_some().into(), std::sync::atomic::Ordering::SeqCst);
                Ok(index.map(Arc::new))
            }
            // Something the index does not depend on, such as a scan that saw a file again. If the
            // collection itself moved without a report, do not trust the log.
            Changes::Unreported if from.at.collection_revision == at.collection_revision => {
                Ok(Some(from.index.clone()))
            }
            Changes::Unreported => Ok(None),
        }
    }
}
