import { useContext } from 'react';
import { CatalogGenerationContext } from '../../core/useOwnedWorks';
import { useEditionLabels } from '../work/useEditionLabels';
import { EditionChoice } from '../work/EditionChoice';
import { useOwnedWorks, OwnedWorksNotice } from '../../core/useOwnedWorks';
import { ListWorkChoice } from './ListWorkChoice';
import { ListCover } from './ListCover';
import { ListMergeHistory, type ListVariant } from './ListMergeHistory';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Layers } from 'lucide-react';
import { api, type Work } from '../../core/api';
type Summary = {
  cover_keys?: string[];
  id: string;
  name: string;
  description: string;
  revision: number;
  count: number;
  pinned: boolean;
  deleted: boolean;
};
type Entry = {
  work_key?: string;
  id: string;
  title: string;
  current_title?: string;
  notes: string;
  position: number;
  reference_state: string;
  local_files?: 'available' | 'missing' | 'none';
  local_work_id?: string;
  merged_into?: string | null;
  preferred_release_id?: string | null;
  merge_variants?: ListVariant[];
};
type Detail = Summary & { entries: Entry[]; total: number; next_after: number | null };
export function ListsPanel({
  canWrite,
  safe = true,
  onOpen,
}: {
  canWrite: boolean;
  safe?: boolean;
  onOpen?: (key: string, title: string) => void;
}) {
  const generation = useContext(CatalogGenerationContext),
    loadedGeneration = useRef(-1);
  const { t } = useTranslation(),
    gate = useRef(false),
    request = useRef({ key: '', id: '' }),
    createId = useRef(crypto.randomUUID()),
    drag = useRef<{ list: string; revision: number; entry: string } | null>(null);
  const [removal, setRemoval] = useState<{ source: Detail; entry: Entry } | null>(null),
    [moveDraft, setMoveDraft] = useState<{ source: Detail; entry: Entry; position: string } | null>(null),
    [entryDraft, setEntryDraft] = useState<{
      source: Detail;
      entry: Entry;
      notes: string;
      release: string;
    } | null>(null),
    [rows, setRows] = useState<Summary[]>([]),
    [next, setNext] = useState<string | null>(null),
    [detail, setDetail] = useState<Detail | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [name, setName] = useState(''),
    [work, setWork] = useState<Work | null>(null),
    [draft, setDraft] = useState<{
      source: Detail;
      action: 'update' | 'duplicate' | 'delete';
      name: string;
      description: string;
      pinned: boolean;
    } | null>(null);
  const [entryTrail, setEntryTrail] = useState<(number | null)[]>([null]);
  const memberList = useRef<HTMLOListElement>(null),
    focusMembers = useRef(false);
  useEffect(() => {
    if (focusMembers.current && memberList.current) {
      focusMembers.current = false;
      memberList.current.focus({ preventScroll: true });
      memberList.current.scrollIntoView({ block: 'start' });
    }
  }, [detail]);
  const coverKeys = rows.flatMap(row => (row.cover_keys || []).slice(0, 4));
  const localCovers = useOwnedWorks(
    coverKeys.filter(key => key.startsWith('local:')).map(key => key.slice(6)),
    !detail,
    true,
  );
  const providerCovers = useOwnedWorks(
    coverKeys.filter(key => key.startsWith('vndb:')).map(key => key.slice(5)),
    !detail,
  );
  const coverWorks = [...localCovers.works, ...providerCovers.works];
  const labelEntries = entryDraft ? [entryDraft.entry] : detail?.entries || [];
  const labelIds = labelEntries
    .flatMap(entry => [
      entry.preferred_release_id,
      ...(entry.merge_variants || []).map(v => v?.preferred_release_id),
    ])
    .filter((id): id is string => !!id);
  if (entryDraft?.release) labelIds.push(entryDraft.release);
  const editionLabels = useEditionLabels(labelIds, true, detail?.revision);
  const editionName = (id: string) =>
    editionLabels.labels[id] ||
    (editionLabels.loading || editionLabels.error ? id : t('listUnavailableEdition', { id }));
  async function run(fn: () => Promise<void>) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  async function index(after?: string) {
    const result = await api<{ lists: Summary[]; next_after: string | null }>(
      `/lists?include_deleted=${canWrite}${after ? '&after=' + encodeURIComponent(after) : ''}`,
    );
    setRows(old => (after ? [...old, ...result.lists] : result.lists));
    setNext(result.next_after);
  }
  async function open(id: string, more = false) {
    const trail = more && detail && detail.next_after !== null ? [...entryTrail, detail.next_after] : [null];
    const cursor = trail.at(-1);
    const params =
      more && detail ? '?revision=' + detail.revision + (cursor !== null ? '&after=' + cursor : '') : '';
    const result = await api<Detail>(`/lists/${encodeURIComponent(id)}${params}`);
    focusMembers.current = more;
    setDetail(result);
    setEntryTrail(trail);
  }
  async function previousEntries() {
    if (!detail || entryTrail.length < 2) return;
    const trail = entryTrail.slice(0, -1),
      cursor = trail.at(-1);
    const result = await api<Detail>(
      `/lists/${encodeURIComponent(detail.id)}?revision=${detail.revision}${cursor !== null ? '&after=' + cursor : ''}`,
    );
    focusMembers.current = true;
    setDetail(result);
    setEntryTrail(trail);
  }
  useEffect(() => {
    if (busy || draft || entryDraft || moveDraft || removal || loadedGeneration.current === generation)
      return;
    loadedGeneration.current = generation;
    void run(async () => {
      await index();
      if (detail) await open(detail.id);
    });
  }, [generation, busy, !!draft, !!entryDraft, !!moveDraft, !!removal]);
  async function edit(id: string, revision: number, edit: object) {
    const body = { revision, edit },
      key = JSON.stringify([id, body]);
    if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() };
    const result = await api<{ id: string }>(`/lists/${encodeURIComponent(id)}`, {
      ...body,
      request_id: request.current.id,
    });
    await open(result.id);
    await index();
    return result;
  }
  return (
    <section className="lists-page">
      <header className="panel-heading">
        <h2>{t('lists')}</h2>
        <button
          disabled={busy || !!draft || !!entryDraft || !!moveDraft || !!removal}
          onClick={() => {
            editionLabels.retry();
            void run(() => (detail ? open(detail.id) : index()));
          }}
        >
          {t('refreshView')}
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">{t('loading')}</p>}
      {editionLabels.loading && labelIds.length > 0 && <p role="status">{t('loading')}</p>}
      {editionLabels.error && (
        <div role="alert">
          <p>{editionLabels.error}</p>
          <button type="button" disabled={busy} onClick={editionLabels.retry}>
            {t('retry')}
          </button>
        </div>
      )}
      {removal ? (
        <section className="list-editor">
          <h2>{t('listRemoveEntry')}</h2>
          <p>{t('listRemoveImpact', { title: removal.entry.current_title || removal.entry.title })}</p>
          {removal.entry.notes && <blockquote>{removal.entry.notes}</blockquote>}
          <div className="inline">
            <button disabled={busy} onClick={() => setRemoval(null)}>
              {t('cancel')}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await edit(removal.source.id, removal.source.revision, {
                    action: 'remove',
                    entry_id: removal.entry.id,
                  });
                  setRemoval(null);
                })
              }
            >
              {t('listConfirmRemove')}
            </button>
          </div>
        </section>
      ) : moveDraft ? (
        <form
          className="list-editor"
          onSubmit={e => {
            e.preventDefault();
            const position = Number(moveDraft.position);
            if (!Number.isInteger(position) || position < 1 || position > moveDraft.source.total) return;
            void run(async () => {
              await edit(moveDraft.source.id, moveDraft.source.revision, {
                action: 'move',
                entry_id: moveDraft.entry.id,
                position,
              });
              setMoveDraft(null);
            });
          }}
        >
          <h2>{moveDraft.entry.current_title || moveDraft.entry.title}</h2>
          <label>
            {t('listPosition')}
            <input
              aria-label={t('listPosition')}
              autoFocus
              type="number"
              min={1}
              max={moveDraft.source.total}
              step={1}
              required
              disabled={busy}
              value={moveDraft.position}
              onChange={e => setMoveDraft({ ...moveDraft, position: e.target.value })}
            />
          </label>
          <div className="inline">
            <button type="button" disabled={busy} onClick={() => setMoveDraft(null)}>
              {t('cancel')}
            </button>
            <button disabled={busy}>{t('listMove')}</button>
          </div>
        </form>
      ) : entryDraft ? (
        <form
          className="list-editor"
          onSubmit={e => {
            e.preventDefault();
            void run(async () => {
              await edit(entryDraft.source.id, entryDraft.source.revision, {
                action: 'annotate',
                entry_id: entryDraft.entry.id,
                notes: entryDraft.notes,
                preferred_release_id: entryDraft.release || null,
              });
              setEntryDraft(null);
            });
          }}
        >
          <h2>{entryDraft.entry.current_title || entryDraft.entry.title}</h2>
          <ListMergeHistory
            variants={entryDraft.entry.merge_variants}
            editionName={editionName}
            busy={busy}
            onNotes={notes => setEntryDraft({ ...entryDraft, notes })}
            onEdition={release => setEntryDraft({ ...entryDraft, release })}
          />
          <label>
            {t('listEntryNotes')}
            <textarea
              aria-label={t('listEntryNotes')}
              autoFocus
              maxLength={10000}
              disabled={busy}
              value={entryDraft.notes}
              onChange={e => setEntryDraft({ ...entryDraft, notes: e.target.value })}
            />
          </label>
          <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0 }}>
            {entryDraft.entry.local_work_id ? (
              <EditionChoice
                key={entryDraft.entry.id}
                workId={entryDraft.entry.local_work_id}
                value={entryDraft.release || null}
                selectedLabel={entryDraft.release ? editionName(entryDraft.release) : undefined}
                onChange={release => setEntryDraft({ ...entryDraft, release: release || '' })}
                onLabels={() => {}}
              />
            ) : (
              <label>
                {t('listEntryEdition')}
                <select
                  value={entryDraft.release}
                  onChange={e => setEntryDraft({ ...entryDraft, release: e.target.value })}
                >
                  <option value="">{t('listNoOverride')}</option>
                  {entryDraft.release && (
                    <option value={entryDraft.release}>{editionName(entryDraft.release)}</option>
                  )}
                </select>
              </label>
            )}
          </fieldset>
          <div className="inline">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEntryDraft(null);
                setError('');
              }}
            >
              {t('cancel')}
            </button>
            <button disabled={busy}>{t('listSave')}</button>
          </div>
        </form>
      ) : draft ? (
        <form
          className="list-editor"
          onSubmit={e => {
            e.preventDefault();
            void run(async () => {
              const payload =
                draft.action === 'delete'
                  ? { action: 'delete' }
                  : draft.action === 'duplicate'
                    ? { action: 'duplicate', name: draft.name }
                    : {
                        action: 'update',
                        name: draft.name,
                        description: draft.description,
                        pinned: draft.pinned,
                      };
              await edit(draft.source.id, draft.source.revision, payload);
              setDraft(null);
            });
          }}
        >
          <h2>{t('listAction_' + draft.action)}</h2>
          {draft.action === 'delete' ? (
            <p>{t('listDeleteImpact', { name: draft.source.name, count: draft.source.total })}</p>
          ) : (
            <>
              <label>
                {t('listName')}
                <input
                  autoFocus
                  required
                  maxLength={80}
                  disabled={busy}
                  value={draft.name}
                  onChange={e => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              {draft.action === 'update' && (
                <>
                  <label>
                    {t('listDescription')}
                    <textarea
                      maxLength={10000}
                      disabled={busy}
                      value={draft.description}
                      onChange={e => setDraft({ ...draft, description: e.target.value })}
                    />
                  </label>
                  <label className="inline">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={draft.pinned}
                      onChange={e => setDraft({ ...draft, pinned: e.target.checked })}
                    />
                    {t('listPinned')}
                  </label>
                </>
              )}
            </>
          )}
          <div className="inline">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setError('');
              }}
            >
              {t('cancel')}
            </button>
            <button disabled={busy || (draft.action !== 'delete' && !draft.name.trim())}>
              {t(draft.action === 'delete' ? 'tagConfirmDelete' : 'listSave')}
            </button>
          </div>
        </form>
      ) : detail ? (
        <>
          <button disabled={busy} onClick={() => setDetail(null)}>
            {t('listBack')}
          </button>
          <h2>{detail.name}</h2>
          <p>{detail.description}</p>
          <p>
            {t('listCount', { count: detail.total })}
            {detail.pinned ? ' · ' + t('listPinned') : ''}
          </p>
          {canWrite && (
            <div className="inline">
              {detail.deleted ? (
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await edit(detail.id, detail.revision, { action: 'restore' });
                    })
                  }
                >
                  {t('listRestore')}
                </button>
              ) : (
                (['update', 'duplicate', 'delete'] as const).map(action => (
                  <button
                    key={action}
                    disabled={busy}
                    onClick={() =>
                      setDraft({
                        source: detail,
                        action,
                        name: action === 'duplicate' ? t('listCopyName', { name: detail.name }) : detail.name,
                        description: detail.description,
                        pinned: !!detail.pinned,
                      })
                    }
                  >
                    {t('listAction_' + action)}
                  </button>
                ))
              )}
            </div>
          )}
          {canWrite && !detail.deleted && (
            <form
              className="inline"
              onSubmit={e => {
                e.preventDefault();
                const selected = work;
                if (selected)
                  void run(async () => {
                    await edit(detail.id, detail.revision, {
                      action: 'add',
                      members: [{ work_key: 'local:' + selected.id, title: selected.title }],
                    });
                  });
              }}
            >
              <ListWorkChoice disabled={busy} value={work} onChange={setWork} />
              <button disabled={busy || !work}>{t('listAdd')}</button>
            </form>
          )}
          <ol
            ref={memberList}
            tabIndex={-1}
            aria-label={detail.name}
            className="list-members"
            style={{ scrollMarginTop: '7rem' }}
          >
            {detail.entries.map(entry => (
              <li
                key={entry.id}
                value={entry.position}
                onDragOver={e => {
                  if (canWrite && !detail.deleted && !busy && drag.current?.list === detail.id) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                  }
                }}
                onDrop={e => {
                  e.preventDefault();
                  const source = drag.current;
                  drag.current = null;
                  if (
                    !canWrite ||
                    detail.deleted ||
                    busy ||
                    !source ||
                    source.list !== detail.id ||
                    source.entry === entry.id
                  )
                    return;
                  void run(async () => {
                    await edit(source.list, source.revision, {
                      action: 'move',
                      entry_id: source.entry,
                      position: entry.position,
                    });
                  });
                }}
              >
                <div>
                  <strong>
                    {onOpen && (entry.work_key || entry.local_work_id) ? (
                      <button
                        className="metadata-link"
                        onClick={() =>
                          onOpen(
                            entry.merged_into
                              ? 'local:' + entry.merged_into
                              : entry.local_work_id
                                ? 'local:' + entry.local_work_id
                                : entry.work_key!,
                            entry.current_title || entry.title,
                          )
                        }
                      >
                        {entry.current_title || entry.title}
                      </button>
                    ) : (
                      entry.current_title || entry.title
                    )}
                  </strong>
                  <p>{entry.notes}</p>
                  <ListMergeHistory variants={entry.merge_variants} editionName={editionName} />
                  {entry.preferred_release_id && (
                    <small>
                      {t('listEntryEdition')}: {editionName(entry.preferred_release_id)}
                    </small>
                  )}
                  {['external', 'missing', 'merged'].includes(entry.reference_state) && (
                    <small>{t('listState_' + entry.reference_state)}</small>
                  )}
                  {entry.local_files && entry.local_files !== 'available' && (
                    <small className="pill partial">{t('listFiles_' + entry.local_files)}</small>
                  )}
                </div>
                {canWrite && !detail.deleted && (
                  <div className="inline">
                    <button
                      disabled={busy}
                      draggable={!busy}
                      aria-label={t('listDrag', { title: entry.title })}
                      onDragStart={e => {
                        drag.current = { list: detail.id, revision: detail.revision, entry: entry.id };
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', entry.id);
                      }}
                      onDragEnd={() => {
                        drag.current = null;
                      }}
                    >
                      ↕
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        setMoveDraft({ source: detail, entry, position: String(entry.position) })
                      }
                    >
                      {t('listMoveTo')}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        setEntryDraft({
                          source: detail,
                          entry,
                          notes: entry.notes,
                          release: entry.preferred_release_id || '',
                        })
                      }
                    >
                      {t('listEditEntry')}
                    </button>
                    <button disabled={busy} onClick={() => setRemoval({ source: detail, entry })}>
                      {t('listRemoveEntry')}
                    </button>
                    <button
                      aria-label={t('listMoveUp', { title: entry.title })}
                      disabled={busy || entry.position === 1}
                      onClick={() =>
                        void run(async () => {
                          await edit(detail.id, detail.revision, {
                            action: 'move',
                            entry_id: entry.id,
                            position: entry.position - 1,
                          });
                        })
                      }
                    >
                      ↑
                    </button>
                    <button
                      aria-label={t('listMoveDown', { title: entry.title })}
                      disabled={busy || entry.position === detail.total}
                      onClick={() =>
                        void run(async () => {
                          await edit(detail.id, detail.revision, {
                            action: 'move',
                            entry_id: entry.id,
                            position: entry.position + 1,
                          });
                        })
                      }
                    >
                      ↓
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <nav className="list-pagination inline" aria-label={t('lists')}>
            <button disabled={busy || entryTrail.length === 1} onClick={() => void run(previousEntries)}>
              {t('previousPage')}
            </button>
            <span>{entryTrail.length}</span>
            <button
              disabled={busy || detail.next_after === null}
              onClick={() => void run(() => open(detail.id, true))}
            >
              {t('nextPage')}
            </button>
          </nav>
        </>
      ) : (
        <>
          {canWrite && (
            <form
              className="inline"
              onSubmit={e => {
                e.preventDefault();
                if (name.trim())
                  void run(async () => {
                    await edit(createId.current, 0, { action: 'create', name: name.trim() });
                    createId.current = crypto.randomUUID();
                    setName('');
                  });
              }}
            >
              <label>
                {t('listName')}
                <input
                  disabled={busy}
                  maxLength={80}
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                />
              </label>
              <button disabled={busy || !name.trim()}>{t('listCreate')}</button>
            </form>
          )}
          {!rows.length && !busy && !error && (
            <div className="empty list-empty">
              <Layers size={34} strokeWidth={1.2} aria-hidden="true" />
              <p>{t('listEmpty')}</p>
            </div>
          )}
          <OwnedWorksNotice state={localCovers} />
          <OwnedWorksNotice state={providerCovers} />
          <div className="list-index">
            {rows.map(row => (
              <button disabled={busy} key={row.id} onClick={() => void run(() => open(row.id))}>
                <ListCover keys={row.cover_keys} works={coverWorks} safe={safe} />
                <strong>{row.name}</strong>
                <span>
                  {t('listCount', { count: row.count })}
                  {row.deleted ? ' · ' + t('tagDeleted') : ''}
                </span>
                <p>{row.description}</p>
              </button>
            ))}
          </div>
          {next && (
            <button disabled={busy} onClick={() => void run(() => index(next))}>
              {t('listMore')}
            </button>
          )}
        </>
      )}
    </section>
  );
}
