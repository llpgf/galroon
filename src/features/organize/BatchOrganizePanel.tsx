import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderInput, FolderOpen, Undo2 } from 'lucide-react';
import { bytes, folder, isLocalDesktop } from '../../core/api';
import {
  byWork,
  loadBatch,
  runBatch,
  undoBatch,
  type BatchCandidates,
  type BatchResult,
} from './organizeBatch';

const key = 'galroon.organizeBatch.lastPlans';
function savedPlans(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function savePlans(ids: string[]) {
  try {
    if (ids.length) localStorage.setItem(key, JSON.stringify(ids));
    else localStorage.removeItem(key);
  } catch {
    /* Undo of the last batch then lasts for this session only. */
  }
}

/** Organize the newest batch (every matched resource not yet in the managed folder) in one go, by work and type. */
export function BatchOrganizePanel({
  generation,
  onChanged,
}: {
  generation: number;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const localDesktop = isLocalDesktop();
  const [found, setFound] = useState<BatchCandidates | null>(null),
    [ticked, setTicked] = useState<string[]>([]),
    [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [progress, setProgress] = useState(''),
    [result, setResult] = useState<BatchResult | null>(null),
    [lastPlans, setLastPlans] = useState<string[]>(savedPlans),
    [notice, setNotice] = useState('');
  const stop = useRef(false);
  const load = async () => {
    setError('');
    try {
      const next = await loadBatch();
      setFound(next);
      setTicked(next.items.map(i => i.resource_id));
      setDestination(d => next.managed_root || d);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    void load();
  }, [generation]);
  const chosen = found?.items.filter(i => ticked.includes(i.resource_id)) || [];
  const target = (found?.managed_root || destination).trim();
  const start = async () => {
    if (!chosen.length || !target) return;
    stop.current = false;
    setBusy(true);
    setError('');
    setNotice('');
    setResult(null);
    try {
      const outcome = await runBatch(
        chosen,
        target,
        (i, item) =>
          setProgress(
            t('batchOrganizeProgress', { current: i + 1, total: chosen.length, title: item.title }),
          ),
        () => stop.current,
      );
      setResult(outcome);
      const ids = outcome.done.map(d => d.plan_id);
      setLastPlans(ids);
      savePlans(ids);
      await onChanged();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress('');
      setBusy(false);
    }
  };
  const undo = async () => {
    if (!lastPlans.length) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const outcome = await undoBatch(lastPlans, i =>
        setProgress(t('batchUndoProgress', { current: i + 1, total: lastPlans.length })),
      );
      const left = lastPlans.filter(id => !outcome.undone.includes(id));
      setLastPlans(left);
      savePlans(left);
      setResult(null);
      setNotice(t('batchUndone', { count: outcome.undone.length }));
      if (outcome.failed.length) setError(outcome.failed.map(f => f.error).join('\n'));
      await onChanged();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress('');
      setBusy(false);
    }
  };
  const toggle = (ids: string[], on: boolean) =>
    setTicked(list => (on ? [...new Set([...list, ...ids])] : list.filter(id => !ids.includes(id))));
  return (
    <section className="section batch-organize">
      <div className="edition-heading">
        <h2>
          <FolderInput size={18} /> {t('batchOrganizeTitle')}
        </h2>
        {lastPlans.length > 0 && !busy && (
          <button type="button" onClick={() => void undo()}>
            <Undo2 size={15} />
            {t('batchUndo', { count: lastPlans.length })}
          </button>
        )}
      </div>
      <p className="muted">{t('batchOrganizeHint')}</p>
      {found &&
        (found.items.length ? (
          <>
            <p>
              {t('batchOrganizeFound', {
                count: found.items.length,
                size: bytes(found.items.reduce((n, i) => n + i.bytes, 0)),
              })}
              {found.more && <> {t('batchOrganizeMore')}</>}
            </p>
            {found.managed_root ? (
              <p>
                {t('batchOrganizeInto')} <span className="path">{found.managed_root}</span>
              </p>
            ) : (
              <label>
                {t('organizeDestination')}
                <span className="inline">
                  <input
                    value={destination}
                    disabled={busy}
                    placeholder={localDesktop ? undefined : t('corePathPlaceholder')}
                    onChange={e => setDestination(e.target.value)}
                  />
                  {localDesktop && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void folder()
                          .then(p => {
                            if (p) setDestination(p);
                          })
                          .catch(e => setError(String(e)))
                      }
                    >
                      <FolderOpen size={15} />
                      {t('browse')}
                    </button>
                  )}
                </span>
                <small>{t('batchOrganizeFirstRoot')}</small>
              </label>
            )}
            <div className="transfer-selection-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setTicked(found.items.map(i => i.resource_id))}
              >
                {t('selectAllFiles')}
              </button>
              <button type="button" disabled={busy} onClick={() => setTicked([])}>
                {t('clearFileSelection')}
              </button>
            </div>
            <div className="local-copy-list batch-organize-list">
              {byWork(found.items).map(g => {
                const ids = g.items.map(i => i.resource_id);
                const all = ids.every(id => ticked.includes(id));
                return (
                  <div key={g.work_id} className="batch-work">
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={all}
                        onChange={e => toggle(ids, e.target.checked)}
                      />
                      <strong>{g.work_title}</strong>
                    </label>
                    {g.items.map(i => (
                      <label className="transfer-file" key={i.resource_id}>
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={ticked.includes(i.resource_id)}
                          onChange={e => toggle([i.resource_id], e.target.checked)}
                        />
                        <span>
                          <span>{i.title}</span>
                          <small>
                            {t('role_' + i.role)} · {bytes(i.bytes)} · {i.root_label}
                          </small>
                          <small className="path" title={i.target}>
                            → {i.target}
                          </small>
                        </span>
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
            <div className="inline">
              {busy && progress ? (
                <>
                  <span role="status">{progress}</span>
                  <button
                    type="button"
                    onClick={() => {
                      stop.current = true;
                    }}
                  >
                    {t('batchOrganizeStop')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="primary"
                  disabled={busy || !chosen.length || !target}
                  onClick={() => void start()}
                >
                  {t('batchOrganizeStart', { count: chosen.length })}
                </button>
              )}
            </div>
          </>
        ) : (
          <p role="status">{t('batchOrganizeNone')}</p>
        ))}
      {busy && !found && <p role="status">{t('loading')}</p>}
      {result && (
        <p role="status">
          {t('batchOrganizeDone', { count: result.done.length })}
          {result.stopped && <> {t('batchOrganizeStopped')}</>}
        </p>
      )}
      {result?.failed.length ? (
        <div role="alert">
          <p className="error-text">{t('batchOrganizeFailed', { count: result.failed.length })}</p>
          <ul>
            {result.failed.map(f => (
              <li key={f.resource_id}>
                <strong>{f.title}</strong>: {f.error}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
