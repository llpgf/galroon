import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowDownWideNarrow,
  Copy,
  Folder,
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
import { ListMenu } from './ListMenu';
import { ago, formatSort } from './listView';
import { ManualListPage } from './ManualListPage';
import { NewListMenu } from './NewListMenu';
import { SmartListPage } from './SmartListPage';
import { byFolder, faceOf, sortLists, useReceipts, type ListFolder, type ListSummary } from './lists';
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
    { lists, folders, error, reload } = useLists();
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
  const filtered = kind !== 'all' || !!query.trim();
  const { loose, groups } = byFolder(shown, folders || [], i18n.language);
  const inside = groups.filter(group => group.lists.length || !filtered);
  const dated = sort.key === 'modified';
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
                options={LIST_SORTS.filter(key => folders || key !== 'modified').map(key => ({
                  key,
                  label: t('listSort_' + key),
                }))}
                down={['count', 'modified']}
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
        ) : shown.length || (inside.length && live.length) ? (
          loose.length > 0 && <Tiles lists={loose} dated={dated} />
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
        {lists &&
          inside.map(group => (
            <FolderSection key={group.folder.id} folder={group.folder} count={group.lists.length}>
              {group.lists.length ? (
                <Tiles lists={group.lists} dated={dated} />
              ) : (
                <p className="hint">{t('listFolderEmpty')}</p>
              )}
            </FolderSection>
          ))}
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

function Tiles({ lists, dated }: { lists: ListSummary[]; dated: boolean }) {
  const tiles = useSettle<HTMLUListElement>(lists.map(list => list.id).join());
  return (
    <ul ref={tiles} className="list-tiles">
      {lists.map(list => (
        <ListTile key={list.id} list={list} dated={dated} />
      ))}
    </ul>
  );
}

/** The lists in one folder, under its name. */
function FolderSection({
  folder,
  count,
  children,
}: {
  folder: ListFolder;
  count: number;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { canWrite } = useCatalog(),
    { open } = useLists();
  return (
    <section className="list-folder" aria-label={folder.name}>
      <header>
        <Folder size={17} aria-hidden="true" />
        <h2>{folder.name}</h2>
        <small>{t('listsCount', { count })}</small>
        {canWrite && (
          <Popover
            label={t('listEntryActions', { title: folder.name })}
            icon={<MoreHorizontal size={17} />}
            align="start"
          >
            {close => (
              <FolderMenu
                folder={folder}
                count={count}
                close={close}
                onRename={() => {
                  close();
                  open({ kind: 'folder', folder });
                }}
              />
            )}
          </Popover>
        )}
      </header>
      {children}
    </section>
  );
}
function FolderMenu({
  folder,
  count,
  close,
  onRename,
}: {
  folder: ListFolder;
  count: number;
  close: () => void;
  onRename: () => void;
}) {
  const { t } = useTranslation(),
    { removeFolder } = useLists();
  const [asking, setAsking] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await removeFolder(folder);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  if (asking)
    return (
      <div className="menu-form" role="group" aria-label={t('listFolderDelete')}>
        <p>{t(count ? 'listFolderDeleteImpact' : 'listFolderDeleteEmpty', { name: folder.name, count })}</p>
        {error && (
          <p className="menu-error" role="alert">
            {error}
          </p>
        )}
        <Button size="s" autoFocus variant="danger" loading={busy} onClick={() => void remove()}>
          {t('listFolderDelete')}
        </Button>
      </div>
    );
  return (
    <>
      <MenuItem icon={<PencilLine size={16} />} onSelect={onRename}>
        {t('listFolderRename')}
      </MenuItem>
      <MenuItem icon={<Trash2 size={16} />} danger onSelect={() => setAsking(true)}>
        {t('listFolderDelete')}
      </MenuItem>
    </>
  );
}

function ListTile({ list, dated }: { list: ListSummary /** Say when it was changed. */; dated: boolean }) {
  const { t, i18n } = useTranslation();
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
        <CoverPile {...faceOf(list, works)} safe={safe} />
        <strong>{list.name}</strong>
        <span className="list-tile-facts">
          {list.smart && (
            <span className="smart-mark">
              <Sparkles size={13} aria-hidden="true" />
              {t('smartBadge')}
            </span>
          )}
          {list.count !== null && <span>{t('listCount', { count: list.count })}</span>}
          {dated && list.modified !== null && (
            <span title={new Date(list.modified * 1000).toLocaleString(i18n.language)}>
              {t('listModified', { time: ago(list.modified, i18n.language) })}
            </span>
          )}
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
              <ListMenu list={list} close={close}>
                {folder => (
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
                    {folder}
                    <hr />
                    <MenuItem icon={<Trash2 size={16} />} danger onSelect={item('delete')}>
                      {t('listAction_delete')}
                    </MenuItem>
                  </>
                )}
              </ListMenu>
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
