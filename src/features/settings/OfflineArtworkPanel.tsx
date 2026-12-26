import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, bytes } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { SettingsRow, messageOf } from './parts';

type Job = {
  id: string;
  state: string;
  processed: number;
  discovered: number;
  errors: number;
  message: string;
};
type Status = {
  images: number;
  bytes: number;
  profiles: number;
  job: Job | null;
  automatic?: { pending: number; errors: number; retry_at: number | null };
};

/** Every cover and portrait of the collection, kept by Core for good and included in backups. */
export function OfflineArtworkPanel() {
  const { t } = useTranslation(),
    gate = useRef(false);
  const [status, setStatus] = useState<Status | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true,
      loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const value = await api<Status>('/artwork/offline');
        if (active) {
          setStatus(value);
          setError('');
        }
      } catch (e) {
        if (active) setError(messageOf(e));
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  const act = async (path: string) => {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setError('');
    try {
      await api(path, {});
      setStatus(await api<Status>('/artwork/offline'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      gate.current = false;
      setBusy(false);
    }
  };
  const job = status?.job,
    active = job && ['queued', 'running', 'pausing', 'cancelling'].includes(job.state),
    resting = job && ['paused', 'interrupted'].includes(job.state);
  return (
    <SettingsRow
      id="offline-artwork"
      title={t('offlineArtworkTitle')}
      hint={
        status
          ? t('offlineArtworkUsage', {
              count: status.images,
              used: bytes(status.bytes),
              profiles: status.profiles,
            })
          : t('offlineArtworkHint')
      }
      below={
        <>
          {job && (active || resting) && (
            <div className="set-job" role="status">
              {t('offlineArtworkProgress', {
                state: t(job.state),
                processed: job.processed,
                total: job.discovered,
                errors: job.errors,
              })}
              <progress className="set-progress" value={job.processed} max={job.discovered || 1} />
              {active && <p className="hint">{t('offlineArtworkBackground')}</p>}
            </div>
          )}
          {!active && !!(status?.automatic?.pending || status?.automatic?.errors) && (
            <p className="hint" role="status">
              {t('offlineArtworkAutomatic', {
                pending: status.automatic.pending,
                errors: status.automatic.errors,
              })}
            </p>
          )}
          {job && !active && !resting && job.errors > 0 && (
            <Notice tone="warn">
              {t('offlineArtworkProgress', {
                state: t(job.state),
                processed: job.processed,
                total: job.discovered,
                errors: job.errors,
              })}
              <div>{t('offlineArtworkRetryHint')}</div>
            </Notice>
          )}
          {job?.message && <p className="hint">{coreText(t, job.message)}</p>}
          {error && <Notice tone="danger">{error}</Notice>}
        </>
      }
    >
      {job?.state === 'running' && (
        <Button disabled={busy} onClick={() => void act(`/jobs/${encodeURIComponent(job.id)}/pause`)}>
          {t('pause')}
        </Button>
      )}
      {job && ['paused', 'interrupted', 'failed', 'cancelled'].includes(job.state) && (
        <Button disabled={busy} onClick={() => void act(`/jobs/${encodeURIComponent(job.id)}/resume`)}>
          {t('resume')}
        </Button>
      )}
      {!active && job?.state !== 'paused' && (
        <Button disabled={busy} onClick={() => void act('/artwork/offline')}>
          {t('offlineArtworkDownload')}
        </Button>
      )}
    </SettingsRow>
  );
}
