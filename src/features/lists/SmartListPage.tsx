import { useMemo, useState, type RefObject } from 'react';
import {
  Download,
  ImageIcon,
  ListPlus,
  ListX,
  MoreHorizontal,
  PencilLine,
  RefreshCw,
  SearchX,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import type { Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { EmptyState, Notice, Skeleton, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { useSettle } from '../../ui/motion';
import { PageBar } from '../../ui/PageBar';
import { titleFor } from '../library/library';
import { WorkCard } from '../library/WorkCard';
import { useOpenFiles } from '../work/useOpenFiles';
import { useQuickEdit } from '../work/useQuickEdit';
import { AddToList } from './AddToList';
import { CoverDrawer } from './CoverDrawer';
import { DeleteListDrawer } from './DeleteListDrawer';
import { exportList } from './exportList';
import { ListEntryCard } from './ListEntryCard';
import { ListHeader } from './ListHeader';
import { ListMenu } from './ListMenu';
import { ListRow, ListRows } from './ListRows';
import { ListToolbar } from './ListToolbar';
import { ago, progressOf, type Row } from './listView';
import { LoadMore } from './LoadMore';
import { faceKeys, faceOf, rememberList, useReceipts, useWorksByKey } from './lists';
import { useLists } from './ListsProvider';
import { PickBar, usePicking } from './picking';
import { ReferenceCard } from './ReferenceCard';
import { SmartListDrawer } from './SmartListDrawer';
import { summarizeRule } from './smartLists';
import { useRuleOptions } from './useRuleOptions';
import { useListView } from './useListView';
import { useSmartList } from './useSmartList';

/** A list filled by rules: the rules in words, the works they found, and what they could not judge. */
export function SmartListPage({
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
    summary = shelf?.find(other => other.id === id && other.smart);
  const smart = useSmartList(id, generation, canWrite, active);
  const { list, result, computing } = smart;
  const { options, ready } = useRuleOptions(generation, active);
  const entries = useMemo(() => result?.entries || [], [result]);
  const { works, settled } = useWorksByKey(
    [...entries.map(entry => entry.work_key), ...(summary?.cover ? faceKeys(summary) : [])],
    generation,
    active,
  );
  const rows = useMemo(
    () =>
      entries.map((entry, index): Row & { key: string } => {
        const work = works.get(entry.work_key);
        return {
          work,
          id: entry.work_key,
          key: entry.work_key,
          position: index + 1,
          title: work ? titleFor(work, titleMode) : entry.title,
          notes: '',
        };
      }),
    [entries, works, titleMode],
  );
  const complete = !!result && result.next_after == null;
  const known = rows.every(row => settled.has(row.id));
  const look = useListView(rows, { source: result, complete, known, readAll: () => void smart.more(true) });
  const picking = usePicking(look.shown, { complete, readAll: () => smart.more(true) });
  const chosen = rows.filter(row => picking.ids.has(row.id));
  const grid = useSettle<HTMLElement>(look.view + look.shown.map(row => row.id).join());
  const [sheet, setSheet] = useState<'edit' | 'delete' | 'convert' | 'cover' | 'send' | null>(null),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('');
  if (!list || !result)
    return smart.loadError ? (
      <>
        <PageBar title={t('lists')} onBack={back} />
        <EmptyState
          icon={<ListX size={28} />}
          title={t('listGone')}
          action={<Button onClick={() => void smart.load(true)}>{t('retry')}</Button>}
        >
          {smart.loadError.includes('no rows') ? t('listGoneHint') : smart.loadError}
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
  const repair = list.needs_repair || result.needs_repair;
  const canEdit = canWrite && !list.deleted;
  const change = async (action: 'delete' | 'restore') => {
    setBusy(true);
    const ok = await smart.change({ action });
    setBusy(false);
    if (!ok) return;
    setSheet(null);
    onChanged();
    toast(t(action === 'delete' ? 'listDeletedToast' : 'listRestored', { name: list.name }));
    if (action === 'delete') back();
  };
  const save = () => {
    setFailure('');
    exportList(list, true, t).then(
      name => toast(t('listExported', { name })),
      e => setFailure(e instanceof Error ? e.message : String(e)),
    );
  };
  const onStatus = canWrite ? (work: Work, status: string) => void quickEdit(work, { status }) : undefined;
  const items = look.shown.map(row => {
    const { id: key, work, title } = row;
    const outside = key.startsWith('vndb:'),
      missing = !work && settled.has(key);
    const pick = canEdit ? picking.of(key) : undefined;
    const reference = missing && outside ? () => openReference({ id: key.slice(5), title }) : undefined;
    if (look.view === 'rows')
      return (
        <ListRow
          key={key}
          row={row}
          id={work?.id || (outside ? key.slice(5) : key)}
          columns={look.columns.filter(column => column !== 'added')}
          safe={safe}
          state={missing ? t(outside ? 'listState_external' : 'listState_missing') : undefined}
          onOpen={work ? () => openWork(work) : reference}
          onStatus={onStatus}
          pick={pick}
        />
      );
    return (
      <ListEntryCard key={key} id={key} title={title} pick={pick}>
        {work ? (
          <WorkCard
            work={work}
            safe={safe}
            titleMode={titleMode}
            onOpen={openWork}
            onFiles={(item: Work) => void files.open(item)}
            onStatus={onStatus}
          />
        ) : missing ? (
          <ReferenceCard id={key} title={title} gone={!outside} onOpen={reference} />
        ) : (
          <Skeleton className="skeleton-cover" />
        )}
      </ListEntryCard>
    );
  });
  const problem = result.update_error || smart.error || smart.loadError;
  return (
    <div className="list-page">
      <ListHeader
        name={list.name}
        description={list.description}
        pinned={list.pinned}
        {...(summary?.cover
          ? faceOf(summary, works)
          : { works: rows.flatMap(row => row.work || []).slice(0, 4) })}
        waiting={!known}
        progress={result.computed && complete && known ? progressOf(rows, result.total || 0) : null}
        safe={safe}
        facts={
          <>
            <span className="smart-mark">
              <Sparkles size={13} aria-hidden="true" />
              {t('smartBadge')}
            </span>
            {result.computed && <span>{t('listCount', { count: result.total })}</span>}
            {result.computed && (
              <span title={new Date(result.created! * 1000).toLocaleString(i18n.language)}>
                {t('smartUpdated', { time: ago(result.created!, i18n.language) })}
              </span>
            )}
          </>
        }
        actions={
          <>
            {canEdit && (
              <Button icon={<PencilLine size={16} />} disabled={computing} onClick={() => setSheet('edit')}>
                {t('smartEdit')}
              </Button>
            )}
            <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />}>
              {close => (
                <ListMenu list={summary} close={close}>
                  {folder => {
                    const item = (act: () => void) => () => {
                      close();
                      act();
                    };
                    return (
                      <>
                        {canEdit && (
                          <>
                            <MenuItem
                              icon={<RefreshCw size={16} />}
                              disabled={computing || repair}
                              onSelect={item(() => void smart.compute(list.revision))}
                            >
                              {t('smartCompute')}
                            </MenuItem>
                            {folders && summary && (
                              <MenuItem
                                icon={<ImageIcon size={16} />}
                                onSelect={item(() => {
                                  setSheet('cover');
                                  void smart.more(true);
                                })}
                              >
                                {t('listCoverChange')}
                              </MenuItem>
                            )}
                            {folder}
                            <MenuItem
                              icon={<ListPlus size={16} />}
                              disabled={
                                !result.computed || !result.total || repair || result.definition_changed
                              }
                              onSelect={item(() => setSheet('convert'))}
                            >
                              {t('smartConvert')}
                            </MenuItem>
                          </>
                        )}
                        <MenuItem
                          icon={<Download size={16} />}
                          disabled={!result.computed}
                          onSelect={item(save)}
                        >
                          {t('listExport')}
                        </MenuItem>
                        {canEdit && (
                          <>
                            <hr />
                            <MenuItem
                              icon={<Trash2 size={16} />}
                              danger
                              onSelect={item(() => setSheet('delete'))}
                            >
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
      >
        {ready && (
          <p className="rule-summary">{summarizeRule(list.definition.rule, t, options, i18n.language)}</p>
        )}
      </ListHeader>
      <div className="page list-body">
        {list.deleted && (
          <Notice
            action={
              canWrite && (
                <Button size="s" loading={busy} onClick={() => void change('restore')}>
                  {t('listRestore')}
                </Button>
              )
            }
          >
            {t('listDeletedNotice')}
          </Notice>
        )}
        {repair && (
          <Notice
            tone="warn"
            action={
              canEdit && (
                <Button size="s" onClick={() => setSheet('edit')}>
                  {t('smartEdit')}
                </Button>
              )
            }
          >
            {t('smartRepair')}
          </Notice>
        )}
        {problem && !sheet && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={() => void smart.load(true)}>
                {t('refreshView')}
              </Button>
            }
          >
            {problem}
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
        {smart.offline && <Notice tone="warn">{t('smartUpdatesOffline')}</Notice>}
        {computing ? (
          <Notice
            action={
              <Button size="s" onClick={smart.cancel}>
                {t('smartCancelCompute')}
              </Button>
            }
          >
            {t('smartComputing')}
          </Notice>
        ) : result.newer_available ? (
          <Notice
            action={
              <Button size="s" onClick={() => void smart.load(true)}>
                {t('smartShowNewResults')}
              </Button>
            }
          >
            {t('smartNewResults')}
          </Notice>
        ) : (
          result.definition_changed && !repair && <Notice>{t('smartDefinitionChanged')}</Notice>
        )}
        {!!result.unknown_count && (
          <details className="unknown-note">
            <summary>{t('smartUnknown', { count: result.unknown_count })}</summary>
            <p>{t('smartUnknownWhy')}</p>
          </details>
        )}
        {picking.active ? (
          <PickBar
            count={chosen.length}
            all={look.arranged ? look.shown.length : result.total || 0}
            busy={picking.reading}
            onAll={picking.chooseAll}
            onLeave={picking.leave}
          >
            <Button icon={<ListPlus size={16} />} disabled={!chosen.length} onClick={() => setSheet('send')}>
              {t('listAdd')}
            </Button>
          </PickBar>
        ) : (
          entries.length > 0 && (
            <ListToolbar look={look} dated={false} onSelect={canEdit ? picking.start : undefined} />
          )
        )}
        {result.computed && !entries.length ? (
          <EmptyState compact icon={<SearchX size={28} />} title={t('smartNoMatches')}>
            {canEdit ? t('smartNoMatchesHint') : undefined}
          </EmptyState>
        ) : !result.computed && !computing && !repair ? (
          <p className="hint">{t('smartNotComputed')}</p>
        ) : entries.length > 0 && !items.length ? (
          <EmptyState
            compact
            icon={<SearchX size={28} />}
            title={t('listNoneFound')}
            action={<Button onClick={() => look.setQuery('')}>{t('clearSearch')}</Button>}
          />
        ) : look.view === 'rows' ? (
          entries.length > 0 && (
            <ListRows
              label={list.name}
              columns={look.columns.filter(column => column !== 'added')}
              sort={look.sort}
              onSort={look.turn}
              menus={false}
              picking={picking.active}
              body={grid as RefObject<HTMLDivElement | null>}
            >
              {items}
            </ListRows>
          )
        ) : (
          <ol
            ref={grid as RefObject<HTMLOListElement | null>}
            data-picking={picking.active || undefined}
            className="work-grid list-grid"
            aria-label={list.name}
          >
            {items}
          </ol>
        )}
        {result.next_after != null && !look.arranged && (
          <LoadMore
            shown={entries.length}
            total={result.total || 0}
            loading={smart.loadingMore}
            onMore={() => void smart.more()}
          />
        )}
      </div>
      {sheet === 'edit' && (
        <SmartListDrawer
          list={list}
          onClose={() => setSheet(null)}
          onSaved={() => {
            setSheet(null);
            void smart.load(false);
            onChanged();
          }}
        />
      )}
      {sheet === 'send' && (
        <AddToList
          members={chosen.map(({ key, title }) => ({ work_key: key, title }))}
          onClose={() => {
            setSheet(null);
            picking.leave();
          }}
        />
      )}
      {sheet === 'cover' && summary && (
        <CoverDrawer list={summary} rows={rows} safe={safe} onClose={() => setSheet(null)} />
      )}
      {sheet === 'convert' && (
        <ConvertDrawer
          id={id}
          name={list.name}
          snapshot={result.snapshot!}
          total={result.total!}
          onClose={() => setSheet(null)}
          onSaved={next => {
            setSheet(null);
            onChanged();
            rememberList(next);
            toast(t('listCopied'));
            openList({ id: next, smart: false });
          }}
        />
      )}
      {sheet === 'delete' && (
        <DeleteListDrawer
          name={list.name}
          busy={busy}
          error={smart.error}
          onClose={() => setSheet(null)}
          onDelete={() => void change('delete')}
        />
      )}
    </div>
  );
}

/** Freezes exactly the works on screen into a hand-made list. The smart list stays. */
function ConvertDrawer({
  id,
  name: original,
  snapshot,
  total,
  onClose,
  onSaved,
}: {
  id: string;
  name: string;
  snapshot: string;
  total: number;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { t } = useTranslation();
  const post = useReceipts();
  const [name, setName] = useState(original),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const convert = async () => {
    setBusy(true);
    setError('');
    try {
      const body = { snapshot, expected_total: total, name: name.trim() };
      onSaved((await post(`/smart-lists/${encodeURIComponent(id)}/to-manual`, body)).id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t('smartConvert')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" form="convert-list" loading={busy} disabled={!name.trim()}>
            {t('smartConfirmConvert')}
          </Button>
        </>
      }
    >
      <form
        id="convert-list"
        className="list-form"
        onSubmit={e => {
          e.preventDefault();
          if (name.trim()) void convert();
        }}
      >
        <p>{t('smartConvertCount', { count: total })}</p>
        <label>
          {t('listName')}
          <input
            data-autofocus
            required
            maxLength={80}
            disabled={busy}
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </label>
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
