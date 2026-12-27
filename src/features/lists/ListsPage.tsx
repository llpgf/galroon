import { useEffect, useState } from 'react';
import {
  ArrowDownWideNarrow,
  Copy,
  Layers,
  MoreHorizontal,
  PencilLine,
  Pin,
  PinOff,
  Search,
  SearchX,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { useStored } from '../../core/storage';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { EmptyState, Notice, Skeleton, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { useSettle } from '../../ui/motion';
import { PageBar } from '../../ui/PageBar';
import { Segmented } from '../../ui/Segmented';
import { fuzzyIncludes } from '../library/search';
import { CoverPile } from './CoverPile';
import { LIST_SORTS, parseListSort, useLists } from './ListsProvider';
import { formatSort } from './listView';
import { ManualListPage } from './ManualListPage';
import { NewListMenu } from './NewListMenu';
import { SmartListPage } from './SmartListPage';
import { sortLists, useReceipts, type ListSummary } from './lists';
import { Direction, SortMenu } from './SortMenu';

/** Your lists, and each list at its own address. The overview waits underneath, so Back is instant. */
export function ListsPage({ active }: { active: boolean }) {
  const { route } = useNavigation(),
    { reload } = useLists();
  const { list } = route;
  const Detail = list?.smart ? SmartListPage : ManualListPage;
  return (
    <>
      <div hidden={!!list}>
        <ListsIndex />
      </div>
      {list && <Detail key={list.id} id={list.id} active={active} onChanged={reload} />}
    </>
  );
}

const KINDS = ['all', 'manual', 'smart'] as const;
type Kind = (typeof KINDS)[number];
function ListsIndex() {
  const { t, i18n } = useTranslation(),
    toast = useToast();
  const { canWrite } = useCatalog(),
    { openList } = useNavigation(),
    { lists, error, reload } = useLists();
  const [showDeleted, setShowDeleted] = useState(false),
    [query, setQuery] = useState(''),
    [kind, setKind] = useState<Kind>('all'),
    [savedSort, setSavedSort] = useStored<string>('galroon.listsSort', s => formatSort(parseListSort(s)));
  const sort = parseListSort(savedSort);
  const live = lists?.filter(list => !list.deleted) || [],
    deleted = lists?.filter(list => list.deleted) || [];
  const shown = sortLists(
    live.filter(
      list =>
        (kind === 'all' || list.smart === (kind === 'smart')) &&
        fuzzyIncludes(list.name + ' ' + list.description, query),
    ),
    i18n.language,
    sort,
  );
  const tiles = useSettle<HTMLUListElement>(shown.map(list => list.id).join());
  useEffect(() => {
    if (showDeleted && !deleted.length) setShowDeleted(false);
  }, [showDeleted, deleted.length]);
  const clear = () => {
    setQuery('');
    setKind('all');
  };
  return (
    <>
      <PageBar
        title={t('lists')}
        detail={live.length ? t('listsCount', { count: live.length }) : undefined}
        actions={canWrite && live.length > 0 && <NewListMenu />}
      />
      <div className="page">
        {error && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={reload}>
                {t('retry')}
              </Button>
            }
          >
            {error}
          </Notice>
        )}
        {live.length > 1 && (
          <div className="list-toolbar">
            <label className="find-field">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                aria-label={t('listsFind')}
                placeholder={t('listsFind')}
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </label>
            <Segmented
              label={t('listKind')}
              value={kind}
              onChange={setKind}
              options={KINDS.map(value => ({ value, label: t('listKind_' + value) }))}
            />
            <Popover
              className="quiet"
              label={t('sortBy') + ': ' + t('listSort_' + sort.key)}
              icon={<ArrowDownWideNarrow size={16} />}
              text={
                <span>
                  {t('listSort_' + sort.key)}
                  <Direction descending={sort.descending} />
                </span>
              }
            >
              <SortMenu
                options={LIST_SORTS.map(key => ({ key, label: t('listSort_' + key) }))}
                down={['count']}
                sort={sort}
                onSort={next => setSavedSort(formatSort(next))}
              />
            </Popover>
          </div>
        )}
        {!lists ? (
          !error && (
            <div className="list-tiles" aria-busy="true">
              <Skeleton className="skeleton-pile" count={4} />
            </div>
          )
        ) : shown.length ? (
          <ul ref={tiles} className="list-tiles">
            {shown.map(list => (
              <ListTile key={list.id} list={list} />
            ))}
          </ul>
        ) : live.length ? (
          <EmptyState
            compact
            icon={<SearchX size={28} />}
            title={t('listsNoneFound')}
            action={<Button onClick={clear}>{t('clearFilters')}</Button>}
          />
        ) : (
          <EmptyState
            icon={<Layers size={28} />}
            title={t('listEmptyTitle')}
            action={canWrite && <NewListMenu />}
          >
            {t('listEmpty')}
          </EmptyState>
        )}
        {canWrite && deleted.length > 0 && (
          <Button
            variant="link"
            className="lists-deleted"
            icon={<Trash2 size={14} />}
            onClick={() => setShowDeleted(true)}
          >
            {t('listsDeleted', { count: deleted.length })}
          </Button>
        )}
      </div>
      {showDeleted && (
        <DeletedLists
          lists={deleted}
          onClose={() => setShowDeleted(false)}
          onOpen={list => {
            setShowDeleted(false);
            openList({ id: list.id, smart: list.smart });
          }}
          onRestored={list => {
            reload();
            toast(t('listRestored', { name: list.name }));
          }}
        />
      )}
    </>
  );
}

function ListTile({ list }: { list: ListSummary }) {
  const { t } = useTranslation();
  const { canWrite } = useCatalog(),
    { openList } = useNavigation(),
    { safe } = usePreferences(),
    { works, open, pin } = useLists();
  return (
    <li>
      <button
        type="button"
        className="list-tile"
        onClick={() => openList({ id: list.id, smart: list.smart })}
      >
        <CoverPile keys={list.covers} works={works} safe={safe} />
        <strong>{list.name}</strong>
        <span className="list-tile-facts">
          {list.smart && (
            <span className="smart-mark">
              <Sparkles size={13} aria-hidden="true" />
              {t('smartBadge')}
            </span>
          )}
          {list.count !== null && <span>{t('listCount', { count: list.count })}</span>}
          {list.pinned && (
            <span title={t('listPinned')}>
              <Pin size={13} aria-label={t('listPinned')} />
            </span>
          )}
        </span>
        {list.description && <span className="list-tile-text">{list.description}</span>}
      </button>
      {canWrite && (
        <Popover
          className="list-tile-menu"
          label={t('listEntryActions', { title: list.name })}
          icon={<MoreHorizontal size={17} />}
        >
          {close => {
            const item = (kind: 'edit' | 'copy' | 'delete') => () => {
              close();
              open({ kind, list });
            };
            return (
              <>
                <MenuItem
                  icon={list.pinned ? <PinOff size={16} /> : <Pin size={16} />}
                  onSelect={() => {
                    close();
                    pin(list, !list.pinned);
                  }}
                >
                  {t(list.pinned ? 'listUnpin' : 'listPin')}
                </MenuItem>
                <MenuItem icon={<PencilLine size={16} />} onSelect={item('edit')}>
                  {t(list.smart ? 'smartEdit' : 'listAction_update')}
                </MenuItem>
                {!list.smart && (
                  <MenuItem icon={<Copy size={16} />} onSelect={item('copy')}>
                    {t('listAction_duplicate')}
                  </MenuItem>
                )}
                <hr />
                <MenuItem icon={<Trash2 size={16} />} danger onSelect={item('delete')}>
                  {t('listAction_delete')}
                </MenuItem>
              </>
            );
          }}
        </Popover>
      )}
    </li>
  );
}

function DeletedLists({
  lists,
  onClose,
  onOpen,
  onRestored,
}: {
  lists: ListSummary[];
  onClose: () => void;
  onOpen: (list: ListSummary) => void;
  onRestored: (list: ListSummary) => void;
}) {
  const { t } = useTranslation();
  const post = useReceipts();
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  const restore = async (list: ListSummary) => {
    setBusy(list.id);
    setError('');
    try {
      await post(`/${list.smart ? 'smart-lists' : 'lists'}/${encodeURIComponent(list.id)}`, {
        revision: list.revision,
        edit: { action: 'restore' },
      });
      onRestored(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <Drawer title={t('listsDeletedTitle')} locked={!!busy} onClose={onClose}>
      {error && <Notice tone="danger">{error}</Notice>}
      <ul className="manage-rows">
        {lists.map(list => (
          <li key={list.id}>
            <button type="button" className="manage-name" onClick={() => onOpen(list)}>
              <strong>{list.name}</strong>
              <small>{list.smart ? t('smartLabel') : t('listCount', { count: list.count ?? 0 })}</small>
            </button>
            <Button size="s" loading={busy === list.id} disabled={!!busy} onClick={() => void restore(list)}>
              {t('restore')}
            </Button>
          </li>
        ))}
      </ul>
    </Drawer>
  );
}
