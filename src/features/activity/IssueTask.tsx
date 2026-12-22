import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton } from '../../ui/Feedback';
import { canResume } from './jobs';

type Task = {
  id: string;
  state: string;
  message: string;
  destination: string | null;
  final_folder: string | null;
  files: number;
  extract: boolean;
  reuse_existing: boolean;
};

/** A copy that stopped: why, where it was going, and carrying on from there. */
export function IssueTask({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation();
  const [task, setTask] = useState<Task | null>(null),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<Task>(`/issues/${encodeURIComponent(id)}/task`)
      .then(value => active && setTask(value))
      .catch(e => active && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      active = false;
    };
  }, [id]);
  const resumable = !!task && canResume(task);
  async function resume() {
    if (!task || busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`/jobs/${encodeURIComponent(task.id)}/resume`, { password: password || undefined });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    } finally {
      setPassword('');
    }
  }
  return (
    <Drawer
      title={t(task?.reuse_existing ? 'job_reuse' : 'issueTask')}
      subtitle={task && `${t(task.state)} · ${t('issueTaskFiles', { count: task.files })}`}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('close')}
          </Button>
          {resumable && (
            <Button variant="primary" loading={busy} onClick={() => void resume()}>
              {t('resume')}
            </Button>
          )}
        </>
      }
    >
      {task ? (
        <>
          {task.message && <Notice tone="warn">{coreText(t, task.message)}</Notice>}
          <div>
            <h3>{t('issueTaskTarget')}</h3>
            <p className="path">{task.final_folder || task.destination}</p>
          </div>
          {resumable && (
            <>
              <p className="sheet-text">{t('issueTaskResumeHint')}</p>
              <label>
                {t('passwordOptional')}
                <input
                  type="password"
                  autoComplete="off"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
              </label>
            </>
          )}
        </>
      ) : (
        !error && <Skeleton className="skeleton-line" count={3} />
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
