import type { Job, Root } from '../../core/api';

export type Watch = {
  enabled: boolean;
  exclude: string[];
  revision: number;
  status: string;
  message: string;
  needs_scan: boolean;
  pending: number;
  job_id: string | null;
  job_state: string | null;
};
export type SourceAdvice = 'offline' | 'missing' | 'unverified' | 'unscanned' | null;

/** The one thing worth doing about a source, worst first. While a scan runs there is nothing to advise. */
export function adviceFor(root: Root, watch: Watch | null, scanning: boolean): SourceAdvice {
  if (!root.online) return 'offline';
  if (scanning) return null;
  if (root.missing > 0) return 'missing';
  if (root.unverified > 0) return 'unverified';
  // A watched source catches up by itself.
  if (watch && !watch.enabled && watch.needs_scan) return 'unscanned';
  return null;
}

/** The newest scan of the source in the task list. An older Core doesn't say which source a scan was for. */
export const scansOf = (root: Root, jobs: Job[]) =>
  jobs.filter(job => job.kind === 'scan' && job.root_id === root.id);

/** A readable name for a folder that is about to become a source. */
export function nameFromPath(path: string) {
  const parts = path.split(/[\\/]+/).filter(part => part && !/^[a-z]:$/i.test(part) && part !== '?');
  return parts.at(-1) || '';
}
export const folderLines = (text: string) =>
  text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
