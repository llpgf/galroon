import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tags } from 'lucide-react';
import { api, bytes, type Binding } from '../../core/api';

export type KindSuggestion = {
  resource_id: string;
  revision: number;
  title: string;
  path: string;
  work_id: string;
  work_title: string;
  current: Binding['role'];
  suggested: Binding['role'];
  bytes: number;
};
type Found = { items: KindSuggestion[]; more: boolean };
const key = (s: KindSuggestion) => `${s.resource_id}\u0000${s.work_id}`;

/** Changes to send for the ticked suggestions. */
export function kindChanges(items: KindSuggestion[], ticked: string[]) {
  return items
    .filter(s => ticked.includes(key(s)))
    .map(s => ({ resource_id: s.resource_id, revision: s.revision, work_id: s.work_id, role: s.suggested }));
}

/** Library-wide review of resource kinds: soundtracks, dramas, save data and patches that were filed as unclassified or generic bonus. */
export function ResourceKindsPanel({ onChanged }: { onChanged: () => Promise<void> }) {
  const { t } = useTranslation();
  const [found, setFound] = useState<Found | null>(null),
    [ticked, setTicked] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const look = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await api<Found>('/resource-kinds/suggestions');
      setFound(next);
      setTicked(next.items.map(key));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    if (!found) return;
    const items = kindChanges(found.items, ticked);
    if (!items.length) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ changed: number }>('/resource-kinds/apply', { items });
      setNotice(t('resourceKindsApplied', { count: result.changed }));
      setFound(null);
      setTicked([]);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="section resource-kinds">
      <div className="edition-heading">
        <h2>
          <Tags size={18} /> {t('resourceKindsTitle')}
        </h2>
        <button type="button" disabled={busy} onClick={() => void look()}>
          {t(found ? 'resourceKindsRefresh' : 'resourceKindsFind')}
        </button>
      </div>
      <p className="muted">{t('resourceKindsHint')}</p>
      {busy && <p role="status">{t('loading')}</p>}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {found &&
        (found.items.length ? (
          <>
            <p>
              {t('resourceKindsFound', { count: found.items.length })}
              {found.more && <> {t('resourceKindsMore')}</>}
            </p>
            <div className="transfer-selection-actions">
              <button type="button" disabled={busy} onClick={() => setTicked(found.items.map(key))}>
                {t('selectAllFiles')}
              </button>
              <button type="button" disabled={busy} onClick={() => setTicked([])}>
                {t('clearFileSelection')}
              </button>
            </div>
            <div className="local-copy-list">
              {found.items.map(s => (
                <label className="transfer-file" key={key(s)}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={ticked.includes(key(s))}
                    onChange={e =>
                      setTicked(list =>
                        e.target.checked ? [...list, key(s)] : list.filter(k => k !== key(s)),
                      )
                    }
                  />
                  <span>
                    <span>{s.title}</span>
                    <small>
                      {s.work_title} · {t('role_' + s.current)} → <strong>{t('role_' + s.suggested)}</strong>{' '}
                      · {bytes(s.bytes)}
                    </small>
                    <small className="path" title={s.path}>
                      {s.path}
                    </small>
                  </span>
                </label>
              ))}
            </div>
            <div className="inline">
              <button
                type="button"
                className="primary"
                disabled={busy || !ticked.length}
                onClick={() => void apply()}
              >
                {t('resourceKindsApply', { count: ticked.length })}
              </button>
            </div>
          </>
        ) : (
          <p role="status">{t('resourceKindsNone')}</p>
        ))}
    </section>
  );
}
