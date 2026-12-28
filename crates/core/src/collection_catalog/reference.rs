//! The collection as it was computed before the index existed: every work read, parsed and compared again for
//! each query. Slow and direct, it is the definition that the indexed answers are tested against.
use super::*;
use crate::collection_query::{self as filter, Entry};

/// The identities a query finds, in order, and the facts about the whole collection.
pub(super) fn answer(c: &Connection, roots: &Roots, q: &Query) -> Result<(Vec<String>, Value), ApiError> {
    let labels = collator(&q.locale, false, false)?;
    let entries = read_entries(c, roots, &|| false)?;
    let total = entries.len();
    let mut facets: BTreeMap<&str, BTreeMap<String, String>> =
        ["studio", "year", "language", "tag"].into_iter().map(|k| (k, BTreeMap::new())).collect();
    let mut tag_counts = BTreeMap::<String, usize>::new();
    let mut studio_counts = BTreeMap::<String, usize>::new();
    let mut year_counts = BTreeMap::<String, usize>::new();
    let mut language_counts = BTreeMap::<String, usize>::new();
    let mut availability_counts = BTreeMap::<String, usize>::new();
    let mut rating_counts = BTreeMap::<String, usize>::new();
    let mut favorites = 0usize;
    let mut statuses = BTreeMap::<String, usize>::new();
    for e in &entries {
        *statuses.entry(e.status.clone()).or_default() += 1;
        if !e.studio.is_empty() {
            *studio_counts.entry(format!("value:{}", filter::normalized(&e.studio))).or_default() += 1;
        }
        // Composition counts for the statistics page cover the whole collection, like tag_counts.
        if !e.year.is_empty() {
            *year_counts.entry(format!("value:{}", e.year)).or_default() += 1;
        }
        for language in &e.languages {
            *language_counts.entry(format!("value:{}", filter::normalized(language))).or_default() += 1;
        }
        for state in &e.states {
            *availability_counts.entry(state.clone()).or_default() += 1;
        }
        if let Some(rating) = e.rating.filter(|r| *r > 0) {
            *rating_counts.entry(((rating + 5) / 10).clamp(1, 10).to_string()).or_default() += 1;
        }
        if e.favorite {
            favorites += 1;
        }
        for (key, values) in [
            ("studio", if e.studio.is_empty() { vec![] } else { vec![e.studio.as_str()] }),
            ("year", if e.year.is_empty() { vec![] } else { vec![e.year.as_str()] }),
            ("language", e.languages.iter().map(String::as_str).collect()),
            ("tag", e.tags.iter().map(String::as_str).collect()),
        ] {
            for value in values {
                facets
                    .get_mut(key)
                    .unwrap()
                    .entry(format!("value:{}", filter::normalized(value)))
                    .or_insert_with(|| value.to_owned());
            }
        }
        for tag in e
            .tags
            .iter()
            .map(|t| format!("value:{}", filter::normalized(t)))
            .chain(e.custom_tags.iter().cloned())
            .collect::<BTreeSet<_>>()
        {
            *tag_counts.entry(tag).or_default() += 1;
        }
    }
    let mut options = serde_json::Map::new();
    for (key, values) in facets {
        let mut values = values.into_iter().collect::<Vec<_>>();
        values.sort_by(|a, b| {
            if key == "year" {
                b.0.cmp(&a.0)
            } else {
                labels.compare(&a.1, &b.1).then(a.0.cmp(&b.0))
            }
        });
        options.insert(
            key.into(),
            json!(values
                .into_iter()
                .map(|(value, label)| json!({"value":value,"label":label}))
                .collect::<Vec<_>>()),
        );
    }
    let visible = sorted(&entries, q)?;
    let filtered = visible.len();
    statuses.insert("all".into(), total);
    let ids = visible.iter().map(|e| e.id.clone()).collect();
    let (mut kind_counts, mut added_counts) = (BTreeMap::new(), BTreeMap::new());
    for e in &entries {
        for kind in &e.kinds {
            *kind_counts.entry(kind.clone()).or_insert(0) += 1;
        }
        let month = e.added_at.map_or("unknown".into(), |at| filter::month(at, q.utc_offset));
        *added_counts.entry(month).or_insert(0) += 1;
    }
    let shown = visible.iter().map(|e| filter::heading(&q.sort, e.added_at, &e.released, q.utc_offset));
    let headings =
        shown.collect::<Option<Vec<_>>>().filter(|_| filter::heading(&q.sort, None, "", 0).is_some());
    let headings = headings.map(|all| {
        let runs = all.chunk_by(|a, b| a == b).map(|run| json!([run[0], run.len()]));
        runs.collect::<Vec<_>>()
    });
    Ok((
        ids,
        json!({"total":total,"filtered":filtered,"options":options,"tag_counts":tag_counts,"studio_counts":studio_counts,"year_counts":year_counts,"language_counts":language_counts,"availability_counts":availability_counts,"kind_counts":kind_counts,"added_counts":added_counts,"headings":headings,"rating_counts":rating_counts,"favorite_count":favorites,"status_counts":statuses}),
    ))
}
fn read_entries(c: &Connection, roots: &Roots, cancelled: &dyn Fn() -> bool) -> Result<Vec<Entry>, ApiError> {
    // O(collection) compact metadata only: descriptions, notes and full resource/release payloads stay out.
    let mut statement=c.prepare("SELECT id,title,original_title,developer,released,tags,status,favorite,aliases,rowid,personal_rating,status_since,added_at FROM works w WHERE merged_into IS NULL AND NOT EXISTS(SELECT 1 FROM bangumi_links b WHERE b.work_id=w.id AND b.hidden=1) AND NOT EXISTS(SELECT 1 FROM vndb_sync_links b WHERE b.work_id=w.id AND b.hidden=1) ORDER BY title")?;
    let mut entries = statement
        .query_map([], |r| {
            let title: String = r.get(1)?;
            let original: String = r.get(2)?;
            let studio: String = r.get(3)?;
            let released: String = r.get(4)?;
            let tags = filter::tag_names(
                &serde_json::from_str::<Value>(&r.get::<_, String>(5)?).unwrap_or_default(),
            );
            let aliases = serde_json::from_str::<Vec<String>>(&r.get::<_, String>(8)?).unwrap_or_default();
            let search = filter::fold(
                &[vec![title.clone(), original.clone(), studio.clone()], aliases, tags.clone()]
                    .concat()
                    .join(" "),
            );
            let (year, released) = parse_released(&released);
            Ok(Entry {
                id: r.get(0)?,
                title,
                original,
                studio: studio.trim().to_owned(),
                year,
                released,
                status_since: r.get(11)?,
                added_at: r.get(12)?,
                tags,
                status: r.get(6)?,
                favorite: r.get::<_, i64>(7)? == 1,
                search,
                added: r.get(9)?,
                rating: r.get(10)?,
                ..Default::default()
            })
        })?
        .map(|row| {
            check(cancelled)?;
            row.map_err(ApiError::from)
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    let index = entries.iter().enumerate().map(|(i, e)| (e.id.clone(), i)).collect::<BTreeMap<_, _>>();
    let mut statement =
        c.prepare("SELECT w.work_id,e.languages FROM work_releases w JOIN releases e ON e.id=w.release_id")?;
    for pair in statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        check(cancelled)?;
        let (id, raw) = pair?;
        if let Some(i) = index.get(&id) {
            for lang in serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default() {
                let lang = filter::normalized(&lang);
                if !lang.is_empty() {
                    entries[*i].languages.insert(lang);
                }
            }
        }
    }
    // Match legacy resources: only groups containing indexed files are exposed to the collection.
    let mut statement=c.prepare("SELECT b.work_id,r.root_id,count(f.id),sum(f.availability='missing'),sum(f.availability='unverified'),sum(f.availability NOT IN ('present','missing','unverified')) FROM resource_bindings b JOIN resources r ON r.id=b.resource_id JOIN roots rt ON rt.id=r.root_id JOIN resource_files rf ON rf.resource_id=r.id JOIN files f ON f.id=rf.file_id GROUP BY b.work_id,r.id")?;
    for row in statement.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, i64>(5)?,
        ))
    })? {
        check(cancelled)?;
        let (id, root, count, missing, unverified, unknown) = row?;
        if let Some(i) = index.get(&id) {
            let states = &mut entries[*i].states;
            match roots.get(&root) {
                Some(false) => {
                    states.insert("offline".into());
                }
                None => {
                    states.insert("unknown".into());
                }
                _ => {}
            }
            if missing > 0 {
                states.insert("missing".into());
            }
            if unverified > 0 {
                states.insert("unverified".into());
            }
            if count == 0 || unknown > 0 {
                states.insert("unknown".into());
            } else if roots.get(&root) == Some(&true) && missing == 0 && unverified == 0 {
                states.insert("available".into());
            }
        }
    }
    for e in &mut entries {
        if e.states.is_empty() {
            e.states.insert("no_resources".into());
        } else {
            e.states.insert("has_resources".into());
        }
    }
    let mut statement=c.prepare("SELECT DISTINCT work_id,role FROM resource_bindings b JOIN resource_files f ON f.resource_id=b.resource_id")?;
    for row in statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (id, role) = row?;
        if let Some(i) = index.get(&id) {
            entries[*i].kinds.insert(role);
        }
    }
    let mut statement=c.prepare("SELECT work_id FROM resource_bindings GROUP BY work_id HAVING min(role IN ('extra','soundtrack','drama','save'))=1")?;
    for id in statement.query_map([], |r| r.get::<_, String>(0))? {
        check(cancelled)?;
        if let Some(i) = index.get(&id?) {
            entries[*i].bonus_only = true;
        }
    }
    let mut statement=c.prepare("WITH RECURSIVE members(tag,id) AS (SELECT tw.tag_id,tw.work_id FROM custom_tag_works tw JOIN custom_tags t ON t.id=tw.tag_id WHERE t.deleted=0 UNION SELECT m.tag,w.merged_into FROM members m JOIN works w ON w.id=m.id WHERE w.merged_into IS NOT NULL) SELECT DISTINCT m.tag,w.id FROM members m JOIN works w ON w.id=m.id WHERE w.merged_into IS NULL")?;
    for row in statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        check(cancelled)?;
        let (tag, id) = row?;
        if let Some(i) = index.get(&id) {
            entries[*i].custom_tags.insert(format!("custom:{tag}"));
        }
    }
    Ok(entries)
}
fn sorted<'a>(entries: &'a [Entry], q: &Query) -> Result<Vec<&'a Entry>, ApiError> {
    let order = collator(&q.locale, true, true)?;
    let folded_query = filter::fold(&q.query);
    let mut visible = entries.iter().filter(|e| filter::matches(e, q, &folded_query)).collect::<Vec<_>>();
    visible.sort_by(|a, b| {
        let primary = match q.sort.as_str() {
            "added" => b.added.cmp(&a.added),
            // Newest first; works without a date go last. Partial dates sort as strings ("2004" after "2004-04-28").
            "newest" | "released" => {
                a.released.is_empty().cmp(&b.released.is_empty()).then_with(|| b.released.cmp(&a.released))
            }
            // Oldest first; works without a date still go last.
            "oldest" => {
                a.released.is_empty().cmp(&b.released.is_empty()).then_with(|| a.released.cmp(&b.released))
            }
            // Most recent first status first; works with no recorded date follow in the order they joined the collection.
            "status_changed" => a
                .status_since
                .is_none()
                .cmp(&b.status_since.is_none())
                .then_with(|| b.status_since.cmp(&a.status_since))
                .then_with(|| b.added.cmp(&a.added)),
            // Highest personal rating first; unrated works follow.
            "rating" => a
                .rating
                .filter(|r| *r > 0)
                .is_none()
                .cmp(&b.rating.filter(|r| *r > 0).is_none())
                .then_with(|| b.rating.cmp(&a.rating)),
            _ => std::cmp::Ordering::Equal,
        };
        primary
            .then_with(|| order.compare(a.title(&q.title_mode), b.title(&q.title_mode)))
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(visible)
}
