import { Pause, Play, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { useNavigation } from '../../app/navigation';
import { lazyPanel } from '../../app/lazyPanel';
import { api, bytes } from '../../core/api';
import { PageBar } from '../../ui/PageBar';
import { AutoMatchPanel } from './AutoMatchPanel';
import { JobHistory } from './JobHistory';
import { JobSummary } from './JobSummary';
import { relativeTime } from './relativeTime';
import { TaskMessages } from './TaskMessages';

const IssuesPanel = lazyPanel(() => import('./IssuesPanel').then(m => m.IssuesPanel));
const Timeline = lazyPanel(() => import('./Timeline').then(m => m.Timeline));
const PlanHistory = lazyPanel(() => import('../organize/PlanHistory').then(m => m.PlanHistory));

export function ActivityPage() {
  const { t, i18n } = useTranslation();
  const { act, busy, canWrite, context, jobPage, plans, refresh, summary } = useCatalog(),
    { open, lastPlan } = useDialogs(),
    { go, setOrganizeStatus } = useNavigation();
  return (
    <>
      <PageBar title={t('activityTitle')} />
      <div className="page">
        {canWrite && (
          <IssuesPanel
            canWrite={canWrite}
            onChanged={refresh}
            onReview={resource => open({ kind: 'matchHistory', resource })}
            onSource={() => go('sources')}
          />
        )}
        {context && (
          <AutoMatchPanel
            key={context.library.id}
            jobs={jobPage.items}
            libraryId={context.library.id}
            workCount={summary.works}
            canWrite={canWrite}
            onCollection={() => go('library')}
            onReview={() => {
              setOrganizeStatus('unmatched');
              go('organize');
            }}
            onSources={() => go('sources')}
          />
        )}
        <JobHistory
          key={'jobs:' + context?.library.id}
          latest={jobPage}
          render={(j, changed) => (
            <article className={`job job-${j.state}`} key={j.id}>
              <div className="job-head">
                <div className="job-title">
                  <span className={`pill ${j.state}`}>{t(j.state)}</span>
                  <h2>
                    {t(
                      j.kind === 'match'
                        ? 'job_match'
                        : j.reuse_existing
                          ? 'job_reuse'
                          : j.automatic
                            ? 'automaticScan'
                            : 'job_' + j.kind,
                    )}
                  </h2>
                  <time
                    dateTime={new Date(j.created * 1000).toISOString()}
                    title={new Date(j.created * 1000).toLocaleString(i18n.language)}
                  >
                    {relativeTime(j.created, i18n.language)}
                  </time>
                </div>
                <div className="inline">
                  {canWrite && j.state === 'running' && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await api(`/jobs/${encodeURIComponent(j.id)}/pause`, {});
                          await changed();
                        })
                      }
                    >
                      <Pause size={15} />
                      {t('pause')}
                    </button>
                  )}
                  {canWrite && ['paused', 'interrupted', 'failed', 'cancelled'].includes(j.state) && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (j.kind === 'acquire') {
                          open({ kind: 'resume', job: j, changed });
                        } else {
                          void act(async () => {
                            await api(`/jobs/${encodeURIComponent(j.id)}/resume`, {});
                            await changed();
                          });
                        }
                      }}
                    >
                      <Play size={15} />
                      {t('resume')}
                    </button>
                  )}
                  {canWrite && ['running', 'queued', 'paused'].includes(j.state) && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await api(`/jobs/${encodeURIComponent(j.id)}/cancel`, {});
                          await changed();
                        })
                      }
                    >
                      <Square size={14} />
                      {t('stop')}
                    </button>
                  )}
                </div>
              </div>
              {['running', 'queued', 'pausing', 'paused'].includes(j.state) && (
                <div
                  className={`progress ${j.state === 'running' ? 'indeterminate' : ''}`}
                  role="progressbar"
                  aria-label={t('taskProgress')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuetext={t('progressUnknown', { processed: j.processed })}
                >
                  {j.state === 'running' && <span />}
                </div>
              )}
              <div className="job-stats">
                <span>
                  <strong>{j.processed.toLocaleString()}</strong>
                  {t('processed')}
                </span>
                {j.kind !== 'match' && (
                  <span>
                    <strong>{bytes(j.bytes)}</strong>
                    {t(
                      j.kind === 'scan'
                        ? 'bytes'
                        : j.kind === 'hash'
                          ? 'hashedSize'
                          : j.kind === 'artwork'
                            ? 'downloadedSize'
                            : 'copiedSize',
                    )}
                  </span>
                )}
                <span>
                  <strong>{j.discovered.toLocaleString()}</strong>
                  {t('discovered')}
                </span>
                <span className={j.errors > 0 ? 'has-errors' : undefined}>
                  <strong>{j.errors.toLocaleString()}</strong>
                  {t('errors')}
                </span>
              </div>
              {j.summary && <JobSummary job={j} />}
              {['failed', 'interrupted', 'paused'].includes(j.state) && (
                <TaskMessages activity={j.current_path} message={j.message} state={j.state} />
              )}
              <details className="job-details">
                <summary>{t('taskDetails')}</summary>
                {!j.summary && <JobSummary job={j} />}
                {!['failed', 'interrupted', 'paused'].includes(j.state) && (
                  <TaskMessages activity={j.current_path} message={j.message} state={j.state} />
                )}
                <p className="path">
                  {t('timelineJob')}: {j.id}
                </p>
              </details>
            </article>
          )}
        />
        {canWrite && <Timeline onPlan={plan => open({ kind: 'plan', plan })} />}
        {canWrite && (
          <PlanHistory plans={plans} updatedPlan={lastPlan} onOpen={plan => open({ kind: 'plan', plan })} />
        )}
      </div>
    </>
  );
}
