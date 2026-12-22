import { api, type Binding } from '../../core/api';

export type KindSuggestion = {
  resource_id: string;
  revision: number;
  title: string;
  path: string;
  work_id: string;
  work_title: string;
  current: Binding['role'];
  suggested: Binding['role'];
  bytes: number;
};
export type KindsFound = { items: KindSuggestion[]; more: boolean };
/** In the order a person reads them. */
export const ROLES: Binding['role'][] = ['main', 'patch', 'save', 'extra', 'soundtrack', 'drama', 'unknown'];

export const kindKey = (s: { resource_id: string; work_id: string }) => `${s.resource_id}\u0000${s.work_id}`;

/** Changes to send for the ticked suggestions. */
export function kindChanges(items: KindSuggestion[], ticked: string[]) {
  return items
    .filter(s => ticked.includes(kindKey(s)))
    .map(s => ({ resource_id: s.resource_id, revision: s.revision, work_id: s.work_id, role: s.suggested }));
}
export const loadKinds = () => api<KindsFound>('/resource-kinds/suggestions');
/** Sets the types in one go. A resource that changed since it was read fails the whole request. */
export const applyKinds = (
  items: { resource_id: string; revision: number; work_id: string; role: Binding['role'] }[],
) => api<{ changed: number }>('/resource-kinds/apply', { items });
