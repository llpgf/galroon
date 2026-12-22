import type { SyncService } from './SyncAccount';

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

export const BANGUMI_SYNC: SyncService<BangumiRow> = {
  prefix: 'bgm',
  name: 'Bangumi',
  path: '/bangumi',
  tokenUrl: 'https://next.bgm.tv/demo/access-token',
  defaultAction: defaultBangumiAction,
  choice: bangumiChoice,
  view: (row, value, t) => {
    const cleared = row.kind === 'cleared';
    return {
      key: row.fingerprint,
      title: row.title,
      href: `https://bgm.tv/subject/${row.subject_id}`,
      kind: row.kind,
      reason: t('bgmKind_' + row.kind + (row.kind === 'match' && row.suggested ? '_suggested' : '')),
      local: t(bangumiLocalStatus(row.local)),
      remote: t(bangumiStatus(row.remote)),
      value,
      label: t('bgmChooseFor', { title: row.title }),
      options: [
        { value: '', label: t(cleared ? 'bgmIgnoreCleared' : 'bgmLeave') },
        ...(row.work_id
          ? [
              ...(row.local !== 0
                ? [{ value: 'local', label: t(row.remote === null ? 'bgmCreateRemote' : 'bgmUseLocal') }]
                : []),
              ...(row.remote !== null
                ? [{ value: 'remote', label: t(cleared ? 'bgmUseRemoteCleared' : 'bgmUseRemote') }]
                : []),
            ]
          : [
              { value: 'import', label: t('bgmImportCard') },
              ...row.candidates.map(work => ({
                value: 'match:' + work.id,
                label: t('bgmMatch', { title: work.title }),
              })),
              { value: 'skip', label: t('bgmIgnore') },
            ]),
      ],
    };
  },
};
