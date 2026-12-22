import { useEffect, useRef, useState } from 'react';
import { FileText, RefreshCw, SquareArrowOutUpRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, bytes, type Job, type Plan } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton } from '../../ui/Feedback';
import type { TimelineEntry } from './history';
import { JobDetails } from './JobDetails';
import { jobTitle } from './jobs';

type Page = { items: TimelineEntry[]; next: number | null };
type Value = TimelineEntry['details'][string];
const ID_FIELDS = new Set(['resource_id', 'work_id', 'plan_id', 'operation_id', 'issue_id', 'undo_of']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Every recorded step, one line each, for tracing exactly what happened to a file or a task. */
export function Timeline({ onPlan }: { onPlan: (plan: Plan) => void }) {
  const { t, i18n } = useTranslation(),
    generation = useRef(0);
  const [items, setItems] = useState<TimelineEntry[]>([]),
    [next, setNext] = useState<number | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [task, setTask] = useState<Job | null>(null);
  const run = async (read: () => Promise<() => void>) => {
    const current = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const apply = await read();
      if (current === generation.current) apply();
    } catch (e) {
      if (current === generation.current) setError(message(e));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  };
  const load = (cursor: number | null) =>
    run(async () => {
      const page = await api<Page>(`/timeline${cursor === null ? '' : `?before=${cursor}`}`);
      return () => {
        setItems(old => (cursor === null ? page.items : [...old, ...page.items]));
        setNext(page.next);
      };
    });
  const openTask = (id: string) =>
    run(async () => {
      const job = await api<Job>(`/jobs/${encodeURIComponent(id)}`);
      return () => setTask(job);
    });
  const openPlan = (id: string) =>
    run(async () => {
      const plan = await api<Plan>(`/plans/${encodeURIComponent(id)}`);
      return () => onPlan(plan);
    });
  useEffect(() => {
    void load(null);
    return () => {
      generation.current++;
    };
  }, []);
  function show(entry: TimelineEntry, key: string, value: Value) {
    if (value === null) return '';
    if (typeof value === 'boolean') return t(value ? 'timelineYes' : 'timelineNo');
    const text = String(value);
    if (key === 'bytes' && typeof value === 'number') return bytes(value);
    if (key === 'kind' && entry.code.startsWith('file.'))
      return t('planKind_' + text, { defaultValue: text });
    // States and job-control transitions reuse the task and matching labels.
    if (
      key === 'state' ||
      key === 'action' ||
      (['from', 'to'].includes(key) && (entry.code.startsWith('file.') || entry.code === 'job.control'))
    )
      return entry.code.startsWith('match.')
        ? t('matchState_' + text, { defaultValue: t(text, { defaultValue: text }) })
        : t(text, { defaultValue: text });
    if (key === 'resource_id' && entry.resource) return entry.resource;
    if (['to', 'work_id'].includes(key) && entry.work) return entry.work;
    if (ID_FIELDS.has(key) || ['from', 'to'].includes(key))
      return <code title={text}>{UUID.test(text) ? text.slice(0, 8) + '…' : text}</code>;
    return typeof value === 'number' ? value.toLocaleString(i18n.language) : text;
  }
  return (
    <div className="activity-log">
      <div className="activity-log-head">
        <p className="hint">{t('timelineHint')}</p>
        <IconButton label={t('refreshView')} disabled={busy} onClick={() => void load(null)}>
          <RefreshCw size={16} />
        </IconButton>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      <ul>
        {items.map(item => (
          <li key={item.seq}>
            <time dateTime={new Date(item.created * 1000).toISOString()}>
              {new Date(item.created * 1000).toLocaleString(i18n.language, {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                hourCycle: 'h23',
              })}
            </time>
            <div>
              <strong>{t('timeline_' + item.code.replaceAll('.', '_'))}</strong>
              <dl>
                {Object.entries(item.details)
                  .filter(([, value]) => value !== null)
                  .map(([key, value]) => (
                    <div key={key}>
                      <dt>{t('timelineField_' + key, { defaultValue: key })}</dt>
                      <dd>{show(item, key, value)}</dd>
                    </div>
                  ))}
              </dl>
            </div>
            {typeof item.details.plan_id === 'string' && (
              <IconButton
                size="s"
                label={t('timelineOpenPlan')}
                disabled={busy}
                onClick={() => void openPlan(String(item.details.plan_id))}
              >
                <FileText size={15} />
              </IconButton>
            )}
            {item.job_id && (
              <IconButton
                size="s"
                label={t('timelineOpenTask')}
                disabled={busy}
                onClick={() => void openTask(item.job_id)}
              >
                <SquareArrowOutUpRight size={14} />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
      {busy && !items.length && <Skeleton className="skeleton-line" count={6} />}
      {!busy && !error && !items.length && <p className="hint">{t('timelineEmpty')}</p>}
      {next !== null && (
        <Button loading={busy} onClick={() => void load(next)}>
          {t('historyOlder')}
        </Button>
      )}
      {task && (
        <Drawer
          title={jobTitle(t, task)}
          subtitle={`${t(task.state)} · ${new Date(task.created * 1000).toLocaleString(i18n.language)}`}
          onClose={() => setTask(null)}
          footer={
            <Button loading={busy} onClick={() => void openTask(task.id)}>
              {t('refreshView')}
            </Button>
          }
        >
          <p className="hint">{t('timelineTaskSnapshotHint')}</p>
          <div className="past-details">
            <JobDetails job={task} />
          </div>
        </Drawer>
      )}
    </div>
  );
}
