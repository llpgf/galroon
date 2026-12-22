import type { TFunction } from 'i18next';
import { bytes, type Job, type JobSummary } from '../../core/api';

export const ACTIVE = ['queued', 'running', 'pausing', 'cancelling'];
export const isActive = (job: Pick<Job, 'state'>) => ACTIVE.includes(job.state);
export const canPause = (job: Pick<Job, 'state'>) => job.state === 'running';
export const canStop = (job: Pick<Job, 'state'>) =>
  ['queued', 'running', 'paused', 'interrupted'].includes(job.state);
export const canResume = (job: Pick<Job, 'state'>) =>
  ['paused', 'interrupted', 'failed', 'cancelled'].includes(job.state);

const about = (job: Job) =>
  [job.kind, job.root_id, job.kind === 'acquire' ? job.resource || job.id : ''].join();
/** A later task about the same thing has taken over. `jobs` is newest first. */
export const isReplaced = (job: Job, jobs: Job[]) =>
  jobs.slice(0, Math.max(0, jobs.indexOf(job))).some(newer => about(newer) === about(job));

/**
 * Tasks that stopped half-way and still matter. An interrupted copy isn't among them: it is already listed with
 * what needs attention.
 */
export const halfDone = (jobs: Job[]) =>
  jobs.filter(
    job =>
      job.state === 'paused' ||
      (job.state === 'interrupted' && job.kind !== 'acquire' && !isReplaced(job, jobs)),
  );

/** Scans can't know how much is left; every other task counts what it was given up front. */
export const progressOf = (job: Job) =>
  job.kind === 'scan' || !job.discovered ? null : Math.min(1, job.processed / job.discovered);

export function jobTitle(t: TFunction, job: Job): string {
  const kind = job.kind === 'acquire' && job.reuse_existing ? 'reuse' : job.kind;
  const tense = isActive(job) ? 'now' : job.state === 'completed' ? 'done' : 'stopped';
  const name =
    job.kind === 'scan'
      ? [job.source || t('jobAnySource'), job.scope].filter(Boolean).join(' / ')
      : job.resource || t('jobAnyFiles');
  return t(`job_${kind}_${tense}`, { name });
}

export const JOB_NUMBERS: (keyof JobSummary)[] = [
  'new_works',
  'new_editions',
  'new_resources',
  'new_files',
  'updated_files',
  'unmatched_resources',
  'needs_review',
  'skipped',
  'failed',
];
// The rest follows from these; it stays in the details.
const HEADLINE = {
  scan: ['new_works', 'new_editions', 'new_resources', 'new_files', 'updated_files', 'failed'],
  match: ['new_works', 'new_editions', 'needs_review', 'failed'],
} as const;

export function numberWords(t: TFunction, key: string, count: number, language: string) {
  return t(key, { count, n: count.toLocaleString(language) });
}

/** What came out of a task, in words and without the zeros. Empty while there is nothing to say yet. */
export function jobResult(t: TFunction, job: Job, language: string, matched = 0): string {
  const words = (key: string, count: number) => numberWords(t, key, count, language);
  const parts: string[] = [];
  if (job.kind === 'scan' || job.kind === 'match') {
    if (matched) parts.push(words('jobMatched', matched));
    if (job.summary) {
      for (const key of HEADLINE[job.kind])
        if (job.summary[key]) parts.push(words('jobSummary_' + key, job.summary[key]));
    } else if (job.processed) parts.push(words('jobChecked', job.processed));
    if (!parts.length && job.state === 'completed') return t('jobNoChanges');
  } else {
    if (job.processed) parts.push(words(job.kind === 'artwork' ? 'jobImages' : 'jobFiles', job.processed));
    if (job.bytes) parts.push(bytes(job.bytes));
    if (job.errors) parts.push(words('jobSummary_failed', job.errors));
  }
  return parts.join(t('listSeparator'));
}

export const nothingChanged = (job: Job) =>
  job.kind === 'scan' &&
  job.state === 'completed' &&
  !job.errors &&
  !!job.summary &&
  HEADLINE.scan.every(key => !job.summary![key]);
