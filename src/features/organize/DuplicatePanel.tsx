import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, RefreshCw, Search } from 'lucide-react';
import { api, bytes, folder, isLocalDesktop, type Root, type Job, type Plan } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button, IconButton } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { whenIdle } from './organizeBatch';
import { fileName } from './resourceText';

/** Copies listed before the rest is folded away. */
const FEW = 5;
const RUNNING = ['queued', 'running', 'pausing', 'cancelling'];
type Report = {
  job_id: string;
  state: string;
  candidates: number;
  verified: number;
  stale: number;
  errors: { path: string; error: string }[];
  groups: { sha256: string; files: { id: string; path: string; size: number }[] }[];
};
export function DuplicatePanel({
  roots,
  jobs,
  aside = [],
  onStarted,
  onPlan,
  onActivity,
}: {
  roots: Root[];
  jobs: Job[];
  /** Original places of copies already set aside since the check. */
  aside?: string[];
  onStarted: () => Promise<void>;
  onPlan: (p: Plan) => void;
  onActivity: () => void;
}) {
  const { t, i18n } = useTranslation();
  const localDesktop = isLocalDesktop();
  const [source, setSource] = useState('*'),
    [selected, setSelected] = useState(''),
    [report, setReport] = useState<Report | null>(null),
    [retained, setRetained] = useState<Record<string, string>>({}),
    [quarantinePath, setQuarantinePath] = useState(''),
    [open, setOpen] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const checks = jobs.filter(j => j.kind === 'hash');
  const selectedId = selected || checks[0]?.id || '';
  const state = checks.find(j => j.id === selectedId)?.state;
  const sources = roots.filter(r => r.role !== 'quarantine');
  useEffect(() => {
    let current = true;
    setReport(null);
    setError('');
    if (selectedId)
      api<Report>(`/duplicate-checks/${encodeURIComponent(selectedId)}`)
        .then(r => {
          if (current) setReport(r);
        })
        .catch(e => {
          if (current) setError(e.message);
        });
    return () => {
      current = false;
    };
  }, [selectedId, state]);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const job = checks.find(j => j.id === selectedId);
  // A check that just started is not in the job list yet, and its results are still partial.
  const running = RUNNING.includes(state ?? report?.state ?? '');
  const extra = (g: Report['groups'][number]) => (g.files.length - 1) * g.files[0].size;
  const groups = (report?.groups || [])
    .map(g => ({ ...g, files: g.files.filter(f => !aside.includes(f.path)) }))
    .filter(g => g.files.length > 1)
    .sort((a, b) => extra(b) - extra(a));
  const spare = groups.reduce((n, g) => n + extra(g), 0);
  return (
    <section className="duplicates" aria-labelledby="duplicates-title">
      <header className="section-head">
        <h2 id="duplicates-title">{t('duplicates')}</h2>
        {checks.length > 1 && (
          <select
            aria-label={t('hashHistory')}
            value={selectedId}
            onChange={e => {
              setSelected(e.target.value);
              setRetained({});
            }}
          >
            {checks.map(j => (
              <option key={j.id} value={j.id}>
                {new Date(j.created * 1000).toLocaleString(i18n.language, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}{' '}
                · {t(j.state)}
              </option>
            ))}
          </select>
        )}
      </header>
      <div className="duplicates-start">
        <select aria-label={t('hashSources')} value={source} onChange={e => setSource(e.target.value)}>
          <option value="*">{t('allHashSources')}</option>
          {sources.map(r => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
        <Button
          variant={groups.length ? 'secondary' : 'primary'}
          icon={<Search size={16} />}
          disabled={busy || running || sources.length === 0}
          onClick={() =>
            void act(async () => {
              const result = await whenIdle<{ job_id: string }>('/duplicates', {
                root_ids: source === '*' ? sources.map(r => r.id) : [source],
              });
              await onStarted();
              setSelected(result.job_id);
              setRetained({});
            })
          }
        >
          {t('startHashCheck')}
        </Button>
        <p className="hint">{t('hashJobHint')}</p>
      </div>
      {error && <Notice tone="danger">{coreText(t, error)}</Notice>}
      {running && job && (
        <div className="duplicates-running" role="status">
          <progress max={job.discovered || undefined} value={job.discovered ? job.processed : undefined} />
          <span>{t('hashRunning', { done: job.processed, total: job.discovered })}</span>
          <Button size="s" variant="quiet" onClick={onActivity}>
            {t('openActivity')}
          </Button>
        </div>
      )}
      {report && !running && (
        <>
          {report.state !== 'completed' && (
            <Notice
              tone="warn"
              action={
                <Button size="s" onClick={onActivity}>
                  {t('openActivity')}
                </Button>
              }
            >
              {t('hashNotFinished')}
            </Notice>
          )}
          {report.stale > 0 && <Notice tone="warn">{t('hashStale', { count: report.stale })}</Notice>}
          <div className="duplicates-sum">
            {groups.length > 0 ? (
              <strong>{t('hashFound', { count: groups.length, size: bytes(spare) })}</strong>
            ) : (
              report.state === 'completed' && (
                <strong>
                  <Check size={16} aria-hidden="true" />
                  {t('noDuplicateGroups')}
                </strong>
              )
            )}
            <small>
              {t('hashResultCounts', { verified: report.verified, candidates: report.candidates })}
            </small>
            <IconButton
              size="s"
              label={t('refreshHashResults')}
              disabled={busy}
              onClick={() =>
                void act(async () =>
                  setReport(await api<Report>(`/duplicate-checks/${encodeURIComponent(selectedId)}`)),
                )
              }
            >
              <RefreshCw size={14} />
            </IconButton>
          </div>
          {report.errors.length > 0 && (
            <details>
              <summary>{t('hashErrors', { count: report.errors.length })}</summary>
              <ul className="copy-errors">
                {report.errors.map((e, i) => (
                  <li key={i}>
                    <span className="mono">{e.path}</span> {e.error}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {groups.length > 0 && <p className="hint">{t('hashEvidence')}</p>}
          {!localDesktop && groups.length > 0 && (
            <label className="quarantine-place">
              {t('quarantineFolder')}
              <input
                className="mono"
                value={quarantinePath}
                disabled={busy}
                placeholder={t('corePathPlaceholder')}
                onChange={e => setQuarantinePath(e.target.value)}
              />
              <small>{t('corePathHint')}</small>
            </label>
          )}
          {groups.map(g => {
            const keep = g.files.some(f => f.id === retained[g.sha256]) ? retained[g.sha256] : g.files[0].id;
            const shown = open.includes(g.sha256) ? g.files : g.files.slice(0, FEW);
            return (
              <fieldset className="copy-group" key={g.sha256}>
                <legend>
                  {t('hashCopies', { count: g.files.length })} <small>{bytes(g.files[0].size)}</small>
                </legend>
                <ul className="copy-list">
                  {shown.map(f => (
                    <li key={f.id} data-keep={f.id === keep || undefined}>
                      <label>
                        <input
                          type="radio"
                          name={`retain-${g.sha256}`}
                          checked={f.id === keep}
                          onChange={() => setRetained({ ...retained, [g.sha256]: f.id })}
                        />
                        <span className="copy-text">
                          <strong>{fileName(f.path)}</strong>
                          <small className="mono" title={f.path}>
                            <bdi>{f.path}</bdi>
                          </small>
                        </span>
                      </label>
                      {f.id === keep ? (
                        <span className="copy-keep">
                          <Check size={14} aria-hidden="true" />
                          {t('keep')}
                        </span>
                      ) : (
                        <Button
                          size="s"
                          disabled={
                            busy || report.state !== 'completed' || (!localDesktop && !quarantinePath.trim())
                          }
                          onClick={() =>
                            void act(async () => {
                              const destination = localDesktop ? await folder() : quarantinePath.trim();
                              if (destination)
                                onPlan(
                                  await whenIdle<Plan>('/quarantine', {
                                    file_id: f.id,
                                    retained_id: keep,
                                    destination,
                                  }),
                                );
                            })
                          }
                        >
                          {t('isolate')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
                {shown.length < g.files.length && (
                  <Button size="s" variant="quiet" onClick={() => setOpen([...open, g.sha256])}>
                    {t('hashShowAll', { count: g.files.length })}
                  </Button>
                )}
              </fieldset>
            );
          })}
        </>
      )}
    </section>
  );
}
