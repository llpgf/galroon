import type { SyncService } from './SyncAccount';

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

export const VNDB_SYNC: SyncService<VndbRow> = {
  prefix: 'vns',
  name: 'VNDB',
  path: '/vndb_sync',
  tokenUrl: 'https://vndb.org/u/tokens',
  defaultAction: defaultVndbAction,
  choice: vndbChoice,
  view: (row, value, t) => {
    const remote = vndbValue(row.field, row.remote, t);
    return {
      key: row.fingerprint,
      title: row.title,
      href: `https://vndb.org/v${row.subject_id}`,
      field: t('vnsField_' + row.field),
      kind: row.kind,
      reason: t('vnsKind_' + row.kind),
      local: vndbValue(row.field, row.local, t),
      // A new card arrives with its rating, so both are shown.
      remote:
        row.field === 'entry' && row.remote_rating
          ? `${remote} · ${vndbValue('rating', row.remote_rating, t)}`
          : remote,
      value,
      label: t('vnsChooseFor', { title: row.title, field: t('vnsField_' + row.field) }),
      options: [
        { value: '', label: t('vnsLeave') },
        ...(row.work_id
          ? [
              { value: 'local', label: t(row.remote === null ? 'vnsCreateRemote' : 'vnsUseLocal') },
              ...(row.remote !== null && row.kind !== 'unsupported'
                ? [{ value: 'remote', label: t('vnsUseRemote') }]
                : []),
            ]
          : [
              { value: 'import', label: t('vnsImportCard') },
              ...row.candidates.map(work => ({
                value: 'match:' + work.id,
                label: t('vnsMatch', { title: work.title }),
              })),
              { value: 'skip', label: t('vnsIgnore') },
            ]),
      ],
    };
  },
};
