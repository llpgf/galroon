import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => 'en', setItem: () => {} });
  vi.stubGlobal('document', { documentElement: {} });
});
import i18n from '../../i18n/i18n';
import type { Job, JobSummary, Plan, Root } from '../../core/api';
import { causeHint, groupIssues } from './causes';
import { buildHistory, type TimelineEntry } from './history';
import { halfDone, isReplaced, jobResult, jobTitle, progressOf } from './jobs';
import { NowPanel } from './NowPanel';
import type { Issue } from './useIssuePages';

const none: JobSummary = {
  version: 1,
  new_works: 0,
  new_editions: 0,
  new_resources: 0,
  new_files: 0,
  updated_files: 0,
  unmatched_resources: 0,
  needs_review: 0,
  skipped: 0,
  failed: 0,
};
const NOON = new Date(2026, 11, 22, 12).getTime() / 1000;
const job = (id: string, change: Partial<Job> = {}): Job => ({
  id,
  kind: 'scan',
  state: 'completed',
  processed: 0,
  discovered: 0,
  bytes: 0,
  errors: 0,
  message: '',
  created: NOON,
  root_id: 'r',
  source: 'NAS Galgame',
  summary: none,
  ...change,
});
const entry = (seq: number, change: Partial<TimelineEntry> = {}): TimelineEntry => ({
  seq,
  job_id: '',
  code: 'manual.bind',
  created: NOON + seq,
  details: { to: 'w' },
  ...change,
});

describe('one-line summaries', () => {
  const t = i18n.t.bind(i18n);
  it('says what was scanned and only the numbers that are not zero', () => {
    const scan = job('a', { summary: { ...none, new_resources: 3, new_files: 12, unmatched_resources: 2 } });
    expect(`${jobTitle(t, scan)}: ${jobResult(t, scan, 'en')}`).toBe(
      'Scanned NAS Galgame: 3 new resources, 12 new files',
    );
    expect(jobResult(t, job('b'), 'en')).toBe('no changes');
    expect(jobTitle(t, job('c', { scope: '2026-12', state: 'running' }))).toBe(
      'Scanning NAS Galgame / 2026-12',
    );
  });
  it('leads a matching run with what it matched', () => {
    const match = job('m', { kind: 'match', summary: { ...none, new_works: 2, needs_review: 1 } });
    expect(jobResult(t, match, 'en', 7)).toBe('7 matched, 2 new works, 1 to review');
  });
  it('still reads well from a Core that names nothing', () => {
    const old = job('o', { source: undefined, root_id: undefined, summary: null, processed: 1200 });
    expect(`${jobTitle(t, old)}: ${jobResult(t, old, 'en')}`).toBe('Scanned a source: 1,200 files checked');
  });
  it('shows a share only where the total is known', () => {
    expect(progressOf(job('s', { processed: 5, discovered: 5 }))).toBeNull();
    expect(progressOf(job('m', { kind: 'match', processed: 5, discovered: 20 }))).toBe(0.25);
  });
});

describe('half-done tasks', () => {
  it('keeps what can go on and drops what a later task has taken over', () => {
    const jobs = [
      job('new', { kind: 'match', root_id: null }),
      job('old', { kind: 'match', root_id: null, state: 'interrupted' }),
      job('here', { state: 'interrupted' }),
      job('there', { state: 'interrupted', root_id: 'other' }),
      job('again', { state: 'interrupted' }),
      job('copy', { kind: 'acquire', state: 'interrupted' }),
      job('hold', { kind: 'acquire', state: 'paused' }),
    ];
    expect(halfDone(jobs).map(j => j.id)).toEqual(['here', 'there', 'hold']);
  });
  it('shows the reason and how to go on, but no controls to someone who may only look', () => {
    const paused = job('p', { kind: 'match', state: 'paused', processed: 4, discovered: 10, message: 'Why' });
    const panel = (onAction?: () => void) =>
      renderToStaticMarkup(
        <NowPanel
          jobs={[paused]}
          matching={null}
          matched={() => 0}
          error=""
          busy={false}
          onAction={onAction}
        />,
      );
    expect(panel(vi.fn())).toContain('Why');
    expect(panel(vi.fn())).toContain('Resume');
    expect(panel(vi.fn())).toContain('4 of 10');
    expect(panel()).not.toContain('<button');
  });
});

it('lets a later task replace an older one about the same thing', () => {
  const jobs = [
    job('1'),
    job('2', { root_id: 'other' }),
    job('3', { state: 'cancelled' }),
    job('4', { kind: 'acquire', root_id: null, resource: 'A' }),
    job('5', { kind: 'acquire', root_id: null, resource: 'B', state: 'failed' }),
  ];
  expect(jobs.filter(j => isReplaced(j, jobs)).map(j => j.id)).toEqual(['3']);
});

describe('history', () => {
  const rows = (...args: Parameters<typeof buildHistory>) => buildHistory(...args).flatMap(day => day.rows);
  it('splits by day, newest first', () => {
    const days = buildHistory([job('a'), job('b', { created: NOON - 86_400 })], [entry(1)], []);
    expect(days.map(day => day.day)).toEqual(['2026-12-22', '2026-12-21']);
    expect(days[0].rows.map(row => row.type)).toEqual(['event', 'job']);
  });
  it('folds runs of the same small thing and nothing else', () => {
    const quiet = [1, 2, 3].map(i => job('q' + i, { created: NOON - i }));
    const other = job('other', { created: NOON - 4, root_id: 'other' });
    const busy = job('busy', { created: NOON - 5, summary: { ...none, new_files: 1 } });
    const found = rows(
      [...quiet, other, busy],
      [entry(1), entry(2), entry(3, { details: { from: 'w', to: null } })],
      [],
    );
    expect(
      found.map(row =>
        row.type === 'job' ? row.jobs.length : row.type === 'event' ? row.entries.length : 0,
      ),
    ).toEqual([1, 2, 3, 1, 1]);
  });
  it('turns the steps of a file plan into one move and leaves previews out', () => {
    const steps = (plan: string, ...states: string[]) =>
      states.map((to, i) =>
        entry(i + 1, {
          code: i ? 'file.plan.state' : 'file.plan.created',
          details: i
            ? { plan_id: plan, kind: 'organize', to }
            : { plan_id: plan, kind: 'organize', state: to, files: 4 },
          resource: 'Clover',
        }),
      );
    const moved = steps('moved', 'ready', 'approved', 'executing', 'completed');
    const found = rows([], [...moved, ...steps('looked', 'ready', 'superseded')], []);
    expect(found).toMatchObject([
      { type: 'plan', plan: 'moved', state: 'completed', files: 4, resource: 'Clover', undone: false },
    ]);
    const undone = { id: 'moved', kind: 'organize', state: 'completed', items: [], reversed_by: 'x' };
    expect(rows([], moved, [undone as unknown as Plan])[0]).toMatchObject({ undone: true });
  });
  it('stops where one of its lists still has a gap', () => {
    const found = rows([job('a'), job('b', { created: NOON - 50 })], [entry(1)], [], NOON - 10);
    expect(found.map(row => row.key)).toEqual(['event:1', 'job:a']);
  });
});

describe('what needs a person', () => {
  const online = { id: 'r', label: 'NAS', online: true } as Root,
    offline = { ...online, online: false };
  const issue = (id: number, category: string, kind: string, change: Partial<Issue> = {}): Issue => ({
    id,
    category,
    kind,
    resource_id: 'res' + id,
    root_id: 'r',
    state: 'open',
    reason: '',
    revision: 1,
    title: 'T' + id,
    path: null,
    source: 'NAS',
    ...change,
  });
  it('groups by cause with one step each and leaves everyday matching for last', () => {
    const causes = groupIssues(
      [
        issue(1, 'matching', 'unmatched'),
        issue(2, 'matching', 'unmatched'),
        issue(3, 'matching', 'query_failed'),
        issue(4, 'availability', 'missing'),
        issue(5, 'availability', 'missing'),
        issue(6, 'acquire', 'acquire_failed'),
        issue(7, 'acquire', 'acquire_failed'),
      ],
      [online],
      [],
    );
    expect(causes.map(c => [c.kind, c.step, c.issues.length])).toEqual([
      ['acquire_failed', 'task', 1],
      ['acquire_failed', 'task', 1],
      ['missing', 'scan', 2],
      ['query_failed', 'rematch', 1],
      ['unmatched', 'match', 2],
    ]);
  });
  it('explains everything about an unreachable source by just that', () => {
    const causes = groupIssues(
      [issue(1, 'availability', 'missing'), issue(2, 'source', 'unscanned', { resource_id: null })],
      [offline],
      [],
    );
    expect(causes.map(c => [c.kind, c.step, c.issues.length])).toEqual([['offline', 'sources', 2]]);
    expect(groupIssues([], [offline], [])).toHaveLength(1);
  });
  it('asks for no scan that is already running or paused', () => {
    const failed = issue(1, 'source', 'scan_interrupted', { resource_id: null });
    expect(groupIssues([failed], [online], [job('s', { state: 'running' })])).toEqual([]);
    expect(groupIssues([failed], [online], [job('s', { state: 'paused' })])).toEqual([]);
    expect(groupIssues([failed], [online], [])).toHaveLength(1);
  });
  it('leaves a source alone that catches up by itself', () => {
    const missed = issue(1, 'source', 'unscanned', { resource_id: null });
    expect(groupIssues([missed], [online], [], new Set(['r']))).toEqual([]);
    expect(groupIssues([missed], [online], [])).toMatchObject([{ kind: 'unscanned', step: 'scan' }]);
  });
  it('passes on what Core said about a failed scan', () => {
    const [cause] = groupIssues(
      [issue(1, 'source', 'scan_partial', { reason: 'Scan completed: Folder denied' })],
      [online],
      [],
    );
    expect(causeHint(i18n.t.bind(i18n), cause)).toBe('Folder denied');
  });
});
