export type BangumiRow = {
  subject_id: number;
  title: string;
  work_id: string | null;
  local: number | null;
  remote: number | null;
  base: number | null;
  revision: number | null;
  kind: string;
  candidates: { id: string; title: string }[];
  suggested?: string | null;
  fingerprint: string;
};
export type BangumiState = {
  account: null | {
    user: { id: number; username: string; nickname: string };
    mode: 'full' | 'existing';
    automatic: boolean;
    initialized: boolean;
    last_sync: number | null;
    error: string;
  };
  preview: string | null;
  rows: BangumiRow[];
  results?: { subject_id: number; ok: boolean; error?: string }[];
};
export const bangumiStatus = (value: number | null) =>
  value === null || value === 0
    ? 'bgmNotCollected'
    : ['', 'backlog', 'completed', 'playing', 'on_hold', 'dropped'][value] || 'unknown';
// Galroon's 0 is the "No status" play state of a work in the library, not a missing collection.
export const bangumiLocalStatus = (value: number | null) => (value === 0 ? 'none' : bangumiStatus(value));
export function defaultBangumiAction(row: BangumiRow) {
  if (row.kind === 'match') return row.suggested ? 'match:' + row.suggested : '';
  if (row.kind === 'same') return row.base === row.local ? '' : 'same';
  return ({ import: 'import', pull: 'remote', push: 'local' } as Record<string, string>)[row.kind] || '';
}
export function bangumiChoice(row: BangumiRow, action: string) {
  return {
    subject_id: row.subject_id,
    fingerprint: row.fingerprint,
    action: action.startsWith('match:') ? 'match' : action,
    work_id: action.startsWith('match:') ? action.slice(6) : null,
  };
}
