import type { ReactNode } from 'react';
import { CircleCheck, Clock, Pause, Play, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Job } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button, IconButton } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { PathText } from '../../ui/PathText';
import { JobIcon } from './JobIcon';
import { canPause, canResume, canStop, isActive, jobResult, jobTitle, numberWords, progressOf } from './jobs';
import type { MatchingStatus } from './useMatching';

export type JobAction = 'pause' | 'resume' | 'cancel';

/** What is running this moment, and what stopped half-way and can go on. */
export function NowPanel({
  jobs,
  matching,
  matched,
  error,
  busy,
  onAction,
}: {
  jobs: Job[];
  matching: MatchingStatus | null;
  matched: (job: string) => number;
  error: string;
  busy: boolean;
  /** Absent for someone who may only look. */
  onAction?: (job: Job, action: JobAction) => void;
}) {
  const { t } = useTranslation();
  const watch = matching?.watch;
  const next = !!matching?.waiting && !jobs.some(job => job.kind === 'match' && isActive(job));
  return (
    <section className="activity-section" aria-labelledby="activity-now">
      <header>
        <h2 id="activity-now">{t('nowTitle')}</h2>
        {!!watch?.total && (
          <span className="activity-fact">
            {t('nowWatching', { count: watch.watching, total: watch.total })}
          </span>
        )}
      </header>
      {error && <Notice tone="danger">{error}</Notice>}
      {jobs.length || next ? (
        <ul className="activity-list">
          {jobs.map(job => (
            <Task key={job.id} job={job} matched={matched(job.id)} busy={busy} onAction={onAction} />
          ))}
          {next && (
            <li className="task task-next">
              <Clock size={17} aria-hidden="true" />
              <div className="task-body">
                <span>{t('nowMatchNext')}</span>
              </div>
            </li>
          )}
        </ul>
      ) : (
        <Quiet>{t('nowIdle')}</Quiet>
      )}
    </section>
  );
}

function Task({
  job,
  matched,
  busy,
  onAction,
}: {
  job: Job;
  matched: number;
  busy: boolean;
  onAction?: (job: Job, action: JobAction) => void;
}) {
  const { t, i18n } = useTranslation();
  const share = progressOf(job),
    running = isActive(job);
  const done =
    share === null
      ? numberWords(t, 'jobChecked', job.processed, i18n.language)
      : t('jobProgress', {
          done: job.processed.toLocaleString(i18n.language),
          total: job.discovered.toLocaleString(i18n.language),
        });
  const found = job.kind === 'scan' || job.kind === 'match' ? jobResult(t, job, i18n.language, matched) : '';
  const facts = [...new Set([done, job.summary ? found : ''])].filter(Boolean);
  return (
    <li className="task" data-state={job.state} data-kind={job.kind}>
      <JobIcon kind={job.kind} />
      <div className="task-body">
        <div className="task-title">
          <strong>{jobTitle(t, job)}</strong>
          {job.state !== 'running' && (
            <span className="activity-state" data-tone={running ? 'accent' : 'warn'}>
              {t(job.state)}
            </span>
          )}
        </div>
        <p className="task-facts">{facts.join(' · ')}</p>
        {!running && job.message && <p className="task-reason">{coreText(t, job.message)}</p>}
        <div
          className={share === null && job.state === 'running' ? 'progress indeterminate' : 'progress'}
          role="progressbar"
          aria-label={jobTitle(t, job)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={share === null ? undefined : Math.round(share * 100)}
          aria-valuetext={done}
        >
          {(share !== null || job.state === 'running') && (
            <span style={share === null ? undefined : { transform: `scaleX(${share})` }} />
          )}
        </div>
        {running && job.current_path && <PathText path={job.current_path} />}
      </div>
      {onAction && (
        <div className="task-actions">
          {canResume(job) && (
            <Button
              size="s"
              icon={<Play size={14} />}
              disabled={busy}
              onClick={() => onAction(job, 'resume')}
            >
              {t('resume')}
            </Button>
          )}
          {canPause(job) && (
            <IconButton label={t('pause')} disabled={busy} onClick={() => onAction(job, 'pause')}>
              <Pause size={16} />
            </IconButton>
          )}
          {canStop(job) && (
            <IconButton label={t('stop')} disabled={busy} onClick={() => onAction(job, 'cancel')}>
              <Square size={14} />
            </IconButton>
          )}
        </div>
      )}
    </li>
  );
}

/** One line that says a part of the page has nothing going on. */
export function Quiet({ children }: { children: ReactNode }) {
  return (
    <p className="activity-quiet">
      <CircleCheck size={16} aria-hidden="true" />
      {children}
    </p>
  );
}
