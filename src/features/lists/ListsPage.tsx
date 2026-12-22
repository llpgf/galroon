import { useEffect, useState } from 'react';
import { Layers, ListOrdered, Pin, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { EmptyState, Notice, Skeleton, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { PageBar } from '../../ui/PageBar';
import { CoverPile } from './CoverPile';
import { ListDetailsDrawer } from './ListDetailsDrawer';
import { ManualListPage } from './ManualListPage';
import { SmartListDrawer } from './SmartListDrawer';
import { SmartListPage } from './SmartListPage';
import { sortLists, useListIndex, useReceipts, useWorksByKey, type ListSummary } from './lists';

/** Your lists, and each list at its own address. The overview waits underneath, so Back is instant. */
export function ListsPage({ active }: { active: boolean }) {
  const { route } = useNavigation(),
    { canWrite, generation } = useCatalog();
  const { list } = route;
  const index = useListIndex(canWrite, generation, active && !list);
  const Detail = list?.smart ? SmartListPage : ManualListPage;
  return (
    <>
      <div hidden={!!list}>
        <ListsIndex active={active && !list} {...index} />
      </div>
      {list && <Detail key={list.id} id={list.id} active={active} onChanged={index.reload} />}
    </>
  );
}

function ListsIndex({ active, lists, error, reload }: { active: boolean } & ReturnType<typeof useListIndex>) {
  const { t, i18n } = useTranslation(),
    toast = useToast();
  const { canWrite, generation } = useCatalog(),
    { openList } = useNavigation(),
    { safe } = usePreferences();
  const [sheet, setSheet] = useState<'manual' | 'smart' | 'deleted' | null>(null);
  const live = sortLists(lists?.filter(list => !list.deleted) || [], i18n.language),
    deleted = lists?.filter(list => list.deleted) || [];
  const { works } = useWorksByKey(
    live.flatMap(list => list.covers),
    generation,
    active,
  );
  useEffect(() => {
    if (sheet === 'deleted' && !deleted.length) setSheet(null);
  }, [sheet, deleted.length]);
  const opened = (id: string, smart: boolean) => {
    setSheet(null);
    reload();
    toast(t('listCreated'));
    openList({ id, smart });
  };
  const create = (
    <Popover label={t('listNew')} icon={<Plus size={16} />} text={t('listNew')} className="new-list">
      {close => (
        <>
          {(
            [
              ['manual', ListOrdered],
              ['smart', Sparkles],
            ] as const
          ).map(([kind, Icon]) => (
            <MenuItem
              key={kind}
              icon={<Icon size={17} />}
              onSelect={() => {
                close();
                setSheet(kind);
              }}
            >
              <strong>{t(kind === 'smart' ? 'smartLabel' : 'listManual')}</strong>
              <small>{t(kind === 'smart' ? 'smartWhat' : 'listManualWhat')}</small>
            </MenuItem>
          ))}
        </>
      )}
    </Popover>
  );
  return (
    <>
      <PageBar
        title={t('lists')}
        detail={live.length ? t('listsCount', { count: live.length }) : undefined}
        actions={canWrite && live.length > 0 && create}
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
        {!lists ? (
          !error && (
            <div className="list-tiles" aria-busy="true">
              <Skeleton className="skeleton-pile" count={4} />
            </div>
          )
        ) : live.length ? (
          <ul className="list-tiles">
            {live.map(list => (
              <li key={list.id}>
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
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<Layers size={28} />} title={t('listEmptyTitle')} action={canWrite && create}>
            {t('listEmpty')}
          </EmptyState>
        )}
        {canWrite && deleted.length > 0 && (
          <Button
            variant="link"
            className="lists-deleted"
            icon={<Trash2 size={14} />}
            onClick={() => setSheet('deleted')}
          >
            {t('listsDeleted', { count: deleted.length })}
          </Button>
        )}
      </div>
      {sheet === 'manual' && (
        <ListDetailsDrawer onClose={() => setSheet(null)} onSaved={id => opened(id, false)} />
      )}
      {sheet === 'smart' && (
        <SmartListDrawer onClose={() => setSheet(null)} onSaved={id => opened(id, true)} />
      )}
      {sheet === 'deleted' && (
        <DeletedLists
          lists={deleted}
          onClose={() => setSheet(null)}
          onOpen={list => {
            setSheet(null);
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
