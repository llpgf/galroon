import type { Job, Plan } from '../../core/api';
import { nothingChanged } from './jobs';

export type TimelineEntry = {
  seq: number;
  job_id: string;
  code: string;
  created: number;
  details: Record<string, string | number | boolean | null>;
  /** Current names of what the entry is about. An older Core leaves these out. */
  resource?: string | null;
  work?: string | null;
};
export type HistoryRow =
  | { type: 'job'; key: string; time: number; jobs: Job[] }
  | { type: 'event'; key: string; time: number; code: string; entries: TimelineEntry[] }
  | {
      type: 'plan';
      key: string;
      time: number;
      plan: string;
      kind: string;
      state: string;
      files: number | null;
      resource: string;
      undone: boolean;
    };
export type HistoryDay = { day: string; rows: HistoryRow[] };

export const DECISIONS = new Set([
  'manual.bind',
  'manual.references',
  'issue.triage',
  'file.audit.enabled',
  'file.plan.created',
  'file.plan.state',
]);
/** Plans that only got as far as a preview moved nothing; they stay under file plans. */
const MOVED = ['executing', 'partial', 'completed', 'failed'];

const dayOf = (seconds: number) => {
  const d = new Date(seconds * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** Matching and unmatching read differently, so they never share a row. */
const eventKind = (entry: TimelineEntry) =>
  entry.code === 'manual.bind' && !entry.details.to
    ? 'manual.unbind'
    : entry.code === 'issue.triage'
      ? 'issue.' + entry.details.state
      : entry.code;

/**
 * One history out of finished tasks, decisions and file moves, newest first and split by day. Each source is
 * read in pages, so nothing older than `since` is shown: below that line one of them may still have a gap.
 * Runs of the same small thing (scans that found nothing, one match after another) become one row.
 */
export function buildHistory(
  jobs: Job[],
  entries: TimelineEntry[],
  plans: Plan[],
  since = -Infinity,
): HistoryDay[] {
  const rows: HistoryRow[] = jobs.map(job => ({
    type: 'job',
    key: 'job:' + job.id,
    time: job.created,
    jobs: [job],
  }));
  const known = new Map(plans.map(plan => [plan.id, plan]));
  const moves = new Map<string, TimelineEntry[]>();
  for (const entry of entries) {
    if (!DECISIONS.has(entry.code)) continue;
    const plan = entry.details.plan_id;
    if (typeof plan === 'string' && entry.code.startsWith('file.plan.')) {
      moves.set(plan, [...(moves.get(plan) || []), entry]);
      continue;
    }
    rows.push({
      type: 'event',
      key: 'event:' + entry.seq,
      time: entry.created,
      code: eventKind(entry),
      entries: [entry],
    });
  }
  for (const [id, steps] of moves) {
    steps.sort((a, b) => b.seq - a.seq);
    const latest = steps[0],
      plan = known.get(id);
    const state = plan?.state ?? String(latest.details.to ?? latest.details.state ?? '');
    // Retiring a plan after it had moved files doesn't undo the move.
    const moved = [state, ...steps.map(step => String(step.details.to))].find(s => MOVED.includes(s));
    if (!moved) continue;
    const files =
      plan?.items.length ?? steps.find(step => typeof step.details.files === 'number')?.details.files;
    rows.push({
      type: 'plan',
      key: 'plan:' + id,
      time: latest.created,
      plan: id,
      kind: plan?.kind ?? String(latest.details.kind ?? ''),
      state: moved,
      files: typeof files === 'number' ? files : null,
      resource: steps.find(step => step.resource)?.resource || '',
      undone: !!plan?.reversed_by,
    });
  }
  rows.sort((a, b) => b.time - a.time || (a.key < b.key ? 1 : -1));
  const days: HistoryDay[] = [];
  for (const row of rows) {
    if (row.time < since) break;
    const day = dayOf(row.time);
    if (days.at(-1)?.day !== day) days.push({ day, rows: [] });
    const list = days.at(-1)!.rows,
      last = list.at(-1);
    if (last?.type === 'event' && row.type === 'event' && last.code === row.code) {
      last.entries.push(...row.entries);
    } else if (
      last?.type === 'job' &&
      row.type === 'job' &&
      nothingChanged(last.jobs[0]) &&
      nothingChanged(row.jobs[0]) &&
      last.jobs[0].root_id === row.jobs[0].root_id
    ) {
      last.jobs.push(...row.jobs);
    } else list.push(row);
  }
  return days;
}
