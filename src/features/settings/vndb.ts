export type VndbRow = {
  subject_id: number;
  field: 'status' | 'rating' | 'entry';
  title: string;
  work_id: string | null;
  local: number | null;
  remote: number | null;
  base: number | null;
  remote_rating: number | null;
  kind: string;
  candidates: { id: string; title: string }[];
  fingerprint: string;
};
export type VndbState = {
  running: boolean;
  account: null | {
    user: { id: string; username: string };
    mode: 'full' | 'existing';
    automatic: boolean;
    initialized: boolean;
    last_sync: number | null;
    error: string;
  };
  preview: string | null;
  rows: VndbRow[];
  results?: { subject_id: number; field: string; ok: boolean; error?: string }[];
};
export function vndbValue(field: string, value: number | null, t: (key: string) => string): string {
  if (value === null) return t('vnsNotCollected');
  if (field === 'rating') return value === 0 ? t('vnsUnrated') : (value / 10).toFixed(1);
  return t(['none', 'playing', 'completed', 'on_hold', 'dropped', 'backlog'][value] || 'vnsUnknownStatus');
}
export function defaultVndbAction(row: VndbRow) {
  if (row.kind === 'same') return row.base === row.local ? '' : 'same';
  return ({ import: 'import', pull: 'remote', push: 'local' } as Record<string, string>)[row.kind] || '';
}
export function vndbChoice(row: VndbRow, action: string) {
  return {
    subject_id: row.subject_id,
    field: row.field,
    fingerprint: row.fingerprint,
    action: action.startsWith('match:') ? 'match' : action,
    work_id: action.startsWith('match:') ? action.slice(6) : null,
  };
}
