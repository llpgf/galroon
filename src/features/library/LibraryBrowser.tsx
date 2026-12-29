import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  CheckSquare,
  Gift,
  Grid2X2,
  Grid3X3,
  HardDrive,
  Heart,
  LayoutList,
  ListPlus,
  Minus,
  MoreHorizontal,
  Plus,
  Rows3,
  SearchX,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { lazyPanel } from '../../app/lazyPanel';
import { useStored } from '../../core/storage';
import { type Work } from '../../core/api';
import { coreText } from '../../core/coreText';
import { useCollectionPage, type CollectionPage } from '../../core/useCollectionPage';
import { Button, IconButton } from '../../ui/Button';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { useGlide, useSettle } from '../../ui/motion';
import { PageBar } from '../../ui/PageBar';
import { Segmented } from '../../ui/Segmented';
import { StatusLabel } from '../../ui/Status';
import { originalName, useTerms } from '../../ui/terms';
import { AddToList } from '../lists/AddToList';
import { isComplete } from '../lists/smartLists';
import { LIST_LIMIT, useListScope } from '../lists/useListScope';
import { ROLES } from '../organize/resourceKinds';
import { CollectionSearch } from './CollectionSearch';
import { FacetPanel } from './FacetPanel';
import { filterRules } from './filterRules';
import {
  emptyFilters,
  filtersToSend,
  includedTags,
  normalized,
  titleFor,
  withKind,
  withTag,
  type Filters,
} from './library';
import { grouped, monthName } from './groups';
import {
  GROUPS_KEY,
  PAGE_SIZE_KEY,
  PAGE_SIZE_OPTIONS,
  SORT_KEY,
  SORT_OPTIONS,
  VIEW_KEY,
  isGrouped,
  parseGroups,
  parsePageSize,
  parseSort,
  parseView,
  type CollectionPageSize,
  type CollectionSort,
} from './libraryPrefs';
import { RemoveWorks } from './RemoveWorks';
import { SelectionBar } from './SelectionBar';
import { TagFilter } from './TagFilter';
import { TagSheet } from './TagSheet';
import type { Progress } from './useProgressBatch';
import { useSelection } from './useSelection';
import { WorkCard, type WorkCardActions } from './WorkCard';

const SmartListDrawer = lazyPanel(() => import('../lists/SmartListDrawer').then(m => m.SmartListDrawer));

const STATUS_SEGMENTS = ['all', 'playing', 'backlog', 'completed', 'on_hold', 'dropped', 'none'] as const;
const SORT_LABELS: Record<CollectionSort, string> = {
  added: 'sortAdded',
  title: 'sortTitle',
  newest: 'sortNewest',
  oldest: 'sortOldest',
  status_changed: 'sortStatusChanged',
  rating: 'sortRating',
};
const INFINITE_CHUNK = 100;
const FACETS = ['studio', 'year', 'language', 'availability'] as const;

/** What the children of a row need beside each other, however wide the row is now. */
function needed(row: HTMLElement) {
  const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
  return [...row.children].reduce((sum, item) => {
    const { marginLeft, marginRight } = getComputedStyle(item);
    return (
      sum +
      (item as HTMLElement).offsetWidth +
      (parseFloat(marginLeft) || 0) +
      (parseFloat(marginRight) || 0) +
      gap
    );
  }, 0);
}
/** Puts the bar on two rows when its two halves do not fit beside each other: that depends on language and counts. */
function useRows() {
  const bar = useRef<HTMLDivElement>(null);
  const measure = useCallback(() => {
    const [tabs, end] = (bar.current?.children || []) as unknown as HTMLElement[];
    if (!bar.current || !tabs || !end || !bar.current.offsetWidth) return;
    // Measured as one row, as two rows space things differently.
    bar.current.removeAttribute('data-rows');
    bar.current.toggleAttribute('data-rows', needed(tabs) + needed(end) > bar.current.clientWidth);
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar.current!);
    return () => observer.disconnect();
  }, [measure]);
  return bar;
}

/** The collection: covers first, one line of controls, and every filter that is on spelled out as a chip. */
export function LibraryBrowser({
  active = true,
  seed = null,
  generation,
  query,
  setQuery,
  status,
  setStatus,
  safe,
  canWrite,
  canTag = false,
  onProgress,
  canRemove = false,
  canMatchAll = false,
  byFiles = false,
  onAdd,
  onSource,
  onManageTags,
  onListed,
  onSelect,
  onFiles,
  onStatus,
  titleMode,
  setTitleMode,
}: {
  active?: boolean;
  seed?: { filters: Filters; at: number } | null;
  generation: number;
  query: string;
  setQuery: (s: string) => void;
  status: string;
  setStatus: (s: string) => void;
  safe: boolean;
  canWrite: boolean;
  /** Core can change several tags on several works at once. */
  canTag?: boolean;
  /** Status or favourite of all these works in one step. Missing when Core is too old for it. */
  /** Core can take works without files out of the collection. */
  canRemove?: boolean;
  onProgress?: (ids: string[], patch: Progress) => void;
  /** Core can look for works with every one of several tags. */
  canMatchAll?: boolean;
  /** Core knows the kinds of files a work has and when it was added. */
  byFiles?: boolean;
  onAdd: () => void;
  onSource?: () => void;
  onManageTags: () => void;
  /** A smart list was made from the filters. */
  onListed: (id: string) => void;
  onSelect: (w: Work) => void;
  titleMode: 'display' | 'original';
  setTitleMode: (s: 'display' | 'original') => void;
} & Pick<WorkCardActions, 'onFiles' | 'onStatus'>) {
  const { t, i18n } = useTranslation();
  const [viewMode, chooseView] = useStored(VIEW_KEY, parseView),
    [sort, chooseSort] = useStored(SORT_KEY, parseSort),
    [pageSize, choosePageSize] = useStored(PAGE_SIZE_KEY, parsePageSize),
    [groups, chooseGroups] = useStored(GROUPS_KEY, parseGroups);
  const [filters, setFilters] = useState<Filters>(seed?.filters || emptyFilters),
    [facetsOpen, setFacetsOpen] = useState(false),
    [saving, setSaving] = useState(false),
    [removing, setRemoving] = useState(false);
  const [tagging, setTagging] = useState(false);
  // A seed from elsewhere (statistics, a tag, home) replaces the filters once per request.
  const seeded = useRef(seed);
  useEffect(() => {
    if (!seed || seeded.current === seed) return;
    seeded.current = seed;
    setFilters(seed.filters);
  }, [seed]);

  const infinite = pageSize === 'infinite',
    limit = infinite ? INFINITE_CHUNK : Number(pageSize);
  const request = {
    filters: filtersToSend(filters, canMatchAll),
    query,
    status,
    sort,
    titleMode,
    locale: i18n.language,
    ...(byFiles && { utcOffset: -new Date().getTimezoneOffset() }),
  };
  const catalog = useCollectionPage(request, generation, limit, infinite),
    result = catalog.data,
    metadata = result || catalog.metadata;
  const total = metadata?.total,
    filtered = result?.filtered || 0,
    works = result?.items || [];
  // The covers of the last answer stay, faded and out of reach, until the next one is in: they are no answer to it.
  const previous = useRef<CollectionPage | null>(null);
  useEffect(() => {
    if (result) previous.current = result;
  }, [result]);
  const waiting = catalog.loading && !result && !!previous.current?.items.length,
    page = waiting ? previous.current : result,
    shown = page?.items || [];
  // Under one heading alone it says nothing, and the works of an older Core come without.
  const headings = groups === 'on' && page?.headings && page.headings.length > 1 ? page.headings : null;
  const sections = headings
    ? grouped(shown, headings, page!.offset)
    : [{ key: '', count: 0, at: 0, items: shown }];
  const selection = useSelection(works.map(work => work.id));
  const selected = useMemo(() => [...selection.ids], [selection.ids]);

  // Choosing something new starts at the top; coming back to the page keeps the place it had.
  const viewKey = JSON.stringify([request, pageSize, catalog.pageIndex, catalog.restarted]);
  const shownKey = useRef(viewKey);
  useEffect(() => {
    if (shownKey.current === viewKey) return;
    shownKey.current = viewKey;
    if (active) window.scrollTo(0, 0);
  }, [viewKey, active]);

  const grid = useSettle<HTMLDivElement>(viewMode + shown.map(work => work.id).join());
  const bar = useRows();
  const tabs = useGlide<HTMLDivElement>('[aria-checked="true"]', status);
  const sentinel = useLoadMore(
    infinite && !!result?.next && !catalog.loading && !catalog.loadingMore && !catalog.error,
    () => catalog.loadMore?.(),
    works.length,
  );

  const terms = useTerms();
  const options = metadata?.options || { studio: [], year: [], language: [], tag: [] };
  const tags = useMemo(() => {
    const counts = metadata?.tag_counts || {};
    const count = (option: { value: string; label: string }) => ({
      ...option,
      count: counts[option.value] || 0,
    });
    return [
      ...(metadata?.custom_tags || []).map(tag => count({ value: 'custom:' + tag.id, label: tag.name })),
      ...(metadata?.options.tag || [])
        .map(option => {
          const label = terms.tag(option.label);
          return { ...count(option), label, original: originalName(label, option.label) };
        })
        .sort((a, b) => b.count - a.count),
    ];
  }, [metadata, terms]);
  // A tag from elsewhere is a moment ahead of its name.
  const tagLabel = (tag: string) =>
    tags.find(option => option.value === tag)?.label || (tag.startsWith('custom:') ? '…' : tag);
  const facetLabel = (key: (typeof FACETS)[number]) =>
    key === 'availability'
      ? t('availability_' + filters[key])
      : options[key].find(option => option.value === filters[key])?.label || t('unknown');
  // A tag that was deleted or merged on its own page can't be asked for any more.
  const existing = result?.custom_tags;
  useEffect(() => {
    if (!existing) return;
    const gone = (tag: string) =>
      tag.startsWith('custom:') && !existing.some(own => tag === 'custom:' + own.id);
    setFilters(old =>
      old.tags?.some(gone) ? old.tags.filter(gone).reduce((next, tag) => withTag(next, tag, null), old) : old,
    );
  }, [existing]);
  const favorites = !!filters.favorites || status === 'favorite';
  // While the next answer is on its way, these are still the headings of the last sort.
  const heading = (key: string) =>
    key.includes('-')
      ? monthName(key, i18n.language)
      : key
        ? t('yearHeading', { year: key })
        : t(sort === 'added' ? 'addedUnknown' : 'releaseUnknown');
  const chips: {
    key: string;
    label: string;
    excluded?: boolean;
    onInvert?: () => void;
    remove: () => void;
  }[] = [
    ...FACETS.filter(key => filters[key]).map(key => ({
      key,
      label: facetLabel(key),
      remove: () => setFilters(previous => ({ ...previous, [key]: '' })),
    })),
    ...(filters.tags || []).map(tag => {
      const excluded = !!filters.excludedTags?.includes(tag);
      return {
        key: 'tag:' + tag,
        label: tagLabel(tag),
        excluded,
        onInvert: () => setFilters(previous => withTag(previous, tag, excluded ? 'in' : 'out')),
        remove: () => setFilters(previous => withTag(previous, tag, null)),
      };
    }),
    ...ROLES.filter(kind => filters.kinds?.includes(kind) || filters.withoutKinds?.includes(kind)).map(
      kind => {
        const excluded = !!filters.withoutKinds?.includes(kind);
        return {
          key: 'kind:' + kind,
          label: t('role_' + kind),
          excluded,
          onInvert: () => setFilters(previous => withKind(previous, kind, excluded ? 'in' : 'out')),
          remove: () => setFilters(previous => withKind(previous, kind, null)),
        };
      },
    ),
    ...(filters.added
      ? [
          {
            key: 'added',
            label: t('addedIn', {
              month:
                filters.added === 'unknown' ? t('addedUnknown') : monthName(filters.added, i18n.language),
            }),
            remove: () => setFilters(previous => ({ ...previous, added: '' })),
          },
        ]
      : []),
  ];
  const filtering = !!query || status !== 'all' || favorites || !!filters.hideBonusOnly || chips.length > 0;
  const clear = () => {
    setFilters(emptyFilters);
    setQuery('');
    setStatus('all');
  };
  const rules = filterRules({ filters, status, query, sort }, (kind, value) => {
    if (kind === 'tags') return tagLabel(value);
    if (kind === 'kinds') return t('role_' + value);
    if (kind === 'withoutKinds') return t('filterWithout', { tag: t('role_' + value) });
    if (kind === 'added') return chips.find(chip => chip.key === 'added')!.label;
    if (kind === 'withoutTag') return t('filterWithout', { tag: tagLabel(value) });
    if (kind === 'favorites') return t('favorite');
    if (kind === 'status') return t(value);
    if (kind === 'hideBonusOnly') return t('hideBonusOnly');
    if (kind === 'query') return t('filterSearch', { query: value });
    if (kind === 'year' && value !== 'unknown') return facetLabel(kind);
    return kind === 'studio' || kind === 'year' || kind === 'language' || kind === 'availability'
      ? t('filterFacet', { facet: t('facet_' + kind), value: facetLabel(kind) })
      : value;
  });
  const listable = isComplete(rules.definition.rule);
  const onStudio = (_: Work, studio: string) => {
    const exact = options.studio.find(option => normalized(option.label) === normalized(studio));
    if (exact) setFilters(previous => ({ ...previous, studio: exact.value }));
    else setQuery(studio);
  };
  const toList = useListScope(JSON.stringify([request, generation, selected]));
  const scope = (ids?: string[]) => {
    if (result) void toList.open(request, result.view_token, ids);
  };
  const selectAll = async () => {
    const found = result && (await toList.ask(request, result.view_token));
    if (found) selection.add(found.map(member => member.work_key.slice('local:'.length)));
  };
  const titleOf = (id: string) => {
    const work = works.find(item => item.id === id);
    return work && titleFor(work, titleMode);
  };
  const { leave, last } = selection;
  const leaveSelection = useCallback(() => {
    leave();
    // The bar goes away under the keyboard; it carries on at the work touched last.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body && last.current)
        document
          .querySelector<HTMLElement>(`[data-work-id="${CSS.escape(last.current)}"] .work-card-open`)
          ?.focus({ preventScroll: true });
    });
  }, [leave, last]);
  // The bar comes before all the covers, too far to walk back to with Tab, so what it does has keys of its own.
  const usable = selected.length > 0 && selected.length <= LIST_LIMIT;
  const keys = useRef<Record<string, (() => void) | false>>({});
  keys.current = {
    escape: leaveSelection,
    t: usable && canTag && (() => setTagging(true)),
    s:
      usable &&
      !!onProgress &&
      (() => document.querySelector<HTMLElement>('.selection-progress > button')?.click()),
    delete: usable && canRemove && (() => setRemoving(true)),
    l: usable && !toList.busy && (() => scope(selected)),
  };
  useEffect(() => {
    if (!active || !selection.active) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey)
        return;
      const run = keys.current[event.key.toLowerCase()];
      if (!run) return;
      // An open sheet or a field with text in it is what Escape is for.
      if (document.querySelector('dialog[open]')) return;
      if (event.target instanceof Element && event.target.matches('input, select, textarea')) return;
      event.preventDefault();
      run();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [active, selection.active]);
  const pages = Math.max(1, Math.ceil(filtered / limit));

  return (
    <>
      <PageBar
        title={t('myCollection')}
        detail={
          total === undefined
            ? undefined
            : filtering && result
              ? t('filteredWorks', { count: filtered, total })
              : t('homeTotal', { count: total })
        }
        actions={
          canWrite && (
            <Button icon={<Plus size={16} />} onClick={onAdd}>
              {t('addWork')}
            </Button>
          )
        }
      >
        <CollectionSearch query={query} onChange={setQuery} />
      </PageBar>
      <div className="library-tools">
        <div className="library-controls">
          <div ref={bar} className="library-bar" inert={selection.active}>
            <div ref={tabs} className="status-tabs" role="radiogroup" aria-label={t('focusStatus')}>
              {STATUS_SEGMENTS.map(value => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={status === value}
                  onClick={() => setStatus(value)}
                >
                  {value === 'all' ? t('allStatuses') : <StatusLabel status={value} />}
                  <small>{value === 'all' ? (total ?? '') : (metadata?.status_counts[value] ?? 0)}</small>
                </button>
              ))}
            </div>
            <div className="library-bar-end">
              <button
                type="button"
                className="btn btn-quiet btn-m filter-toggle"
                aria-expanded={facetsOpen}
                aria-controls="library-facets"
                onClick={() => setFacetsOpen(!facetsOpen)}
              >
                <SlidersHorizontal size={16} />
                {t('focus')}
                {chips.length > 0 && <span className="count-badge">{chips.length}</span>}
              </button>
              <IconButton
                label={t('favorite')}
                className="favorite-toggle"
                aria-pressed={favorites}
                onClick={() => {
                  setFilters(previous => ({ ...previous, favorites: !favorites }));
                  if (status === 'favorite') setStatus('all');
                }}
              >
                <Heart size={17} fill={favorites ? 'currentColor' : 'none'} />
              </IconButton>
              <TagFilter tags={tags} filters={filters} setFilters={setFilters} onManage={onManageTags} />
              <label className="select-quiet">
                <ArrowDownWideNarrow size={15} aria-hidden="true" />
                <select
                  aria-label={t('sortWorks')}
                  value={sort}
                  onChange={e => chooseSort(e.target.value as CollectionSort)}
                >
                  {SORT_OPTIONS.map(value => (
                    <option key={value} value={value}>
                      {t(SORT_LABELS[value])}
                    </option>
                  ))}
                </select>
              </label>
              <Segmented
                label={t('collectionView')}
                value={viewMode}
                onChange={chooseView}
                options={[
                  { value: 'compact', label: <Grid3X3 size={16} />, title: t('view_compact') },
                  { value: 'posters', label: <Grid2X2 size={16} />, title: t('view_posters') },
                  { value: 'details', label: <LayoutList size={16} />, title: t('view_details') },
                ]}
              />
              <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />}>
                {close => (
                  <>
                    <MenuItem
                      icon={<Gift size={16} />}
                      checked={!!filters.hideBonusOnly}
                      onSelect={() =>
                        setFilters(previous => ({ ...previous, hideBonusOnly: !previous.hideBonusOnly }))
                      }
                    >
                      {t('hideBonusOnly')}
                    </MenuItem>
                    {byFiles && isGrouped(sort) && (
                      <MenuItem
                        icon={<Rows3 size={16} />}
                        checked={groups === 'on'}
                        onSelect={() => chooseGroups(groups === 'on' ? 'off' : 'on')}
                      >
                        {t(sort === 'added' ? 'groupByMonth' : 'groupByYear')}
                      </MenuItem>
                    )}
                    {canWrite && (
                      <>
                        <MenuItem
                          icon={<CheckSquare size={16} />}
                          onSelect={() => {
                            close();
                            selection.start();
                          }}
                        >
                          {t('listSelectWorks')}
                        </MenuItem>
                        <MenuItem
                          icon={<ListPlus size={16} />}
                          disabled={toList.busy || !filtered || filtered > LIST_LIMIT}
                          onSelect={() => {
                            close();
                            scope();
                          }}
                        >
                          {t('listAddFiltered')}
                        </MenuItem>
                        <MenuItem
                          icon={<Sparkles size={16} />}
                          disabled={!listable}
                          onSelect={() => {
                            close();
                            setSaving(true);
                          }}
                        >
                          {t('filterSave')}
                        </MenuItem>
                      </>
                    )}
                    <hr />
                    <label className="menu-field">
                      {t('titleDisplay')}
                      <select
                        value={titleMode}
                        onChange={e => setTitleMode(e.target.value as 'display' | 'original')}
                      >
                        <option value="display">{t('displayTitle')}</option>
                        <option value="original">{t('originalTitleChoice')}</option>
                      </select>
                    </label>
                    <label className="menu-field">
                      {t('pageSizeLabel')}
                      <select
                        value={pageSize}
                        onChange={e => choosePageSize(e.target.value as CollectionPageSize)}
                      >
                        {PAGE_SIZE_OPTIONS.map(value => (
                          <option key={value} value={value}>
                            {value === 'infinite'
                              ? t('pageSizeInfinite')
                              : t('pageSizeCount', { count: Number(value) })}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
              </Popover>
            </div>
          </div>
          {selection.active && (
            <SelectionBar
              count={selected.length}
              limit={LIST_LIMIT}
              all={filtered}
              busy={toList.busy || !result}
              onTags={canTag ? () => setTagging(true) : undefined}
              onProgress={onProgress && (patch => onProgress(selected, patch))}
              onRemove={canRemove ? () => setRemoving(true) : undefined}
              onList={() => scope(selected)}
              onAll={() => void selectAll()}
              onClear={selection.clear}
              onLeave={leaveSelection}
            />
          )}
        </div>
        {(chips.length > 0 || (filtering && (filters.hideBonusOnly || !!query))) && (
          <div className="filter-chips" role="group" aria-label={t('focus')}>
            {chips.map(chip => (
              <span key={chip.key} className="chip" data-excluded={chip.excluded || undefined}>
                {chip.onInvert ? (
                  <button
                    type="button"
                    aria-label={t(chip.excluded ? 'includeTag' : 'excludeTag', { tag: chip.label })}
                    title={t(chip.excluded ? 'includeTag' : 'excludeTag', { tag: chip.label })}
                    onClick={chip.onInvert}
                  >
                    {chip.excluded ? (
                      <Minus size={13} aria-hidden="true" />
                    ) : (
                      <Plus size={13} aria-hidden="true" />
                    )}
                    {chip.label}
                  </button>
                ) : (
                  <span>{chip.label}</span>
                )}
                <button
                  type="button"
                  aria-label={t('removeFocus', { label: chip.label })}
                  onClick={chip.remove}
                >
                  <X size={13} />
                </button>
              </span>
            ))}
            {canMatchAll && includedTags(filters).length > 1 && (
              <Segmented
                label={t('tagsMatch')}
                className="tags-match"
                value={filters.allTags ? 'all' : 'any'}
                onChange={value => setFilters(previous => ({ ...previous, allTags: value === 'all' }))}
                options={[
                  { value: 'any', label: t('tagsMatchAny') },
                  { value: 'all', label: t('tagsMatchAll') },
                ]}
              />
            )}
            <Button variant="link" size="s" onClick={clear}>
              {t('clearFilters')}
            </Button>
            {canWrite && (
              <Button
                variant="link"
                size="s"
                icon={<Sparkles size={14} />}
                disabled={!listable}
                title={listable ? undefined : t('filterSaveNothing')}
                onClick={() => setSaving(true)}
              >
                {t('filterSave')}
              </Button>
            )}
          </div>
        )}
        {facetsOpen && (
          <FacetPanel
            filters={filters}
            setFilters={setFilters}
            options={options}
            tags={tags}
            counts={{
              studio: metadata?.studio_counts,
              year: metadata?.year_counts,
              language: metadata?.language_counts,
              availability: metadata?.availability_counts,
              kind: metadata?.kind_counts,
              added: metadata?.added_counts,
            }}
            onManageTags={onManageTags}
          />
        )}
      </div>
      <div className="page library-page">
        {toList.error && <Notice tone="danger">{toList.error}</Notice>}
        {selected.length > LIST_LIMIT && <Notice tone="warn">{t('listScopeTooLarge')}</Notice>}
        {catalog.restarted && <Notice>{t('collectionRestarted')}</Notice>}
        {catalog.error && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={catalog.reload}>
                {t('retry')}
              </Button>
            }
          >
            {coreText(t, catalog.error)}
          </Notice>
        )}
        {catalog.loading && !result && !waiting ? (
          <div className={'work-grid view-' + viewMode} aria-busy="true">
            <Skeleton className="skeleton-cover" count={18} />
          </div>
        ) : !result && !waiting ? null : result && total === 0 ? (
          <EmptyState
            icon={<HardDrive size={28} />}
            title={t('emptyTitle')}
            action={
              onSource && (
                <Button variant="primary" size="l" onClick={onSource}>
                  {t('addSource')}
                </Button>
              )
            }
          >
            {t('emptyBody')}
          </EmptyState>
        ) : result && filtered === 0 ? (
          <EmptyState
            icon={<SearchX size={28} />}
            title={t('noResults')}
            action={<Button onClick={clear}>{t('clearFilters')}</Button>}
          >
            {t('noFilteredWorks')}
          </EmptyState>
        ) : (
          <div
            ref={grid}
            className={'work-grid view-' + viewMode}
            data-selecting={selection.active || undefined}
            aria-busy={waiting || undefined}
            aria-hidden={waiting || undefined}
            inert={waiting}
          >
            {/* One flat row of children: a card keeps its place in the page when it moves under another heading. */}
            {sections.flatMap(section => [
              headings && (
                <h2 key={'at-' + section.at} className="grid-heading">
                  {heading(section.key)}
                  <small>{section.count}</small>
                </h2>
              ),
              ...section.items.map(work => (
                <WorkCard
                  key={work.id}
                  work={work}
                  safe={safe}
                  titleMode={titleMode}
                  detailed={viewMode === 'details'}
                  selected={selection.active ? selection.ids.has(work.id) : undefined}
                  onSelect={canWrite ? range => selection.pick(work.id, range) : undefined}
                  onOpen={onSelect}
                  onFiles={onFiles}
                  onStatus={onStatus}
                  onStudio={onStudio}
                />
              )),
            ])}
          </div>
        )}
        {!infinite && pages > 1 && (
          <nav className="pager" aria-label={t('collectionPages')}>
            <Button disabled={catalog.loading || catalog.pageIndex === 0} onClick={catalog.previous}>
              {t('previousPage')}
            </Button>
            <span>{t('pageOf', { page: catalog.pageIndex + 1, pages })}</span>
            <Button disabled={catalog.loading || !result?.next} onClick={catalog.next}>
              {t('nextPage')}
            </Button>
          </nav>
        )}
        {infinite && result && filtered > 0 && (
          <div ref={sentinel} className="pager">
            {result.next ? (
              <Button variant="quiet" loading={catalog.loadingMore} onClick={() => catalog.loadMore?.()}>
                {t('loadMoreWorks', { shown: works.length, total: filtered })}
              </Button>
            ) : (
              filtered > 30 && <span>{t('shownAllWorks', { count: filtered })}</span>
            )}
          </div>
        )}
      </div>
      {toList.members && <AddToList members={toList.members} onClose={toList.close} />}
      {removing && (
        <RemoveWorks
          ids={selected}
          title={selected.length === 1 ? titleOf(selected[0]) : undefined}
          onClose={() => setRemoving(false)}
          onRemoved={gone => {
            setRemoving(false);
            if (gone.length === selected.length) leaveSelection();
            else selection.drop(gone);
          }}
        />
      )}
      {tagging && (
        <TagSheet
          workIds={selected}
          title={selected.length === 1 ? titleOf(selected[0]) : undefined}
          vndbTags={options.tag.flatMap(option => [terms.tag(option.label), option.label])}
          onClose={() => setTagging(false)}
        />
      )}
      {saving && (
        <SmartListDrawer
          start={{
            name: rules.kept.join(t('listSeparator')).slice(0, 80),
            definition: rules.definition,
            dropped: rules.dropped,
          }}
          onClose={() => setSaving(false)}
          onSaved={(id: string) => {
            setSaving(false);
            onListed(id);
          }}
        />
      )}
    </>
  );
}

/** Calls `load` when the returned element comes near the bottom of the screen. */
function useLoadMore(ready: boolean, load: () => void, count: number) {
  const target = useRef<HTMLDivElement>(null),
    latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    if (!ready || !target.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) latest.current();
      },
      { rootMargin: '1200px 0px' },
    );
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [ready, count]);
  return target;
}
