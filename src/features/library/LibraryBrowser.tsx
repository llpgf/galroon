import { useEffect, useMemo, useRef, useState } from 'react';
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
  SearchX,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStored } from '../../core/storage';
import { api, collectionStorageKey, type Work } from '../../core/api';
import { coreText } from '../../core/coreText';
import { useCollectionPage } from '../../core/useCollectionPage';
import { Button, IconButton } from '../../ui/Button';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { useGlide, useSettle } from '../../ui/motion';
import { PageBar } from '../../ui/PageBar';
import { Segmented } from '../../ui/Segmented';
import { StatusLabel } from '../../ui/Status';
import { AddToList, type ListMember } from '../lists/AddToList';
import { CollectionSearch } from './CollectionSearch';
import { FacetPanel } from './FacetPanel';
import { emptyFilters, normalized, type Filters } from './library';
import {
  PAGE_SIZE_KEY,
  PAGE_SIZE_OPTIONS,
  SORT_KEY,
  SORT_OPTIONS,
  VIEW_KEY,
  parsePageSize,
  parseSort,
  parseView,
  type CollectionPageSize,
  type CollectionSort,
} from './libraryPrefs';
import { TagDrawer } from './TagDrawer';
import { WorkCard, type WorkCardActions } from './WorkCard';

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
const LIST_LIMIT = 10000;
const FACETS = ['studio', 'year', 'language', 'availability'] as const;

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
  onAdd,
  onSource,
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
  onAdd: () => void;
  onSource: () => void;
  onSelect: (w: Work) => void;
  titleMode: 'display' | 'original';
  setTitleMode: (s: 'display' | 'original') => void;
} & Pick<WorkCardActions, 'onFiles' | 'onStatus'>) {
  const { t, i18n } = useTranslation();
  const storageKey = collectionStorageKey('search-history');
  const [viewMode, chooseView] = useStored(VIEW_KEY, parseView),
    [sort, chooseSort] = useStored(SORT_KEY, parseSort),
    [pageSize, choosePageSize] = useStored(PAGE_SIZE_KEY, parsePageSize);
  const [filters, setFilters] = useState<Filters>(seed?.filters || emptyFilters),
    [facetsOpen, setFacetsOpen] = useState(false),
    [managingTags, setManagingTags] = useState(false);
  const [selecting, setSelecting] = useState(false),
    [selected, setSelected] = useState<string[]>([]);
  // A seed from elsewhere (statistics, a tag, home) replaces the filters once per request.
  const seeded = useRef(seed);
  useEffect(() => {
    if (!seed || seeded.current === seed) return;
    seeded.current = seed;
    setFilters(seed.filters);
  }, [seed]);

  const infinite = pageSize === 'infinite',
    limit = infinite ? INFINITE_CHUNK : Number(pageSize);
  const request = { filters, query, status, sort, titleMode, locale: i18n.language };
  const catalog = useCollectionPage(request, generation, limit, infinite),
    result = catalog.data,
    metadata = result || catalog.metadata;
  const total = metadata?.total,
    filtered = result?.filtered || 0,
    works = result?.items || [];

  // Choosing something new starts at the top; coming back to the page keeps the place it had.
  const viewKey = JSON.stringify([request, pageSize, catalog.pageIndex, catalog.restarted]);
  const shownKey = useRef(viewKey);
  useEffect(() => {
    if (shownKey.current === viewKey) return;
    shownKey.current = viewKey;
    if (active) window.scrollTo(0, 0);
  }, [viewKey, active]);

  const grid = useSettle<HTMLDivElement>(viewMode + works.map(work => work.id).join());
  const tabs = useGlide<HTMLDivElement>('[aria-checked="true"]', status);
  const sentinel = useLoadMore(
    infinite && !!result?.next && !catalog.loading && !catalog.loadingMore && !catalog.error,
    () => catalog.loadMore?.(),
    works.length,
  );

  const options = metadata?.options || { studio: [], year: [], language: [], tag: [] };
  const customTags = useMemo(
    () => (metadata?.custom_tags || []).map(tag => ({ ...tag, work_ids: [] })),
    [metadata],
  );
  const tags = useMemo(() => {
    const counts = metadata?.tag_counts || {};
    const count = (option: { value: string; label: string }) => ({
      ...option,
      count: counts[option.value] || 0,
    });
    return [
      ...customTags.map(tag => count({ value: 'custom:' + tag.id, label: tag.name })),
      ...(metadata?.options.tag || []).map(count).sort((a, b) => b.count - a.count),
    ];
  }, [customTags, metadata]);
  const favorites = !!filters.favorites || status === 'favorite';
  const chips: {
    key: string;
    label: string;
    excluded?: boolean;
    onInvert?: () => void;
    remove: () => void;
  }[] = [
    ...FACETS.filter(key => filters[key]).map(key => ({
      key,
      label:
        key === 'availability'
          ? t('availability_' + filters[key])
          : options[key].find(o => o.value === filters[key])?.label || t('unknown'),
      remove: () => setFilters(previous => ({ ...previous, [key]: '' })),
    })),
    ...(filters.tags || []).map(tag => {
      const excluded = !!filters.excludedTags?.includes(tag);
      return {
        key: 'tag:' + tag,
        label: tags.find(o => o.value === tag)?.label || tag,
        excluded,
        onInvert: () =>
          setFilters(previous => ({
            ...previous,
            excludedTags: excluded
              ? previous.excludedTags?.filter(value => value !== tag)
              : [...(previous.excludedTags || []), tag],
          })),
        remove: () =>
          setFilters(previous => ({
            ...previous,
            tags: previous.tags?.filter(value => value !== tag),
            excludedTags: previous.excludedTags?.filter(value => value !== tag),
          })),
      };
    }),
  ];
  const filtering = !!query || status !== 'all' || favorites || !!filters.hideBonusOnly || chips.length > 0;
  const clear = () => {
    setFilters(emptyFilters);
    setQuery('');
    setStatus('all');
  };
  const onStudio = (_: Work, studio: string) => {
    const exact = options.studio.find(option => normalized(option.label) === normalized(studio));
    if (exact) setFilters(previous => ({ ...previous, studio: exact.value }));
    else setQuery(studio);
  };
  const toList = useListScope(JSON.stringify([request, generation, selected]));
  const scope = (ids?: string[]) => {
    if (result) void toList.open(request, result.view_token, ids);
  };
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
        <CollectionSearch query={query} onChange={setQuery} key={storageKey} storageKey={storageKey} />
      </PageBar>
      <div className="library-tools">
        <div className="library-bar">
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
                  {canWrite && (
                    <>
                      <MenuItem
                        icon={<CheckSquare size={16} />}
                        checked={selecting}
                        onSelect={() => {
                          setSelecting(!selecting);
                          setSelected([]);
                          close();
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
                    {chip.excluded && <Minus size={13} aria-hidden="true" />}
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
            <Button variant="link" size="s" onClick={clear}>
              {t('clearFilters')}
            </Button>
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
            }}
            onManageTags={canWrite ? () => setManagingTags(true) : undefined}
          />
        )}
      </div>
      <div className="page library-page">
        {toList.error && <Notice tone="danger">{toList.error}</Notice>}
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
        {catalog.loading && !result ? (
          <div className={'work-grid view-' + viewMode} aria-busy="true">
            <Skeleton className="skeleton-cover" count={18} />
          </div>
        ) : !result ? null : total === 0 ? (
          <EmptyState
            icon={<HardDrive size={28} />}
            title={t('emptyTitle')}
            action={
              canWrite && (
                <Button variant="primary" size="l" onClick={onSource}>
                  {t('addSource')}
                </Button>
              )
            }
          >
            {t('emptyBody')}
          </EmptyState>
        ) : filtered === 0 ? (
          <EmptyState
            icon={<SearchX size={28} />}
            title={t('noResults')}
            action={<Button onClick={clear}>{t('clearFilters')}</Button>}
          >
            {t('noFilteredWorks')}
          </EmptyState>
        ) : (
          <div ref={grid} className={'work-grid view-' + viewMode}>
            {works.map(work => (
              <WorkCard
                key={work.id}
                work={work}
                safe={safe}
                titleMode={titleMode}
                detailed={viewMode === 'details'}
                selected={selecting ? selected.includes(work.id) : undefined}
                onSelect={() =>
                  setSelected(old =>
                    old.includes(work.id) ? old.filter(id => id !== work.id) : [...old, work.id],
                  )
                }
                onOpen={onSelect}
                onFiles={onFiles}
                onStatus={onStatus}
                onStudio={onStudio}
              />
            ))}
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
      {selecting && (
        <div className="selection-dock" role="region" aria-label={t('listSelectWorks')}>
          <span role="status">{t('listScopeCount', { count: selected.length })}</span>
          <Button
            variant="primary"
            disabled={toList.busy || !selected.length || selected.length > LIST_LIMIT}
            onClick={() => scope(selected)}
          >
            {t('listAddSelected')}
          </Button>
          {selected.length > 0 && (
            <Button variant="quiet" onClick={() => setSelected([])}>
              {t('tagSelectNone')}
            </Button>
          )}
          <IconButton label={t('close')} onClick={() => setSelecting(false)}>
            <X size={17} />
          </IconButton>
        </div>
      )}
      {toList.members && <AddToList members={toList.members} onClose={toList.close} />}
      {managingTags && (
        <TagDrawer
          tags={customTags}
          vndbTags={options.tag.map(option => option.label)}
          safe={safe}
          onClose={() => setManagingTags(false)}
          onChanged={remaining => {
            catalog.reload();
            if (!remaining) return;
            const valid = new Set(remaining.map(id => 'custom:' + id));
            const keep = (tag: string) => !tag.startsWith('custom:') || valid.has(tag);
            setFilters(old => ({
              ...old,
              tags: old.tags?.filter(keep),
              excludedTags: old.excludedTags?.filter(keep),
            }));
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

/** Asks Core which works a selection or filter covers right now. An answer for an older view is dropped. */
function useListScope(viewKey: string) {
  const [members, setMembers] = useState<ListMember[] | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const epoch = useRef(0);
  useEffect(() => {
    setError('');
    return () => {
      epoch.current++;
    };
  }, [viewKey]);
  const open = async (query: unknown, viewToken: string, ids?: string[]) => {
    const mine = ++epoch.current;
    setBusy(true);
    setError('');
    try {
      const response = await api<{ members: ListMember[] }>('/collection/selection', {
        query,
        view_token: viewToken,
        ...(ids ? { ids } : {}),
      });
      if (mine === epoch.current) setMembers(response.members);
    } catch (e) {
      if (mine === epoch.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { members, busy, error, open, close: () => setMembers(null) };
}
