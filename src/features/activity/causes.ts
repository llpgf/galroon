import type { TFunction } from 'i18next';
import type { Job, Root } from '../../core/api';
import { coreText } from '../../core/coreText';
import { isActive } from './jobs';
import type { Issue } from './useIssuePages';

export type Step = 'match' | 'rematch' | 'suggestions' | 'scan' | 'sources' | 'task';
export type Cause = {
  key: string;
  kind: string;
  source: string;
  title?: string;
  /** What Core said, when that explains more than our own words. */
  reason: string;
  issues: Issue[];
  step: Step;
};
const MATCH_STEP: Record<string, Step> = {
  suggested: 'suggestions',
  unmatched: 'match',
  query_failed: 'rematch',
  skipped: 'rematch',
};
/** Order on the page: what blocks everything else first, the everyday matching last. */
const ORDER = [
  'offline',
  'scan_failed',
  'scan_partial',
  'scan_interrupted',
  'unscanned',
  'acquire_failed',
  'acquire_interrupted',
  'acquire_cancelled',
  'missing',
  'unverified',
  'query_failed',
  'skipped',
  'suggested',
  'unmatched',
];

/**
 * Issues as causes with one next step each. Everything one scan settles for a source is a single cause, all files
 * waiting for a work are another, and whatever happens to an unreachable source is explained by just that.
 * `now` is what the page already lists as running or half-done; `catchingUp` are sources that will be scanned without being asked.
 */
export function groupIssues(
  issues: Issue[],
  roots: Root[],
  now: Job[],
  catchingUp = new Set<string>(),
): Cause[] {
  const offline = new Map(roots.filter(root => !root.online).map(root => [root.id, root.label]));
  const scanning = new Set(now.filter(job => job.kind === 'scan' && isActive(job)).map(job => job.root_id));
  const paused = new Set(now.filter(job => job.kind === 'scan' && !isActive(job)).map(job => job.root_id));
  const causes = new Map<string, Cause>();
  for (const [id, label] of offline)
    causes.set('offline:' + id, {
      key: 'offline:' + id,
      kind: 'offline',
      source: label,
      reason: '',
      issues: [],
      step: 'sources',
    });
  for (const issue of issues) {
    const category = issue.category || 'matching',
      root = issue.root_id || '';
    // A scan of the source is already on its way, or waits in the list of half-done tasks.
    if (category === 'source' && (scanning.has(root) || paused.has(root))) continue;
    if (issue.kind === 'unscanned' && catchingUp.has(root)) continue;
    if (category !== 'matching' && category !== 'acquire' && offline.has(root)) {
      causes.get('offline:' + root)!.issues.push(issue);
      continue;
    }
    const kind = category === 'matching' && issue.suggestion?.state === 'open' ? 'suggested' : issue.kind;
    const key =
      category === 'matching'
        ? kind
        : category === 'acquire'
          ? kind + ':' + issue.id
          : `${kind}:${root || issue.source}`;
    const cause = causes.get(key);
    if (cause) cause.issues.push(issue);
    else
      causes.set(key, {
        key,
        kind,
        source: issue.source || '',
        title: issue.title || '',
        reason: ['source', 'acquire'].includes(category) ? issue.reason : '',
        issues: [issue],
        step:
          category === 'matching' ? MATCH_STEP[kind] || 'match' : category === 'acquire' ? 'task' : 'scan',
      });
  }
  const rank = (cause: Cause) => (ORDER.indexOf(cause.kind) + ORDER.length + 1) % (ORDER.length + 1);
  return [...causes.values()].sort((a, b) => rank(a) - rank(b));
}

export function causeHint(t: TFunction, cause: Cause): string {
  if (cause.kind.startsWith('scan_') || cause.kind.startsWith('acquire_')) {
    const said = coreText(t, cause.reason.replace(/^Scan \w+: /, ''));
    if (said) return said;
  }
  return t('causeHint_' + cause.kind, { defaultValue: '' });
}
