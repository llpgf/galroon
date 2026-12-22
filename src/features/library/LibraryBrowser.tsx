import { CachedImage } from '../../ui/CachedImage';
import { coreText } from '../../core/coreText';
import { AddToList, type ListMember } from '../lists/AddToList';
import { TagManager } from './TagManager';
import { plainDescription } from '../work/exploration';
import { CustomTagForm } from './CustomTagForm';
import { useCollectionPage } from '../../core/useCollectionPage';
import { api } from '../../core/api';
import { releaseMonth } from './search';
import { useEffect, useMemo, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BookOpen,
  Gift,
  Heart,
  Plus,
  ArrowUpRight,
  Tags,
  X,
  Minus,
  Grid2X2,
  GalleryVerticalEnd,
  List,
  SlidersHorizontal,
  MoreHorizontal,
  CheckSquare,
  ListPlus,
} from 'lucide-react';
import type { Work } from '../../core/api';
import { emptyFilters, titleFor, coverTone, tagNames, type Filters } from './library';
const STATUS_SEGMENTS = ['all', 'none', 'playing', 'backlog', 'completed', 'on_hold', 'dropped'] as const;
const SORT_OPTIONS = ['added', 'title', 'newest', 'oldest', 'status_changed', 'rating'] as const;
export type CollectionSort = (typeof SORT_OPTIONS)[number];
const PAGE_SIZE_OPTIONS = ['60', '100', '150', '200', 'infinite'] as const;
export type CollectionPageSize = (typeof PAGE_SIZE_OPTIONS)[number];
const SORT_KEY = 'galroon.collectionSort',
  PAGE_SIZE_KEY = 'galroon.collectionPageSize',
  INFINITE_CHUNK = 100;
export function savedCollectionSort(): CollectionSort {
  try {
    const saved = localStorage.getItem(SORT_KEY);
    return (SORT_OPTIONS as readonly string[]).includes(saved || '') ? (saved as CollectionSort) : 'added';
  } catch {
    return 'added';
  }
}
export function savedCollectionPageSize(): CollectionPageSize {
  try {
    const saved = localStorage.getItem(PAGE_SIZE_KEY);
    return (PAGE_SIZE_OPTIONS as readonly string[]).includes(saved || '')
      ? (saved as CollectionPageSize)
      : '60';
  } catch {
    return '60';
  }
}
/** A stable tint per work, so artless covers do not reshuffle colours between pages. */
export function LibraryBrowser({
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
  onStudio,
  titleMode,
  setTitleMode,
}: {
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
  onStudio: (w: Work, studio: string) => void;
  titleMode: 'display' | 'original';
  setTitleMode: (s: 'display' | 'original') => void;
}) {
  const [selecting, setSelecting] = useState(false),
    [selected, setSelected] = useState<string[]>([]);
  const [listScope, setListScope] = useState<ListMember[] | null>(null);
  const [viewMode, setViewMode] = useState<'compact' | 'posters' | 'details'>(() => {
    try {
      const saved = localStorage.getItem('galroon.collectionView');
      return saved === 'compact' || saved === 'details' ? saved : 'posters';
    } catch {
      return 'posters';
    }
  });
  const chooseView = (mode: 'compact' | 'posters' | 'details') => {
    setViewMode(mode);
    try {
      localStorage.setItem('galroon.collectionView', mode);
    } catch {
      /* The current view remains usable without storage. */
    }
  };
  const { t, i18n } = useTranslation();
  const [filters, setFilters] = useState<Filters>(emptyFilters),
    [sort, setSort] = useState<CollectionSort>(savedCollectionSort),
    [pageSize, setPageSize] = useState<CollectionPageSize>(savedCollectionPageSize),
    [tagQuery, setTagQuery] = useState(''),
    [focusOpen, setFocusOpen] = useState(false),
    [tagsOpen, setTagsOpen] = useState(false),
    [managingTags, setManagingTags] = useState(false),
    [creatingTag, setCreatingTag] = useState(false),
    [tagBusy, setTagBusy] = useState(false),
    [tagError, setTagError] = useState(''),
    [scopeBusy, setScopeBusy] = useState(false),
    [scopeError, setScopeError] = useState('');
  const chooseSort = (next: CollectionSort) => {
    setSort(next);
    try {
      localStorage.setItem(SORT_KEY, next);
    } catch {
      /* The current sort remains usable without storage. */
    }
  };
  const choosePageSize = (next: CollectionPageSize) => {
    setPageSize(next);
    try {
      localStorage.setItem(PAGE_SIZE_KEY, next);
    } catch {
      /* The current page size remains usable without storage. */
    }
  };
  const tagDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (tagsOpen) {
      tagDialog.current?.showModal();
      tagDialog.current?.querySelector('input')?.focus();
    } else tagDialog.current?.close();
  }, [tagsOpen]);
  const infinite = pageSize === 'infinite',
    limit = infinite ? INFINITE_CHUNK : Number(pageSize);
  const request = { filters, query, status, sort, titleMode, locale: i18n.language };
  const catalog = useCollectionPage(request, generation, limit, infinite),
    result = catalog.data,
    metadata = result || catalog.metadata;
  // Catalog refreshes keep the grid mounted; intentional view changes and stale cursors reset scroll.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [JSON.stringify(request), pageSize, catalog.pageIndex, catalog.restarted]);
  const customTags = useMemo(
    () => (metadata?.custom_tags || []).map(tag => ({ ...tag, work_ids: [] })),
    [metadata],
  );
  const tagCounts = new Map(Object.entries(metadata?.tag_counts || {}));
  const options = metadata?.options || { studio: [], year: [], language: [], tag: [] };
  const tagOptions = useMemo(
    () => [...customTags.map(tag => ({ value: 'custom:' + tag.id, label: tag.name })), ...options.tag],
    [customTags, options],
  );
  const total = metadata?.total,
    filtered = result?.filtered || 0;
  const pages = Math.max(1, Math.ceil(filtered / limit)),
    current = catalog.pageIndex,
    slice = result?.items || [];
  const sentinel = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<() => void>(() => {});
  loadMoreRef.current = () => catalog.loadMore?.();
  const canLoadMore =
    infinite && Boolean(result?.next) && !catalog.loading && !catalog.loadingMore && !catalog.error;
  useEffect(() => {
    if (!canLoadMore || typeof IntersectionObserver === 'undefined') return;
    const node = sentinel.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) loadMoreRef.current();
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canLoadMore, slice.length]);
  const clear = () => {
    setFilters(emptyFilters);
    setQuery('');
    setStatus('all');
  };
  // A seed from elsewhere (the statistics page) replaces the facet filters once per request.
  useEffect(() => {
    if (seed) setFilters(seed.filters);
  }, [seed]);
  const activeFilters =
    (status !== 'all' ? 1 : 0) +
    (['studio', 'year', 'language', 'availability'] as const).filter(key => filters[key]).length;
  const filtering = Boolean(
    query ||
      status !== 'all' ||
      Object.values(filters).some(value => (Array.isArray(value) ? value.length : Boolean(value))),
  );
  const moreMenu = useRef<HTMLDetailsElement>(null);
  const closeMore = () => {
    if (moreMenu.current) moreMenu.current.open = false;
  };
  const scopeEpoch = useRef(0);
  useEffect(() => {
    scopeEpoch.current++;
    setScopeError('');
  }, [JSON.stringify(request), generation, selected]);
  useEffect(
    () => () => {
      scopeEpoch.current++;
    },
    [],
  );
  async function openListScope(ids?: string[]) {
    if (!result || scopeBusy) return;
    const epoch = ++scopeEpoch.current;
    setScopeBusy(true);
    setScopeError('');
    try {
      const response = await api<{ members: ListMember[] }>('/collection/selection', {
        query: request,
        view_token: result.view_token,
        ...(ids ? { ids } : {}),
      });
      if (epoch === scopeEpoch.current) setListScope(response.members);
    } catch (error) {
      if (epoch === scopeEpoch.current) setScopeError(error instanceof Error ? error.message : String(error));
    } finally {
      setScopeBusy(false);
    }
  }
  function openTagEditor(manage: boolean) {
    setTagError('');
    if (manage) setManagingTags(true);
    else setCreatingTag(true);
  }
  return (
    <>
      {listScope && <AddToList members={listScope} onClose={() => setListScope(null)} />}
      {scopeBusy && <p role="status">{t('loading')}</p>}
      {scopeError && <p role="alert">{scopeError}</p>}
      <section className="page-heading">
        <div className="collection-heading">
          <h1>{t('myCollection')}</h1>
          <span>
            {total ?? '—'} {t('works')}
          </span>
        </div>
        {canWrite && (
          <button className="primary" onClick={onAdd}>
            <Plus size={17} />
            {t('addWork')}
          </button>
        )}
      </section>
      <div className="collection-browser-tools">
        <div className="tabs collection-status" role="radiogroup" aria-label={t('focusStatus')}>
          {STATUS_SEGMENTS.map(value => (
            <button
              key={value}
              role="radio"
              aria-checked={status === value}
              aria-pressed={status === value}
              onClick={() => setStatus(value)}
            >
              <span className={'status-dot-' + value} aria-hidden="true" />
              {t(value === 'all' ? 'allStatuses' : value)}
              <span className="segment-count">
                {value === 'all' ? (total ?? '') : (metadata?.status_counts[value] ?? 0)}
              </span>
            </button>
          ))}
        </div>
        <nav className="collection-tags" aria-label={t('collectionFocus')}>
          <button
            className={'focus-toggle ' + (focusOpen ? 'selected' : '')}
            aria-expanded={focusOpen}
            aria-controls="collection-focus-panel"
            onClick={() => setFocusOpen(!focusOpen)}
          >
            <SlidersHorizontal size={15} />
            {t('focus')}
            {activeFilters > 0 && <span className="update-badge">{activeFilters}</span>}
          </button>
          <button
            className={'focus-icon ' + (filters.favorites || status === 'favorite' ? 'selected' : '')}
            aria-label={t('favorite')}
            title={t('favorite')}
            aria-pressed={Boolean(filters.favorites || status === 'favorite')}
            onClick={() => {
              setFilters(previous => ({
                ...previous,
                favorites: !previous.favorites && status !== 'favorite',
              }));
              if (status === 'favorite') setStatus('all');
            }}
          >
            <Heart size={16} fill={filters.favorites || status === 'favorite' ? 'currentColor' : 'none'} />
          </button>
          <button
            className={'focus-icon ' + (filters.hideBonusOnly ? 'selected' : '')}
            aria-label={t('hideBonusOnly')}
            title={t('hideBonusOnly')}
            aria-pressed={Boolean(filters.hideBonusOnly)}
            onClick={() => setFilters(previous => ({ ...previous, hideBonusOnly: !previous.hideBonusOnly }))}
          >
            <Gift size={16} />
          </button>
          <button
            className={'focus-icon ' + (filters.tags?.length ? 'selected' : '')}
            aria-label={t('focusTags')}
            title={t('focusTags')}
            aria-haspopup="dialog"
            onClick={() => setTagsOpen(true)}
          >
            <Tags size={16} />
          </button>
          {status !== 'all' &&
            status !== 'favorite' &&
            !(STATUS_SEGMENTS as readonly string[]).includes(status) && (
              <button
                className="focus-chip selected"
                aria-label={t('removeFocus', { label: t(status) })}
                onClick={() => setStatus('all')}
              >
                {t(status)}
                <X size={13} />
              </button>
            )}
          {(['studio', 'year', 'language', 'availability'] as const)
            .filter(key => filters[key])
            .map(key => {
              const label =
                key === 'availability'
                  ? t('availability_' + filters[key])
                  : options[key].find(o => o.value === filters[key])?.label || t('unknown');
              return (
                <button
                  key={key}
                  className="focus-chip selected"
                  aria-label={t('removeFocus', { label })}
                  onClick={() => setFilters(previous => ({ ...previous, [key]: '' }))}
                >
                  <span>
                    {t('facet_' + key)}: {label}
                  </span>
                  <X size={13} />
                </button>
              );
            })}
          {(filters.tags || []).map(tag => {
            const excluded = filters.excludedTags?.includes(tag) || false,
              label = tagOptions.find(o => o.value === tag)?.label || tag;
            return (
              <span key={tag} className={'focus-tag-chip ' + (excluded ? 'excluded' : 'included')}>
                <button
                  className="tag-invert"
                  title={t(excluded ? 'includeTag' : 'excludeTag', { tag: label })}
                  aria-label={t(excluded ? 'includeTag' : 'excludeTag', { tag: label })}
                  onClick={() =>
                    setFilters(previous => ({
                      ...previous,
                      excludedTags: excluded
                        ? (previous.excludedTags || []).filter(value => value !== tag)
                        : [...(previous.excludedTags || []), tag],
                    }))
                  }
                >
                  {excluded ? <Minus size={13} /> : <Plus size={13} />}
                  <span>{label}</span>
                </button>
                <button
                  className="tag-remove"
                  aria-label={t('removeFocus', { label })}
                  onClick={() =>
                    setFilters(previous => ({
                      ...previous,
                      tags: previous.tags?.filter(value => value !== tag),
                      excludedTags: previous.excludedTags?.filter(value => value !== tag),
                    }))
                  }
                >
                  <X size={13} />
                </button>
              </span>
            );
          })}
          {filtering && (
            <button className="clear-filters" onClick={clear}>
              {t('clearFilters')}
            </button>
          )}
        </nav>
        <div className="library-results">
          {filtering && result && (
            <p className="muted" role="status">
              {t('filteredWorks', { count: filtered, total: total ?? 0 })}
            </p>
          )}
          <label>
            <span className="visually-hidden">{t('sortWorks')}</span>
            <select
              aria-label={t('sortWorks')}
              value={sort}
              onChange={e => chooseSort(e.target.value as CollectionSort)}
            >
              <option value="added">{t('sortAdded')}</option>
              <option value="title">{t('sortTitle')}</option>
              <option value="newest">{t('sortNewest')}</option>
              <option value="oldest">{t('sortOldest')}</option>
              <option value="status_changed">{t('sortStatusChanged')}</option>
              <option value="rating">{t('sortRating')}</option>
            </select>
          </label>
          <label>
            <span className="visually-hidden">{t('pageSizeLabel')}</span>
            <select
              aria-label={t('pageSizeLabel')}
              value={pageSize}
              onChange={e => choosePageSize(e.target.value as CollectionPageSize)}
            >
              <option value="60">{t('pageSizeCount', { count: 60 })}</option>
              <option value="100">{t('pageSizeCount', { count: 100 })}</option>
              <option value="150">{t('pageSizeCount', { count: 150 })}</option>
              <option value="200">{t('pageSizeCount', { count: 200 })}</option>
              <option value="infinite">{t('pageSizeInfinite')}</option>
            </select>
          </label>
          <div className="collection-view-switch" role="group" aria-label={t('collectionView')}>
            {(
              [
                ['compact', Grid2X2],
                ['posters', GalleryVerticalEnd],
                ['details', List],
              ] as const
            ).map(([mode, Icon]) => (
              <button
                key={mode}
                aria-label={t('view_' + mode)}
                title={t('view_' + mode)}
                aria-pressed={viewMode === mode}
                onClick={() => chooseView(mode)}
              >
                <Icon size={16} />
              </button>
            ))}
          </div>
          <details className="toolbar-menu" ref={moreMenu}>
            <summary aria-label={t('moreOptions')} title={t('moreOptions')}>
              <MoreHorizontal size={18} />
            </summary>
            <div className="toolbar-menu-panel">
              <label>
                {t('titleDisplay')}
                <select
                  value={titleMode}
                  onChange={e => setTitleMode(e.target.value as 'display' | 'original')}
                >
                  <option value="display">{t('displayTitle')}</option>
                  <option value="original">{t('originalTitleChoice')}</option>
                </select>
              </label>
              {canWrite && (
                <>
                  <button
                    aria-pressed={selecting}
                    onClick={() => {
                      setSelecting(!selecting);
                      closeMore();
                    }}
                  >
                    <CheckSquare size={15} />
                    {t('listSelectWorks')}
                  </button>
                  <button
                    disabled={scopeBusy || !result || !filtered || filtered > 10000}
                    onClick={() => {
                      closeMore();
                      void openListScope();
                    }}
                  >
                    <ListPlus size={15} />
                    {t('listAddFiltered')}
                  </button>
                </>
              )}
            </div>
          </details>
        </div>
        {canWrite && selecting && (
          <div className="selection-bar" role="region" aria-label={t('listSelectWorks')}>
            <span role="status">{t('listScopeCount', { count: selected.length })}</span>
            {selected.length > 0 && <button onClick={() => setSelected([])}>{t('tagSelectNone')}</button>}
            <button
              className="primary"
              disabled={scopeBusy || !result || !selected.length || selected.length > 10000}
              onClick={() => void openListScope(selected)}
            >
              {t('listAddSelected')}
            </button>
            <button
              className="icon-button"
              aria-label={t('close')}
              onClick={() => {
                setSelecting(false);
                setSelected([]);
              }}
            >
              <X size={16} />
            </button>
          </div>
        )}
      </div>
      <section
        id="collection-focus-panel"
        className="collection-focus-panel"
        hidden={!focusOpen}
        aria-label={t('focus')}
      >
        <div className="focus-facet">
          <h3>{t('focusStatus')}</h3>
          {['all', 'none', 'backlog', 'playing', 'completed', 'on_hold', 'dropped'].map(value => (
            <button
              key={value}
              aria-pressed={status === value}
              onClick={() => setStatus(status === value ? 'all' : value)}
            >
              {t(value)}
              <span>{metadata?.status_counts[value] ?? 0}</span>
            </button>
          ))}
        </div>
        {(['studio', 'year', 'language'] as const).map(key => (
          <div className="focus-facet" key={key}>
            <h3>{t('facet_' + key)}</h3>
            <select
              aria-label={t('facet_' + key)}
              value={filters[key]}
              onChange={e => setFilters(previous => ({ ...previous, [key]: e.target.value }))}
            >
              <option value="">{t('anyValue')}</option>
              <option value="unknown">{t('unknown')}</option>
              {options[key].map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {options[key].slice(0, 5).map(option => (
              <button
                key={option.value}
                aria-pressed={filters[key] === option.value}
                onClick={() =>
                  setFilters(previous => ({
                    ...previous,
                    [key]: previous[key] === option.value ? '' : option.value,
                  }))
                }
              >
                {option.label}
              </button>
            ))}
          </div>
        ))}
        <div className="focus-facet">
          <h3>{t('facet_availability')}</h3>
          <select
            aria-label={t('facet_availability')}
            value={filters.availability}
            onChange={e => setFilters(previous => ({ ...previous, availability: e.target.value }))}
          >
            <option value="">{t('anyValue')}</option>
            {[
              'has_resources',
              'no_resources',
              'available',
              'missing',
              'unverified',
              'offline',
              'unknown',
            ].map(value => (
              <option value={value} key={value}>
                {t('availability_' + value)}
              </option>
            ))}
          </select>
          <p>{t('availabilityFilterHint')}</p>
        </div>
      </section>
      <dialog
        ref={tagDialog}
        className="focus-tag-dialog"
        aria-labelledby="focus-tags-title"
        onCancel={event => {
          if (tagBusy) event.preventDefault();
          else {
            setCreatingTag(false);
            setManagingTags(false);
            setTagsOpen(false);
          }
        }}
        onClose={() => {
          setCreatingTag(false);
          setManagingTags(false);
          setTagsOpen(false);
        }}
        onClick={event => {
          if (!tagBusy && event.target === event.currentTarget) {
            const box = event.currentTarget.getBoundingClientRect();
            if (
              event.clientX < box.left ||
              event.clientX > box.right ||
              event.clientY < box.top ||
              event.clientY > box.bottom
            )
              setTagsOpen(false);
          }
        }}
      >
        <header>
          <h2 id="focus-tags-title">
            {t(managingTags ? 'manageTags' : creatingTag ? 'addCustomTag' : 'focusTags')}
          </h2>
          <button
            className="icon-button"
            disabled={tagBusy}
            aria-label={t('close')}
            onClick={() => {
              setCreatingTag(false);
              setManagingTags(false);
              setTagsOpen(false);
            }}
          >
            <X size={18} />
          </button>
        </header>
        {managingTags ? (
          <TagManager
            titleMode={titleMode}
            vndbTags={(options.tag || []).map(o => o.label)}
            onChanged={tags => {
              catalog.reload();
              const valid = new Set(tags.map(t => 'custom:' + t.id));
              setFilters(old => ({
                ...old,
                tags: old.tags?.filter(x => !x.startsWith('custom:') || valid.has(x)),
                excludedTags: old.excludedTags?.filter(x => !x.startsWith('custom:') || valid.has(x)),
              }));
            }}
            onClose={() => setManagingTags(false)}
            onBusy={setTagBusy}
          />
        ) : creatingTag ? (
          <CustomTagForm
            tags={customTags}
            vndbTags={(options.tag || []).map(o => o.label)}
            titleMode={titleMode}
            onBusy={setTagBusy}
            onCancel={() => setCreatingTag(false)}
            onSaved={tag => {
              catalog.reload();
              setTagQuery(tag.name);
              setCreatingTag(false);
              setTagError('');
            }}
          />
        ) : (
          <>
            {canWrite && (
              <button disabled={tagBusy} onClick={() => void openTagEditor(true)}>
                {t('manageTags')}
              </button>
            )}
            <div className="tag-search-row">
              <input
                autoFocus
                aria-label={t('findTags')}
                placeholder={t('findTags')}
                value={tagQuery}
                onChange={event => setTagQuery(event.target.value)}
              />
              {canWrite && (
                <button
                  className="add-custom-tag"
                  disabled={tagBusy}
                  onClick={() => void openTagEditor(false)}
                >
                  <Plus size={15} />
                  {t('addCustomTag')}
                </button>
              )}
            </div>
            {tagError && (
              <p className="error-text" role="alert">
                {tagError}
              </p>
            )}
            <div className="focus-tag-options">
              {tagOptions
                .filter(option => option.label.toLowerCase().includes(tagQuery.toLowerCase()))
                .map(option => (
                  <button
                    type="button"
                    key={option.value}
                    aria-pressed={filters.tags?.includes(option.value) || false}
                    onClick={() =>
                      setFilters(previous => ({
                        ...previous,
                        tags: previous.tags?.includes(option.value)
                          ? previous.tags.filter(value => value !== option.value)
                          : [...(previous.tags || []), option.value],
                        excludedTags: (previous.excludedTags || []).filter(value => value !== option.value),
                      }))
                    }
                  >
                    <span>
                      {option.label}
                      {option.value.startsWith('custom:') && (
                        <small className="tag-kind">{t('customTag')}</small>
                      )}
                    </span>
                    <small>{tagCounts.get(option.value) || 0}</small>
                  </button>
                ))}
              {!tagOptions.some(option => option.label.toLowerCase().includes(tagQuery.toLowerCase())) && (
                <p>{t('noTagsFound')}</p>
              )}
            </div>
            <footer>
              <span>{t('filteredWorks', { count: filtered, total: total ?? 0 })}</span>
              <button className="primary" onClick={() => setTagsOpen(false)}>
                {t('done')}
              </button>
            </footer>
          </>
        )}
      </dialog>
      {catalog.restarted && (
        <p className="muted" role="status">
          {t('collectionRestarted')}
        </p>
      )}
      {catalog.error && (
        <div role="alert">
          <p>{coreText(t, catalog.error)}</p>
          <button onClick={catalog.reload}>{t('retry')}</button>
        </div>
      )}
      {catalog.loading ? (
        <p role="status">{t('loading')}</p>
      ) : !result ? null : total === 0 ? (
        <div className="empty">
          <BookOpen size={38} strokeWidth={1} />
          <h2>{t('emptyTitle')}</h2>
          <p>{t('emptyBody')}</p>
          {canWrite && (
            <button className="primary" onClick={onSource}>
              {t('addSource')}
              <ArrowUpRight size={17} />
            </button>
          )}
        </div>
      ) : filtered === 0 ? (
        <div className="empty">
          <BookOpen size={38} />
          <h2>{t('noResults')}</h2>
          <p>{t('noFilteredWorks')}</p>
          <button onClick={clear}>{t('clearFilters')}</button>
        </div>
      ) : (
        <div className={'book-grid collection-view-' + viewMode}>
          {slice.map((w, index) => (
            <article className="book" key={w.id} data-work-id={w.id}>
              {canWrite && selecting && (
                <button
                  className="book-select"
                  aria-label={t('listSelectNamed', { title: titleFor(w, titleMode) })}
                  aria-pressed={selected.includes(w.id)}
                  onClick={() =>
                    setSelected(old => (old.includes(w.id) ? old.filter(id => id !== w.id) : [...old, w.id]))
                  }
                >
                  {selected.includes(w.id) ? '✓' : t('listSelect')}
                </button>
              )}
              <button
                className="book-open"
                aria-label={t('openWorkNamed', { name: titleFor(w, titleMode) })}
                onClick={() => onSelect(w)}
              >
                <div className={`cover cover-${coverTone(w.id)}`}>
                  {w.cover && !safe ? (
                    <CachedImage
                      source={w.cover}
                      fallback={<span className="cover-title">{w.original_title || w.title}</span>}
                    />
                  ) : (
                    <span className="cover-title">{w.original_title || w.title}</span>
                  )}
                  {w.favorite && <Heart className="cover-heart" size={17} fill="currentColor" />}
                  {w.bonus_only && <span className="cover-badge">{t('bonusOnly')}</span>}
                  {w.status && w.status !== 'none' && (
                    <span className={'cover-status status-' + w.status}>{t(w.status)}</span>
                  )}
                  {viewMode === 'posters' && (
                    <span className="cover-peek" aria-hidden="true">
                      <strong>{[w.developer, w.released?.slice(0, 4)].filter(Boolean).join(' · ')}</strong>
                      {tagNames(w.tags).slice(0, 3).join('、')}
                    </span>
                  )}
                </div>
              </button>
              <div className="book-meta">
                <h3>
                  <button className="metadata-link" onClick={() => onSelect(w)}>
                    {titleFor(w, titleMode)}
                  </button>
                </h3>
                <p className="book-studios">
                  {w.developer
                    ? [
                        ...new Set(
                          w.developer
                            .split(/,\s*/)
                            .map(name => name.trim())
                            .filter(Boolean),
                        ),
                      ].map((studio, i) => (
                        <span key={studio}>
                          {i > 0 && ', '}
                          <button className="metadata-link" onClick={() => onStudio(w, studio)}>
                            {studio}
                          </button>
                        </span>
                      ))
                    : w.original_title}
                </p>
                <span>{viewMode === 'details' ? w.released : releaseMonth(w.released)}</span>
                {viewMode === 'details' && (
                  <>
                    <p className="book-reading-status">{t(w.status)}</p>
                    <p className="book-description">{plainDescription(w.description || '')}</p>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {!infinite && pages > 1 && (
        <nav className="library-pagination" aria-label={t('collectionPages')}>
          <button disabled={catalog.loading || current === 0} onClick={catalog.previous}>
            {t('previousPage')}
          </button>
          <span>{t('pageOf', { page: current + 1, pages })}</span>
          <button disabled={catalog.loading || !result?.next} onClick={catalog.next}>
            {t('nextPage')}
          </button>
        </nav>
      )}
      {infinite && result && filtered > 0 && (
        <div ref={sentinel} className="library-pagination">
          {catalog.loadingMore ? (
            <span role="status">{t('loading')}</span>
          ) : result.next ? (
            <button onClick={() => catalog.loadMore?.()}>
              {t('loadMoreWorks', { shown: slice.length, total: filtered })}
            </button>
          ) : (
            <span>{t('shownAllWorks', { count: filtered })}</span>
          )}
        </div>
      )}
    </>
  );
}
