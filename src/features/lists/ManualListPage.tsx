import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from 'react';
import {
  Copy,
  Download,
  FolderInput,
  ImageIcon,
  Layers,
  ListPlus,
  ListX,
  MoreHorizontal,
  PencilLine,
  Plus,
  SearchX,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { Button } from '../../ui/Button';
import { EmptyState, Notice, Skeleton, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { useSettle } from '../../ui/motion';
import { PageBar } from '../../ui/PageBar';
import { titleFor } from '../library/library';
import { WorkCard } from '../library/WorkCard';
import { useEditionLabels } from '../work/useEditionLabels';
import { useOpenFiles } from '../work/useOpenFiles';
import { useQuickEdit } from '../work/useQuickEdit';
import { AddToList, type Transferred } from './AddToList';
import { AddWorksDrawer } from './AddWorksDrawer';
import { CoverDrawer } from './CoverDrawer';
import { DeleteListDrawer } from './DeleteListDrawer';
import { EntryDrawer } from './EntryDrawer';
import { ListDetailsDrawer } from './ListDetailsDrawer';
import { entryParts, ListEntryCard } from './ListEntryCard';
import { exportList } from './exportList';
import { ListHeader } from './ListHeader';
import { ListMenu } from './ListMenu';
import { ListRow, ListRows } from './ListRows';
import { ListToolbar } from './ListToolbar';
import { LoadMore } from './LoadMore';
import {
  dropPosition,
  entryKey,
  faceKeys,
  faceOf,
  rememberList,
  useManualList,
  useReceipts,
  useWorksByKey,
  type ListEntry,
} from './lists';
import { useLists } from './ListsProvider';
import { ago, progressOf, type Row } from './listView';
import { PickBar, usePicking } from './picking';
import { ReferenceCard } from './ReferenceCard';
import { useListView } from './useListView';

/** Arrow presses in a row become one saved move, this long after the last of them. */
const SETTLE = 600;
type Sheet =
  | { kind: 'edit' | 'copy' | 'delete' | 'add' | 'cover' | 'send' | 'move' }
  /** The revision the sheet was opened on: saving over a newer list is refused rather than silently merged. */
  | { kind: 'entry'; entry: ListEntry; revision: number };

export function ManualListPage({
  id,
  active,
  onChanged,
}: {
  id: string;
  active: boolean;
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation(),
    toast = useToast();
  const { canWrite, generation } = useCatalog(),
    { back, openList, openReference, openWork } = useNavigation(),
    { safe, titleMode } = usePreferences();
  const files = useOpenFiles(),
    quickEdit = useQuickEdit();
  const { lists: shelf, folders } = useLists(),
    summary = shelf?.find(other => other.id === id && !other.smart);
  const post = useReceipts();
  const { list, error, loadError, busy, loadingMore, edit, reorder, move, more, reload, ...lists } =
    useManualList(id, generation, onChanged);
  const entries = useMemo(() => list?.entries || [], [list]);
  const {
    works,
    settled,
    error: worksError,
    retry,
  } = useWorksByKey(
    [...entries.map(entryKey), ...(summary?.cover ? faceKeys(summary) : [])],
    generation,
    active,
  );
  const [sheet, setSheet] = useState<Sheet | null>(null),
    [release, setRelease] = useState(''),
    [dragging, setDragging] = useState<ListEntry | null>(null),
    [target, setTarget] = useState<{ id: string; side: 'before' | 'after' } | null>(null),
    [announced, setAnnounced] = useState(''),
    [failure, setFailure] = useState('');
  const editions = useEditionLabels(
    [
      release,
      ...entries.flatMap(entry => [
        entry.preferred_release_id,
        ...(entry.merge_variants || []).map(variant => variant?.preferred_release_id),
      ]),
    ].filter((value): value is string => !!value),
    true,
    list?.revision,
  );
  const editionName = (edition: string) =>
    editions.labels[edition] ||
    (editions.loading || editions.error ? edition : t('listUnavailableEdition', { id: edition }));
  useEffect(() => {
    if (canWrite && list && !list.deleted) rememberList(id);
  }, [canWrite, id, list?.deleted, !list]);

  const rows = useMemo(
    () =>
      entries.map((entry): Row & { entry: ListEntry; key: string } => {
        const key = entryKey(entry),
          work = works.get(key);
        return {
          entry,
          key,
          work,
          id: entry.id,
          position: entry.position,
          title: work ? titleFor(work, titleMode) : entry.current_title || entry.title,
          notes: entry.notes,
          added: entry.added,
        };
      }),
    [entries, works, titleMode],
  );
  const complete = !!list && list.next_after === null;
  const known = !!worksError || rows.every(row => settled.has(row.key));
  const look = useListView(rows, { source: list, complete, known, readAll: () => void more(true) });
  const asRows = look.view === 'rows';
  const picking = usePicking(look.shown, { complete, readAll: () => more(true) });

  // Keyboard moves show at once and are saved together when the keys rest, the grip loses focus or the page closes.
  const nudged = useRef<{ entry: string; position: number; timer: number } | null>(null);
  const grid = useSettle<HTMLElement>(look.view + look.shown.map(row => row.id).join()),
    refocus = useRef('');
  const flush = useCallback(() => {
    const pending = nudged.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    nudged.current = null;
    void move(pending.entry, pending.position);
  }, [move]);
  useEffect(() => flush, [flush]);
  const titleOf = (entry: ListEntry) => {
    const work = works.get(entryKey(entry));
    return work ? titleFor(work, titleMode) : entry.current_title || entry.title;
  };
  const nudge = (entry: ListEntry, position: number) => {
    if (nudged.current && nudged.current.entry !== entry.id) flush();
    if (nudged.current) clearTimeout(nudged.current.timer);
    nudged.current = { entry: entry.id, position, timer: window.setTimeout(flush, SETTLE) };
    refocus.current = entry.id;
    reorder(entry.id, position);
    setAnnounced(t('listMovedTo', { title: titleOf(entry), position }));
  };
  // Moving a card in the page drops the focus of the grip inside it.
  useLayoutEffect(() => {
    if (!refocus.current) return;
    const grip = grid.current?.querySelector<HTMLElement>(
      `[data-entry-id="${CSS.escape(refocus.current)}"] .list-entry-grip`,
    );
    refocus.current = '';
    grip?.focus();
  }, [list]);
  const drop = () => {
    const over = target && entries.find(entry => entry.id === target.id);
    if (dragging && over && over.id !== dragging.id) {
      const position = dropPosition(dragging.position, over.position, target.side === 'after');
      if (position !== dragging.position) {
        void move(dragging.id, position);
        setAnnounced(t('listMovedTo', { title: titleOf(dragging), position }));
      }
    }
    setDragging(null);
    setTarget(null);
  };
  const dragHandlers = (entry: ListEntry) => ({
    start: (e: DragEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest('.popover')) return e.preventDefault();
      flush();
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', titleOf(entry));
      setDragging(entry);
    },
    over: (e: DragEvent<HTMLElement>) => {
      if (!dragging) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const box = e.currentTarget.getBoundingClientRect();
      const past = asRows ? e.clientY > box.top + box.height / 2 : e.clientX > box.left + box.width / 2;
      const side = past ? 'after' : 'before';
      if (target?.id !== entry.id || target.side !== side) setTarget({ id: entry.id, side });
    },
    drop: (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      drop();
    },
    end: () => {
      setDragging(null);
      setTarget(null);
    },
  });

  if (!list)
    return loadError ? (
      <>
        <PageBar title={t('lists')} onBack={back} />
        <EmptyState
          icon={<ListX size={28} />}
          title={t('listGone')}
          action={<Button onClick={() => void reload()}>{t('retry')}</Button>}
        >
          {loadError.includes('no rows') ? t('listGoneHint') : loadError}
        </EmptyState>
      </>
    ) : (
      <>
        <PageBar title="" onBack={back} />
        <div className="page work-grid" aria-busy="true">
          <Skeleton className="skeleton-cover" count={8} />
        </div>
      </>
    );
  const canEdit = canWrite && !list.deleted;
  const onStatus = canWrite
    ? (work: Parameters<typeof quickEdit>[0], status: string) => quickEdit(work, { status })
    : undefined;
  const card = {
    safe,
    titleMode,
    onOpen: openWork,
    onFiles: (work: Parameters<typeof files.open>[0]) => void files.open(work),
    onStatus,
  };
  const canMove = canEdit && !look.arranged && !picking.active;
  // A Core that can't move several works at once would leave a half-done change behind when it fails.
  const canPick = canEdit && !!folders;
  const leaveGrip = (e: { target: EventTarget }) => {
    if ((e.target as HTMLElement).classList.contains('list-entry-grip') && !refocus.current) flush();
  };
  const items = look.shown.map(row => {
    const { entry, key, work, title } = row;
    const outside = key.startsWith('vndb:'),
      missing = !work && (settled.has(key) || !!worksError);
    const parts = entryParts({
      entry,
      title,
      total: list.total,
      edition: entry.preferred_release_id ? editionName(entry.preferred_release_id) : undefined,
      canEdit: canEdit && !picking.active,
      canMove,
      onMove: position => {
        flush();
        void move(entry.id, position);
      },
      onNudge: position => nudge(entry, position),
      onEdit: () => void show(entry),
      onRemove: () => {
        flush();
        void edit({ action: 'remove', entry_id: entry.id }).then(
          ok => ok && toast(t('listRemoved', { title })),
        );
      },
    });
    const place = {
      drag: canMove ? dragHandlers(entry) : undefined,
      dragging: dragging?.id === entry.id,
      pick: canPick ? picking.of(entry.id) : undefined,
      dropSide: target?.id === entry.id && dragging && dragging.id !== entry.id ? target.side : undefined,
    };
    const reference = missing && outside ? () => openReference({ id: key.slice(5), title }) : undefined;
    return asRows ? (
      <ListRow
        key={entry.id}
        row={row}
        id={work?.id || (outside ? key.slice(5) : key)}
        columns={look.columns}
        safe={safe}
        state={missing ? t(outside ? 'listState_external' : 'listState_missing') : undefined}
        onOpen={work ? () => openWork(work) : reference}
        onStatus={onStatus}
        {...parts}
        {...place}
      />
    ) : (
      <ListEntryCard key={entry.id} id={entry.id} title={title} parts={parts} {...place}>
        {work ? (
          <WorkCard work={work} {...card} />
        ) : missing ? (
          <ReferenceCard id={key} title={title} gone={!outside} onOpen={reference} />
        ) : (
          <Skeleton className="skeleton-cover" />
        )}
      </ListEntryCard>
    );
  });
  const saved = (next: string) => {
    setSheet(null);
    void reload();
    onChanged();
    if (next !== id) {
      toast(t('listCopied'));
      openList({ id: next, smart: false });
    }
  };
  // A move still being saved would make the sheet start from an old revision.
  const chosen = rows.filter(row => picking.ids.has(row.id));
  const transfer = async (to: string, keep: boolean) => {
    const done = await post<Transferred>(`/lists/${encodeURIComponent(id)}`, {
      revision: await lists.settled(),
      edit: { action: 'transfer', entry_ids: chosen.map(row => row.id), to, keep },
    });
    picking.leave();
    void reload();
    onChanged();
    return done;
  };
  const save = () => {
    setFailure('');
    exportList(list, false, t).then(
      name => toast(t('listExported', { name })),
      e => setFailure(e instanceof Error ? e.message : String(e)),
    );
  };
  const notes = chosen.filter(({ entry }) => entry.notes || entry.preferred_release_id).length;
  const show = async (next: Exclude<Sheet['kind'], 'entry'> | ListEntry) => {
    flush();
    const revision = await lists.settled();
    if (typeof next === 'string') return setSheet({ kind: next });
    setRelease(next.preferred_release_id || '');
    setSheet({ kind: 'entry', entry: next, revision });
  };
  return (
    <div className="list-page">
      <ListHeader
        name={list.name}
        description={list.description}
        pinned={list.pinned}
        facts={
          <>
            <span>{t('listCount', { count: list.total })}</span>
            {summary && summary.modified !== null && (
              <span title={new Date(summary.modified * 1000).toLocaleString(i18n.language)}>
                {t('listModified', { time: ago(summary.modified, i18n.language) })}
              </span>
            )}
          </>
        }
        {...(summary?.cover
          ? faceOf(summary, works)
          : { works: rows.flatMap(row => row.work || []).slice(0, 4) })}
        waiting={!known}
        progress={complete && known ? progressOf(rows, list.total) : null}
        safe={safe}
        actions={
          <>
            {canEdit && (
              <Button
                variant="primary"
                icon={<Plus size={16} />}
                disabled={busy}
                onClick={() => void show('add')}
              >
                {t('listAddWorks')}
              </Button>
            )}
            <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />}>
              {close => (
                <ListMenu list={summary} close={close}>
                  {folder => {
                    const item = (kind: 'edit' | 'copy' | 'delete' | 'cover') => () => {
                      close();
                      void show(kind);
                      if (kind === 'cover') void more(true);
                    };
                    return (
                      <>
                        {canEdit && (
                          <>
                            <MenuItem icon={<PencilLine size={16} />} onSelect={item('edit')}>
                              {t('listAction_update')}
                            </MenuItem>
                            {folders && summary && (
                              <MenuItem icon={<ImageIcon size={16} />} onSelect={item('cover')}>
                                {t('listCoverChange')}
                              </MenuItem>
                            )}
                            {folder}
                            <MenuItem icon={<Copy size={16} />} onSelect={item('copy')}>
                              {t('listAction_duplicate')}
                            </MenuItem>
                          </>
                        )}
                        <MenuItem
                          icon={<Download size={16} />}
                          onSelect={() => {
                            close();
                            save();
                          }}
                        >
                          {t('listExport')}
                        </MenuItem>
                        {canEdit && (
                          <>
                            <hr />
                            <MenuItem icon={<Trash2 size={16} />} danger onSelect={item('delete')}>
                              {t('listAction_delete')}
                            </MenuItem>
                          </>
                        )}
                      </>
                    );
                  }}
                </ListMenu>
              )}
            </Popover>
          </>
        }
      />
      <div className="page list-body">
        {list.deleted && (
          <Notice
            action={
              canWrite && (
                <Button
                  size="s"
                  loading={busy}
                  onClick={() =>
                    void edit({ action: 'restore' }).then(
                      ok => ok && toast(t('listRestored', { name: list.name })),
                    )
                  }
                >
                  {t('listRestore')}
                </Button>
              )
            }
          >
            {t('listDeletedNotice')}
          </Notice>
        )}
        {(error || loadError) && !sheet && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={() => void reload()}>
                {t('refreshView')}
              </Button>
            }
          >
            {error || loadError}
          </Notice>
        )}
        {worksError && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={retry}>
                {t('retry')}
              </Button>
            }
          >
            {worksError}
          </Notice>
        )}
        {failure && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={save}>
                {t('retry')}
              </Button>
            }
          >
            {failure}
          </Notice>
        )}
        <p className="visually-hidden" role="status">
          {announced}
        </p>
        {picking.active ? (
          <PickBar
            count={chosen.length}
            all={look.arranged ? look.shown.length : list.total}
            busy={busy || picking.reading}
            onAll={picking.chooseAll}
            onLeave={picking.leave}
          >
            <Button
              icon={<ListPlus size={16} />}
              disabled={!chosen.length || busy}
              onClick={() => void show('send')}
            >
              {t('listCopyTo')}
            </Button>
            <Button
              icon={<FolderInput size={16} />}
              disabled={!chosen.length || busy}
              onClick={() => void show('move')}
            >
              {t('listMoveToList')}
            </Button>
            {chosen.length ? (
              <Popover
                align="start"
                label={t('listRemoveEntry')}
                icon={<ListX size={16} />}
                text={t('listConfirmRemove')}
              >
                {close => (
                  <div className="menu-form" role="group" aria-label={t('listRemoveEntry')}>
                    <p>
                      {t('listRemoveChosen', { count: chosen.length })}
                      {notes > 0 && ' ' + t('listRemoveChosenNotes', { count: notes })}
                    </p>
                    <Button
                      size="s"
                      autoFocus
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        close();
                        flush();
                        const count = chosen.length;
                        void edit({ action: 'remove_many', entry_ids: chosen.map(row => row.id) }).then(
                          ok => {
                            if (!ok) return;
                            picking.leave();
                            toast(t('listRemovedMany', { count }));
                          },
                        );
                      }}
                    >
                      {t('listConfirmRemove')}
                    </Button>
                  </div>
                )}
              </Popover>
            ) : (
              <Button icon={<ListX size={16} />} disabled>
                {t('listConfirmRemove')}
              </Button>
            )}
          </PickBar>
        ) : (
          entries.length > 0 && (
            <ListToolbar look={look} dated onSelect={canPick ? picking.start : undefined} />
          )
        )}
        {!entries.length ? (
          <EmptyState compact icon={<Layers size={28} />} title={t('listNoEntries')}>
            {canEdit ? t('listNoEntriesHint') : undefined}
          </EmptyState>
        ) : !items.length ? (
          <EmptyState
            compact
            icon={<SearchX size={28} />}
            title={t('listNoneFound')}
            action={<Button onClick={() => look.setQuery('')}>{t('clearSearch')}</Button>}
          />
        ) : asRows ? (
          <ListRows
            label={list.name}
            columns={look.columns}
            sort={look.sort}
            onSort={look.turn}
            menus={canEdit && !picking.active}
            sorting={!!dragging}
            picking={picking.active}
            body={grid as RefObject<HTMLDivElement | null>}
            onBlur={leaveGrip}
          >
            {items}
          </ListRows>
        ) : (
          <ol
            ref={grid as RefObject<HTMLOListElement | null>}
            className="work-grid list-grid"
            aria-label={list.name}
            data-sorting={dragging ? true : undefined}
            data-picking={picking.active || undefined}
            onBlur={leaveGrip}
          >
            {items}
          </ol>
        )}
        {list.next_after !== null && entries.length > 0 && !look.arranged && (
          <LoadMore
            shown={entries.length}
            total={list.total}
            loading={loadingMore}
            onMore={() => void more()}
          />
        )}
      </div>
      {(sheet?.kind === 'edit' || sheet?.kind === 'copy') && (
        <ListDetailsDrawer
          list={list}
          copy={sheet.kind === 'copy'}
          onClose={() => setSheet(null)}
          onSaved={saved}
        />
      )}
      {(sheet?.kind === 'send' || sheet?.kind === 'move') && (
        <AddToList
          members={chosen.map(({ key, title }) => ({ work_key: key, title }))}
          transfer={{
            from: id,
            keep: sheet.kind === 'send',
            send: to => transfer(to, sheet.kind === 'send'),
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'cover' && summary && (
        <CoverDrawer list={summary} rows={rows} safe={safe} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'add' && (
        <AddWorksDrawer
          list={list}
          safe={safe}
          known={new Set(entries.flatMap(entry => works.get(entryKey(entry))?.id || []))}
          onClose={() => setSheet(null)}
          onAdded={result => {
            setSheet(null);
            toast(t('listAddedResult', result));
            void reload();
            onChanged();
          }}
        />
      )}
      {sheet?.kind === 'entry' && (
        <EntryDrawer
          entry={sheet.entry}
          title={titleOf(sheet.entry)}
          canEdit={canEdit}
          busy={busy}
          error={error}
          editionName={editionName}
          onRelease={setRelease}
          onClose={() => setSheet(null)}
          onSave={(notes, preferred) =>
            void edit(
              { action: 'annotate', entry_id: sheet.entry.id, notes, preferred_release_id: preferred },
              { revision: sheet.revision },
            ).then(ok => {
              if (ok) setSheet(null);
            })
          }
        />
      )}
      {sheet?.kind === 'delete' && (
        <DeleteListDrawer
          name={list.name}
          count={list.total}
          busy={busy}
          error={error}
          onClose={() => setSheet(null)}
          onDelete={() =>
            void edit({ action: 'delete' }, { revision: list.revision }).then(ok => {
              if (!ok) return;
              setSheet(null);
              toast(t('listDeletedToast', { name: list.name }));
              back();
            })
          }
        />
      )}
    </div>
  );
}
