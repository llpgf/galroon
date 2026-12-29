import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Combine,
  FolderInput,
  FolderOpen,
  LoaderCircle,
  MoreHorizontal,
  ShieldCheck,
  Tags,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, bytes, folder, isLocalDesktop, type Binding, type Resource, type Work } from '../../core/api';
import { coreText } from '../../core/coreText';
import { useOwnedWorks } from '../../core/useOwnedWorks';
import { LANGUAGES } from '../../i18n/languages';
import { Button, IconButton } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { plainPath } from '../../ui/PathText';
import { MenuItem, Popover } from '../../ui/Menu';
import { ROLE_ICONS } from '../work/QuickFiles';
import type { WorkAssets } from '../work/useWorkAssets';
import { useCatalog, useTrial } from '../../app/catalog';
import { sampleDestination } from '../trial/sample';
import { TrialFiles } from '../trial/TrialFiles';
import {
  clearBatchResult,
  fileBatch,
  finishBatch,
  stopBatch,
  tidyBatch,
  undoLastBatch,
  useBatchRun,
} from './batchRun';
import {
  byWork,
  filingPath,
  isLong,
  UNDO_ALONE,
  type BatchCandidates,
  type BatchItem,
  type UnmatchedItem,
} from './organizeBatch';
import { applyKinds, loadKinds, ROLES, type KindSuggestion } from './resourceKinds';

const sum = (items: { bytes: number }[]) => items.reduce((n, item) => n + item.bytes, 0);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Everything matched but not filed yet, by work, with the folder each part will move to. Every part still goes
 * through its own checked plan, so each one can be put back.
 */
export function FileStage({
  found,
  loadError,
  hideArt,
  unmatched,
  onReload,
  onChanged,
  onWork,
  onMatch,
  onGroup,
  onPreview,
  onKinds,
  onUnmatched,
}: {
  found: BatchCandidates | null;
  loadError: string;
  hideArt: boolean;
  unmatched: number;
  onReload: () => Promise<void>;
  onChanged: () => Promise<void>;
  onWork: (work: Work) => void;
  onMatch: (r: Resource) => void;
  onGroup: (r: Resource) => void;
  onPreview: (r: Resource) => void;
  onKinds: () => void;
  onUnmatched: () => void;
}) {
  const { t } = useTranslation();
  const { run, moved, result, undone, error: runError, lastPlans } = useBatchRun();
  // What was left out is remembered rather than what was chosen, so anything new is included.
  const [skipped, setSkipped] = useState<string[]>([]),
    // Files without a work are the other way round: they stay unless someone picks them.
    [picks, setPicks] = useState<string[]>([]),
    [saving, setSaving] = useState<string[]>([]),
    [picked, setDestination] = useState<string>(),
    [readAll, setReadAll] = useState(false),
    [tidying, setTidying] = useState(false),
    [naming, setNaming] = useState(false),
    [error, setError] = useState('');
  const items = found?.items || [];
  const groups = useMemo(() => byWork(items), [items]);
  const works = useKnownWorks(groups.map(g => g.work_id));
  const kinds = useKinds(items);
  const loose = found?.unmatched || [];
  const matched = items.filter(item => !skipped.includes(item.resource_id));
  const chosen = [...matched, ...loose.filter(item => picks.includes(item.resource_id))];
  const { roots } = useCatalog();
  const destination = picked ?? sampleDestination(roots, useTrial()?.sample);
  const target = (found?.managed_root || destination).trim();
  const busy = !!run;
  const layout = found?.layout;
  const file = (list: (BatchItem | UnmatchedItem)[]) =>
    void fileBatch(list, target, after, readAll, layout?.language);
  const nameFolders = async (language: string) => {
    setNaming(true);
    setError('');
    try {
      await api('/filing', { language });
      await onReload();
    } catch (e) {
      setError(message(e));
    } finally {
      setNaming(false);
    }
  };

  const toggle = (ids: string[], on: boolean) =>
    setSkipped(list => (on ? list.filter(id => !ids.includes(id)) : [...new Set([...list, ...ids])]));
  const after = async () => {
    await onChanged();
    await onReload();
  };
  const setRoles = async (
    changes: { resource_id: string; revision: number; work_id: string; role: Binding['role'] }[],
  ) => {
    setSaving(changes.map(c => c.resource_id));
    setError('');
    try {
      await applyKinds(changes);
      await kinds.reload();
    } catch (e) {
      setError(message(e));
    }
    try {
      await after();
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving([]);
    }
  };
  /** The row only knows the part; its menu acts on the resource as it is now. */
  const withResource = async (item: BatchItem, fn: (r: Resource) => void) => {
    setError('');
    try {
      const { resources } = await api<WorkAssets>(`/works/${encodeURIComponent(item.work_id)}/assets`);
      const resource = resources.find(r => r.id === item.resource_id);
      if (resource) fn(resource);
      else await onReload();
    } catch (e) {
      setError(message(e));
    }
  };
  const retry = result?.failed
    .map(f => [...items, ...loose].find(item => item.resource_id === f.resource_id))
    .filter(item => !!item);

  const stayed = result?.failed.filter(f => !f.part) || [],
    parted = result?.failed.filter(f => f.part) || [];
  const reasons = (label: string, list: typeof stayed) =>
    list.length > 0 && (
      <div role="alert">
        <p>{label}</p>
        <ul>
          {[...new Set(list.map(f => f.error))].map(error => (
            <li key={error}>
              <strong>
                {list
                  .filter(f => f.error === error)
                  .map(f => f.title)
                  .join(t('listSeparator'))}
              </strong>
              <span>{coreText(t, error)}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  const left = result?.done.flatMap(d => d.left || []) || [];
  const tidy = async () => {
    setTidying(true);
    setError('');
    try {
      await tidyBatch();
    } catch (e) {
      setError(message(e));
    } finally {
      setTidying(false);
    }
  };
  const unfinished = found?.unfinished || [];
  const cutShort = unfinished.length > 0 && !run && (
    <Notice
      tone="warn"
      action={
        <Button size="s" onClick={() => void finishBatch(unfinished, after)}>
          {t('batchFinish')}
        </Button>
      }
    >
      {t('batchUnfinished', { count: unfinished.length, title: unfinished[0].title })}
    </Notice>
  );
  const report = !run && (result || undone || runError) && (
    <section className="file-report" role="status">
      <header>
        <strong data-ok={!result?.failed.length && !undone?.failed.length && !runError}>
          {result
            ? t('batchOrganizeDone', { count: result.done.length })
            : undone
              ? t('batchUndone', { count: undone.count })
              : runError}
          {result?.stopped && <> {t('batchOrganizeStopped')}</>}
        </strong>
        {!!retry?.length && !!target && (
          <Button size="s" onClick={() => file(retry)}>
            {t('batchRetryFailed')}
          </Button>
        )}
        <IconButton size="s" label={t('close')} onClick={clearBatchResult}>
          <X size={15} />
        </IconButton>
      </header>
      {reasons(t('batchOrganizeFailed', { count: stayed.length }), stayed)}
      {reasons(t('batchOrganizePart', { count: parted.length }), parted)}
      {left.length > 0 && (
        <div>
          <p>
            {t('batchLeftFolders', { count: left.length })}{' '}
            <Button size="s" loading={tidying} onClick={() => void tidy()}>
              {t('batchLeftRemove')}
            </Button>
          </p>
          <ul>
            {left.map(path => (
              <li key={path}>
                <span>{plainPath(path)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!undone?.failed.length && (
        <div role="alert">
          <p>{t('batchUndoFailed', { count: undone.failed.length })}</p>
          <ul>
            {[...new Set(undone.failed)].map(reason => (
              <li key={reason}>
                <span>{reason === UNDO_ALONE ? t('batchUndoAlone') : coreText(t, reason)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
  const undo = !run && lastPlans.length > 0 && (
    <Button variant="quiet" icon={<Undo2 size={16} />} onClick={() => void undoLastBatch(after)}>
      {t('batchUndo', { count: lastPlans.length })}
    </Button>
  );
  const failures = (loadError || error) && (
    <Notice
      tone="danger"
      action={
        <Button size="s" onClick={() => void onReload()}>
          {t('retry')}
        </Button>
      }
    >
      {loadError || error}
    </Notice>
  );
  if (!found) return <>{failures || <Skeleton className="skeleton-row" count={8} />}</>;
  if (!items.length && !loose.length && !run)
    return (
      <>
        {report}
        {failures}
        {cutShort}
        <EmptyState
          icon={<Check size={26} />}
          title={t('batchOrganizeNone')}
          action={
            <div className="row">
              {unmatched > 0 && (
                <Button variant="primary" onClick={onUnmatched}>
                  {t('fileMatchFirst', { count: unmatched })}
                </Button>
              )}
              {undo}
            </div>
          }
        >
          {t('batchOrganizeNoneHint')}
        </EmptyState>
      </>
    );
  const here = kinds.items;
  return (
    <div className="file-stage">
      {failures}
      {cutShort}
      {here.length > 0 && !run && (
        <div className="kind-tip">
          <Tags size={16} aria-hidden="true" />
          <span>{t('fileKindsTip', { count: here.length })}</span>
          <Button
            size="s"
            disabled={saving.length > 0}
            onClick={() =>
              void setRoles(
                here.map(s => ({
                  resource_id: s.resource_id,
                  revision: s.revision,
                  work_id: s.work_id,
                  role: s.suggested,
                })),
              )
            }
          >
            {t('fileKindsApply')}
          </Button>
          <Button size="s" variant="quiet" onClick={onKinds}>
            {t('fileKindsReview')}
          </Button>
        </div>
      )}
      <ul className="file-groups" aria-busy={busy}>
        {groups.map(group => {
          const ids = group.items.map(item => item.resource_id);
          const on = ids.filter(id => !skipped.includes(id)).length;
          const work = works.get(group.work_id);
          return (
            <li key={group.work_id} className="file-group">
              <div className="file-work">
                <Check3
                  label={group.work_title}
                  checked={on === ids.length}
                  some={on > 0}
                  disabled={busy}
                  onChange={checked => toggle(ids, checked)}
                />
                <Cover id={group.work_id} title={group.work_title} source={work?.cover} hidden={hideArt} />
                <div>
                  <h3 lang={titleLang(group.work_title)}>
                    {work ? (
                      <button type="button" onClick={() => onWork(work)}>
                        {group.work_title}
                      </button>
                    ) : (
                      group.work_title
                    )}
                  </h3>
                  <small>{[work?.developer, work?.released].filter(Boolean).join(' · ')}</small>
                </div>
                <span className="file-size">{bytes(sum(group.items))}</span>
              </div>
              <ul>
                {group.items.map(item => {
                  const parts = filingPath(item, !!layout);
                  const tip = kinds.of(item);
                  const name = item.title;
                  const state = moved.includes(item.resource_id)
                    ? 'moved'
                    : run?.id === item.resource_id
                      ? 'moving'
                      : undefined;
                  return (
                    <li key={item.resource_id} className="file-row" data-state={state}>
                      {state === 'moved' ? (
                        <Check size={16} aria-label={t('batchRowMoved')} />
                      ) : state === 'moving' ? (
                        <LoaderCircle className="spin" size={16} aria-label={t('batchRowMoving')} />
                      ) : (
                        <input
                          type="checkbox"
                          aria-label={name}
                          disabled={busy}
                          checked={!skipped.includes(item.resource_id)}
                          onChange={e => toggle([item.resource_id], e.target.checked)}
                        />
                      )}
                      <span className="file-name">
                        <strong title={item.path} lang={titleLang(name)}>
                          {name}
                        </strong>
                        <span
                          className="file-target"
                          lang={titleLang(parts.join(''))}
                          title={target ? `${target}/${item.target}` : item.target}
                        >
                          {parts.map((part, i) => (
                            <span key={i}>
                              {i > 0 && <ChevronRight size={12} aria-hidden="true" />}
                              <bdi>{part}</bdi>
                            </span>
                          ))}
                        </span>
                        {isLong(item, target) && <small className="file-long">{t('fileLongPath')}</small>}
                      </span>
                      {tip && !busy && (
                        <Button
                          size="s"
                          className="file-tip"
                          disabled={saving.length > 0}
                          onClick={() =>
                            void setRoles([
                              {
                                resource_id: tip.resource_id,
                                revision: tip.revision,
                                work_id: tip.work_id,
                                role: tip.suggested,
                              },
                            ])
                          }
                        >
                          {t('fileKindSet', { role: t('role_' + tip.suggested) })}
                        </Button>
                      )}
                      <label className="file-role">
                        {ROLE_ICONS[item.role]}
                        <select
                          aria-label={t('fileRoleOf', { name })}
                          value={item.role}
                          disabled={busy || item.revision === undefined || saving.length > 0}
                          onChange={e =>
                            void setRoles([
                              {
                                resource_id: item.resource_id,
                                revision: item.revision!,
                                work_id: item.work_id,
                                role: e.target.value as Binding['role'],
                              },
                            ])
                          }
                        >
                          {ROLES.map(role => (
                            <option key={role} value={role}>
                              {t('role_' + role)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <span className="file-size">{bytes(item.bytes)}</span>
                      <Popover label={t('moreActionsFor', { name })} icon={<MoreHorizontal size={17} />}>
                        {close => {
                          const act = (fn: (r: Resource) => void) => () => {
                            close();
                            void withResource(item, fn);
                          };
                          return (
                            <>
                              <MenuItem
                                icon={<ShieldCheck size={16} />}
                                disabled={busy}
                                onSelect={act(onPreview)}
                              >
                                {t('previewOne')}
                              </MenuItem>
                              <MenuItem icon={<Wand2 size={16} />} disabled={busy} onSelect={act(onMatch)}>
                                {t('changeWork')}
                              </MenuItem>
                              <MenuItem icon={<Combine size={16} />} disabled={busy} onSelect={act(onGroup)}>
                                {t('resourceGrouping')}
                              </MenuItem>
                            </>
                          );
                        }}
                      </Popover>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
      {!items.length && !run && (
        <EmptyState
          icon={<Check size={26} />}
          title={t('batchOrganizeNone')}
          action={
            <Button variant="primary" onClick={onUnmatched}>
              {t('fileMatchFirst', { count: Math.max(unmatched, loose.length) })}
            </Button>
          }
        >
          {t('batchOrganizeNoneHint')}
        </EmptyState>
      )}
      {(found.more || found.more_unmatched) && <p className="hint">{t('batchOrganizeMore')}</p>}
      {loose.length > 0 && (
        <Loose
          items={loose}
          picks={picks}
          busy={busy}
          target={target}
          moving={run?.id}
          moved={moved}
          onPick={(ids, on) =>
            setPicks(list => (on ? [...new Set([...list, ...ids])] : list.filter(id => !ids.includes(id))))
          }
        />
      )}
      <div className="file-dock" role="region" aria-label={t('stageFile')}>
        {report}
        <TrialFiles />
        {run ? (
          <>
            <div className="file-progress" role="status">
              <progress max={run.total} value={run.index} />
              <span>
                {run.waiting
                  ? t('batchWaiting')
                  : run.kind === 'undo'
                    ? t('batchUndoProgress', { current: run.index + 1, total: run.total })
                    : t('batchOrganizeProgress', {
                        current: run.index + 1,
                        total: run.total,
                        title: run.title,
                      })}
              </span>
            </div>
            {(run.kind === 'file' || run.waiting) && (
              <Button disabled={run.stopping} onClick={stopBatch}>
                {t(run.stopping ? 'batchStopping' : 'batchOrganizeStop')}
              </Button>
            )}
          </>
        ) : (
          <>
            <label className="file-all">
              <Check3
                label={t('fileSelectAll')}
                checked={!!items.length && matched.length === items.length}
                some={matched.length > 0}
                disabled={!items.length}
                onChange={on => setSkipped(on ? [] : items.map(item => item.resource_id))}
              />
              <span>
                {[
                  matched.length > 0 &&
                    t('fileTotals', {
                      count: matched.length,
                      works: new Set(matched.map(item => item.work_id)).size,
                      size: bytes(sum(matched)),
                    }),
                  chosen.length > matched.length &&
                    t('fileLooseTotals', {
                      count: chosen.length - matched.length,
                      size: bytes(sum(chosen.slice(matched.length))),
                    }),
                ]
                  .filter(Boolean)
                  .join(' · ') || t('fileNoneChosen')}
              </span>
            </label>
            {found.managed_root ? (
              <span className="file-into" title={plainPath(found.managed_root)}>
                <FolderInput size={15} aria-hidden="true" />
                <span>
                  <bdi>{plainPath(found.managed_root)}</bdi>
                </span>
              </span>
            ) : (
              <Destination value={plainPath(destination)} onChange={setDestination} onError={setError} />
            )}
            {layout && !found.managed_root && (
              <label className="file-language">
                {t('filingLanguage')}
                <select
                  value={layout.language}
                  disabled={naming}
                  onChange={e => void nameFolders(e.target.value)}
                >
                  {LANGUAGES.map(({ code, name }) => (
                    <option key={code} value={code} lang={code}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {undo}
            <Button
              variant="primary"
              size="l"
              disabled={!chosen.length || !target || naming || saving.length > 0}
              onClick={() => file(chosen)}
            >
              {t('batchOrganizeStart', { count: chosen.length })}
            </Button>
            <div className="file-notes">
              <span>{t('moveOldPaths')}</span>
              <label className="check" title={t('fileReadAllHint')}>
                <input type="checkbox" checked={readAll} onChange={e => setReadAll(e.target.checked)} />
                {t('fileReadAll')}
              </label>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Files nobody has matched. They can be filed as they are, and move on to their work once they have one. */
function Loose({
  items,
  picks,
  busy,
  target,
  moving,
  moved,
  onPick,
}: {
  items: UnmatchedItem[];
  picks: string[];
  busy: boolean;
  target: string;
  moving?: string;
  moved: string[];
  onPick: (ids: string[], on: boolean) => void;
}) {
  const { t } = useTranslation();
  const ids = items.map(item => item.resource_id);
  const on = ids.filter(id => picks.includes(id)).length;
  return (
    <details className="file-loose">
      <summary>{t('fileLoose', { count: items.length })}</summary>
      <p className="hint">{t('fileLooseHint', { folder: items[0].target.split('/')[0] })}</p>
      <label className="file-all">
        <Check3
          label={t('fileLooseAll')}
          checked={on === ids.length}
          some={on > 0}
          disabled={busy}
          onChange={checked => onPick(ids, checked)}
        />
        <span>{t('fileLooseAll')}</span>
      </label>
      <ul>
        {items.map(item => {
          const state = moved.includes(item.resource_id)
            ? 'moved'
            : moving === item.resource_id
              ? 'moving'
              : undefined;
          return (
            <li key={item.resource_id} className="file-row" data-state={state}>
              {state === 'moved' ? (
                <Check size={16} aria-label={t('batchRowMoved')} />
              ) : state === 'moving' ? (
                <LoaderCircle className="spin" size={16} aria-label={t('batchRowMoving')} />
              ) : (
                <input
                  type="checkbox"
                  aria-label={item.title}
                  disabled={busy}
                  checked={picks.includes(item.resource_id)}
                  onChange={e => onPick([item.resource_id], e.target.checked)}
                />
              )}
              <span className="file-name">
                <strong title={item.path} lang={titleLang(item.title)}>
                  {item.title}
                </strong>
                {isLong(item, target) && <small className="file-long">{t('fileLongPath')}</small>}
              </span>
              <span className="file-size">{bytes(item.bytes)}</span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function Destination({
  value,
  onChange,
  onError,
}: {
  value: string;
  onChange: (path: string) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const local = isLocalDesktop();
  return (
    <div className="file-destination">
      <span className="finder-field">
        <FolderInput size={16} aria-hidden="true" />
        <input
          aria-label={t('organizeDestination')}
          value={value}
          placeholder={t(local ? 'fileDestinationPlaceholder' : 'corePathPlaceholder')}
          onChange={e => onChange(e.target.value)}
        />
      </span>
      {local && (
        <Button
          icon={<FolderOpen size={16} />}
          onClick={() =>
            void folder()
              .then(path => path && onChange(path))
              .catch(e => onError(message(e)))
          }
        >
          {t('browse')}
        </Button>
      )}
      <small>{t('batchOrganizeFirstRoot')}</small>
    </div>
  );
}

function Check3({
  label,
  checked,
  some,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  some: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      disabled={disabled}
      checked={checked}
      ref={node => {
        if (node) node.indeterminate = !checked && some;
      }}
      onChange={() => onChange(!checked)}
    />
  );
}

/** Cards of the works in the list. A refresh keeps the ones already read, so covers never blink. */
function useKnownWorks(ids: string[]) {
  const { works } = useOwnedWorks(ids, true, true);
  const known = useRef(new Map<string, Work>());
  for (const work of works) known.current.set(work.id, work);
  return known.current;
}

/** Clearer types Core would give parts of this list. Read once per visit: it looks at the whole collection. */
function useKinds(items: BatchItem[]) {
  const [found, setFound] = useState<KindSuggestion[]>([]);
  const reload = async () => {
    try {
      setFound((await loadKinds()).items);
    } catch {
      // Only a convenience here; the types drawer shows its own errors.
      setFound([]);
    }
  };
  useEffect(() => {
    void reload();
  }, []);
  const of = (item: BatchItem) =>
    found.find(
      s =>
        s.resource_id === item.resource_id &&
        s.work_id === item.work_id &&
        s.current === item.role &&
        s.revision === (item.revision ?? s.revision),
    );
  return { of, reload, items: items.map(of).filter(s => !!s) };
}
