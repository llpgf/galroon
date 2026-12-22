import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArchiveRestore,
  ChevronDown,
  Clock,
  Copy,
  FolderInput,
  Link2,
  Link2Off,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, collectionStorageKey, type Job, type Plan } from '../../core/api';
import { Button } from '../../ui/Button';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import { buildHistory, type HistoryRow, type TimelineEntry } from './history';
import { JobDetails } from './JobDetails';
import { JobIcon } from './JobIcon';
import { canResume, isReplaced, jobResult, jobTitle, numberWords } from './jobs';
import { useHistory, type JobPage } from './useHistory';

export type { JobPage };
type View = 'summary' | 'plans' | 'log';

/** What happened, by day: finished tasks, matches made by hand and file moves in one list. */
export function JobHistory({
  latest,
  generation,
  plans,
  hidden,
  matched,
  canWrite,
  busy,
  onResume,
  onPlan,
  planList,
  log,
}: {
  latest: JobPage;
  generation: number;
  plans: Plan[];
  /** Tasks the page shows above as running or half-done. */
  hidden: Job[];
  matched: (job: string) => number;
  canWrite: boolean;
  busy: boolean;
  onResume: (job: Job, changed: () => Promise<void>) => void;
  onPlan: (plan: Plan) => void;
  planList: ReactNode;
  log: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<View>('summary'),
    [open, setOpen] = useState<string | null>(null),
    [failure, setFailure] = useState('');
  const history = useHistory(latest, generation, canWrite);
  const seen = useLastVisit();
  const covered = new Set(hidden.map(job => job.id));
  const days = useMemo(
    () =>
      buildHistory(
        history.jobs.filter(job => !covered.has(job.id)),
        history.entries,
        plans,
        history.since,
      ),
    [history.jobs, history.entries, history.since, plans, [...covered].join()],
  );
  const openPlan = async (id: string) => {
    setFailure('');
    try {
      onPlan(plans.find(plan => plan.id === id) || (await api<Plan>(`/plans/${encodeURIComponent(id)}`)));
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    }
  };
  const resumeOf = (job: Job) =>
    canWrite && canResume(job) ? (
      <Button size="s" disabled={busy} onClick={() => onResume(job, () => history.update(job.id))}>
        {t('resume')}
      </Button>
    ) : null;
  const failed = failure || history.error;
  return (
    <section className="activity-section activity-history" aria-labelledby="activity-history">
      <header>
        <h2 id="activity-history">{t('historyTitle')}</h2>
        {canWrite && (
          <Segmented
            label={t('historyView')}
            value={view}
            onChange={setView}
            options={(['summary', 'plans', 'log'] as const).map(value => ({
              value,
              label: t('historyView_' + value),
            }))}
          />
        )}
      </header>
      {view === 'plans' && <div className="activity-plans">{planList}</div>}
      {view === 'log' && log}
      {view === 'summary' && (
        <>
          {failed && <Notice tone="danger">{failed}</Notice>}
          {!history.ready ? (
            <Skeleton className="skeleton-line" count={6} />
          ) : days.length === 0 ? (
            <EmptyState compact icon={<Clock size={24} />} title={t('historyNothing')}>
              {t('historyEmptyHint')}
            </EmptyState>
          ) : (
            days.map(({ day, rows }) => (
              <section className="past-day" key={day} aria-label={dayName(day, i18n.language)}>
                <h3>{dayName(day, i18n.language)}</h3>
                <ul>
                  {rows.map(row => (
                    <Row
                      key={row.key}
                      row={row}
                      fresh={row.time > seen}
                      matched={matched}
                      open={open === row.key}
                      onToggle={() => setOpen(open === row.key ? null : row.key)}
                      action={
                        !canWrite ? null : row.type === 'plan' ? (
                          <Button size="s" onClick={() => void openPlan(row.plan)}>
                            {t(row.undone || row.kind !== 'organize' ? 'historyPlan' : 'historyPlanUndo')}
                          </Button>
                        ) : row.type === 'job' && !isReplaced(row.jobs[0], history.jobs) ? (
                          resumeOf(row.jobs[0])
                        ) : null
                      }
                      extra={
                        // Going on with a task a later one has replaced is rarely wanted, so it is a step away.
                        row.type === 'job' && isReplaced(row.jobs[0], history.jobs) && resumeOf(row.jobs[0])
                      }
                    />
                  ))}
                </ul>
              </section>
            ))
          )}
          {history.ready && history.hasOlder && (
            <Button loading={history.busy} onClick={() => void history.older()}>
              {t('historyOlder')}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

/** When this page was last looked at, so what came in since then can be marked. */
function useLastVisit() {
  const [seen] = useState(() => {
    const saved = Number(localStorage.getItem(collectionStorageKey('activity-seen')));
    return saved > 0 ? saved : Number.POSITIVE_INFINITY;
  });
  useEffect(() => {
    const save = () =>
      localStorage.setItem(collectionStorageKey('activity-seen'), String(Math.floor(Date.now() / 1000)));
    save();
    return save;
  }, []);
  return seen;
}

function dayName(day: string, language: string) {
  const date = new Date(day + 'T00:00:00'),
    today = new Date();
  const ago = Math.round((new Date(today.toDateString()).getTime() - date.getTime()) / 86_400_000);
  const text = date.toLocaleDateString(language, {
    year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });
  if (ago < 0 || ago > 1) return text;
  const near = new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-ago, 'day');
  return `${near.charAt(0).toUpperCase()}${near.slice(1)} · ${text}`;
}

const EVENT_ICONS: Record<string, typeof Link2> = {
  'manual.bind': Link2,
  'manual.unbind': Link2Off,
  'manual.references': Copy,
  'issue.deferred': Clock,
  'issue.open': Undo2,
  'file.audit.enabled': ShieldCheck,
};
const PLAN_ICONS: Record<string, typeof Link2> = {
  organize: FolderInput,
  undo_organize: Undo2,
  quarantine: Copy,
  restore: ArchiveRestore,
};

function Row({
  row,
  fresh,
  matched,
  open,
  onToggle,
  action,
  extra,
}: {
  row: HistoryRow;
  fresh: boolean;
  matched: (job: string) => number;
  open: boolean;
  onToggle: () => void;
  action: ReactNode;
  /** Shown with the details. */
  extra: ReactNode;
}) {
  const { t, i18n } = useTranslation(),
    language = i18n.language;
  let icon: ReactNode,
    title: string,
    result = '',
    state = '',
    details: ReactNode = null;
  if (row.type === 'job') {
    const job = row.jobs[0];
    icon = <JobIcon kind={job.kind} size={16} />;
    title = jobTitle(t, job);
    if (row.jobs.length > 1) title = t('historyScans', { title, count: row.jobs.length });
    result = jobResult(t, job, language, matched(job.id));
    if (job.state !== 'completed') state = job.state;
    details =
      row.jobs.length > 1 ? (
        <ul className="past-entries">
          {row.jobs.map(one => (
            <li key={one.id}>
              <Clocked time={one.created} />
              <span>{numberWords(t, 'jobChecked', one.processed, language)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <JobDetails job={job} />
      );
  } else if (row.type === 'plan') {
    const Icon = PLAN_ICONS[row.kind] || FolderInput;
    icon = <Icon size={16} aria-hidden="true" />;
    const named = !!row.resource && ['organize', 'undo_organize'].includes(row.kind);
    title = named
      ? t(`plan_${row.kind}_named`, { name: row.resource })
      : t('plan_' + row.kind, { defaultValue: t('planKind_' + row.kind) });
    if (row.files !== null) result = numberWords(t, 'jobFiles', row.files, language);
    state = row.undone ? 'moveUndone' : row.state === 'completed' ? '' : row.state;
  } else {
    const Icon = EVENT_ICONS[row.code] || ShieldCheck;
    icon = <Icon size={16} aria-hidden="true" />;
    title = eventTitle(t, row.code, row.entries, language);
    if (row.entries.length > 1)
      details = (
        <ul className="past-entries">
          {row.entries.map(entry => (
            <li key={entry.seq}>
              <Clocked time={entry.created} />
              <span>{eventTitle(t, row.code, [entry], language)}</span>
            </li>
          ))}
        </ul>
      );
  }
  const text = (
    <>
      <span className="past-icon" data-tone={['failed', 'partial'].includes(state) ? 'warn' : undefined}>
        {icon}
      </span>
      <span className="past-text">
        <span className="past-title" title={title}>
          {title}
          {fresh && <i className="fresh-dot" title={t('historyNew')} />}
        </span>
        {result && <span className="past-result">{result}</span>}
        {state && (
          <span
            className="activity-state"
            data-tone={['failed', 'interrupted', 'partial'].includes(state) ? 'warn' : undefined}
          >
            {t(state)}
          </span>
        )}
      </span>
    </>
  );
  return (
    <li className="past-row" data-kind={row.type === 'job' ? row.jobs[0].kind : row.type}>
      <div className="past-line">
        {details ? (
          <button type="button" className="past-main" aria-expanded={open} onClick={onToggle}>
            {text}
            <ChevronDown size={15} aria-hidden="true" />
          </button>
        ) : (
          <div className="past-main">{text}</div>
        )}
        {action}
        <Clocked time={row.time} />
      </div>
      {open && details && (
        <div className="past-details">
          {details}
          {extra}
        </div>
      )}
    </li>
  );
}
function Clocked({ time }: { time: number }) {
  const { i18n } = useTranslation(),
    date = new Date(time * 1000);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString(i18n.language)}>
      {date.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
    </time>
  );
}
function eventTitle(
  t: ReturnType<typeof useTranslation>['t'],
  code: string,
  entries: TimelineEntry[],
  language: string,
) {
  const key = 'event_' + code.replaceAll('.', '_');
  const [one] = entries;
  if (entries.length === 1 && (one.resource || code === 'file.audit.enabled'))
    return t(key + (one.work ? '_work' : '_named'), { name: one.resource, work: one.work });
  return numberWords(t, key, entries.length, language);
}
