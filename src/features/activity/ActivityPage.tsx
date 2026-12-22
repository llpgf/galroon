import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { lazyPanel } from '../../app/lazyPanel';
import { useNavigation } from '../../app/navigation';
import { api, type Job } from '../../core/api';
import { Button } from '../../ui/Button';
import { useToast } from '../../ui/Feedback';
import { PageBar } from '../../ui/PageBar';
import { IssuesPanel } from './IssuesPanel';
import { JobHistory } from './JobHistory';
import { halfDone, isActive } from './jobs';
import { NowPanel, type JobAction } from './NowPanel';
import { useMatching } from './useMatching';

const Timeline = lazyPanel(() => import('./Timeline').then(m => m.Timeline));
const PlanHistory = lazyPanel(() => import('../organize/PlanHistory').then(m => m.PlanHistory));

/** What is running, what needs you, and what happened. */
export function ActivityPage() {
  const { t } = useTranslation(),
    toast = useToast();
  const { act, busy, canWrite, context, generation, jobPage, plans, refresh, roots } = useCatalog(),
    { open, lastPlan } = useDialogs(),
    { go, setOrganizeStatus } = useNavigation();
  const [waiting, setWaiting] = useState(0);
  const active = jobPage.items.filter(isActive),
    now = [...active, ...halfDone(jobPage.items)];
  const matching = useMatching(active.length > 0);
  const control = (job: Job, action: JobAction, changed?: () => Promise<void>) => {
    if (action === 'resume' && job.kind === 'acquire')
      return open({ kind: 'resume', job, changed: changed || (() => Promise.resolve()) });
    void act(async () => {
      await api(`/jobs/${encodeURIComponent(job.id)}/${action}`, {});
      await changed?.();
    });
  };
  const rematching = active.some(job => job.kind === 'match');
  return (
    <>
      <PageBar
        title={t('activityTitle')}
        detail={
          [
            active.length > 0 && t('activityRunning', { count: active.length }),
            canWrite && waiting > 0 && t('activityWaiting', { count: waiting }),
          ]
            .filter(Boolean)
            .join(' · ') || undefined
        }
        actions={
          canWrite && (
            <Button
              icon={<RefreshCw size={16} />}
              title={t('refreshMatchesHint')}
              aria-label={t('refreshMatches')}
              disabled={busy || rematching}
              onClick={() =>
                void act(async () => {
                  await api('/matching/refresh', {});
                  await matching.read();
                  toast(t('rematchQueued'));
                })
              }
            >
              {t('refreshMatches')}
            </Button>
          )
        }
      />
      <div className="page activity">
        <div className="activity-side">
          <NowPanel
            jobs={now}
            matching={matching.status}
            matched={matching.matched}
            error={matching.error}
            busy={busy}
            onAction={canWrite ? control : undefined}
          />
          {canWrite && (
            <IssuesPanel
              roots={roots}
              now={now}
              canWrite={canWrite}
              onCount={setWaiting}
              onChanged={refresh}
              onMatch={() => {
                setOrganizeStatus('unmatched');
                go('organize');
              }}
              onReview={resource => open({ kind: 'matchHistory', resource })}
              onSources={() => go('sources')}
            />
          )}
        </div>
        <JobHistory
          key={context?.library.id}
          latest={jobPage}
          generation={generation}
          plans={plans}
          hidden={now}
          matched={matching.matched}
          canWrite={canWrite}
          busy={busy}
          onResume={(job, changed) => control(job, 'resume', changed)}
          onPlan={plan => open({ kind: 'plan', plan })}
          planList={
            <PlanHistory plans={plans} updatedPlan={lastPlan} onOpen={plan => open({ kind: 'plan', plan })} />
          }
          log={<Timeline onPlan={plan => open({ kind: 'plan', plan })} />}
        />
      </div>
    </>
  );
}
