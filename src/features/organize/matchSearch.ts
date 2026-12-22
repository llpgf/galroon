import { api, type Resource } from '../../core/api';

export type Candidate = {
  id: string;
  title: string;
  alttitle?: string;
  description?: string;
  image?: { url: string };
  released?: string;
  developers?: { name: string }[];
  tags?: { name: string }[];
  match?: { reason: string; matched_title: string; strength: string; ambiguous?: boolean };
};
export type Found = {
  results: Candidate[];
  searched: string[];
  incomplete: boolean;
  warning?: string;
  needs_title?: boolean;
};
type Subject = Pick<Resource, 'id' | 'title' | 'path' | 'revision'>;

/** Answers of this session, so going back and forth between items, or reading one ahead, asks VNDB only once. */
const answers = new Map<string, Promise<Found>>();
const KEPT = 80;

/** Searches VNDB. With a resource and its own title, Core also uses the folder's file names, brand and date. */
export function searchWorks(query: string, resource?: Subject): Promise<Found> {
  const hinted = resource && query === resource.title;
  const key = JSON.stringify(hinted ? [resource.id, resource.revision, query] : [query]);
  const known = answers.get(key);
  if (known) return known;
  const answer = api<Found>('/vndb/search', { query, ...(hinted ? { resource_id: resource.id } : {}) });
  answers.set(key, answer);
  if (answers.size > KEPT) answers.delete(answers.keys().next().value!);
  // Only a complete answer is worth keeping.
  answer.then(
    found => found.incomplete && answers.delete(key),
    () => answers.delete(key),
  );
  return answer;
}
export function forgetSearches() {
  answers.clear();
}

const EXACT = new Set([
  'direct_id',
  'exact_brand_title',
  'exact_release',
  'exact_title',
  'exact_alias',
  'confirmed_title',
]);
/** Good enough to be offered as the answer rather than as one of several. */
export const convincing = (candidate: Candidate) =>
  !!candidate.match &&
  !candidate.match.ambiguous &&
  (candidate.match.strength === 'strong' || EXACT.has(candidate.match.reason));

const EXTRA =
  /[\s_-]*(?:オリジナル|サウンドトラック|サントラ|ドラマCD|ボイスドラマ|(?:予約|店舗|初回|早期)?特典|修正|パッチ|アップデート|全?CG|セーブ|soundtrack|\bost\b|drama ?cd|patch|save ?data).*$/i;
/** The part of a bonus's name that names its work, to find that work in the collection. */
export function workWords(title: string): string {
  const words = title.replace(EXTRA, '').trim();
  return [...words].length > 1 ? words : title;
}

export const nameOf = (candidate: Candidate) => candidate.alttitle || candidate.title;
export const studioOf = (candidate: Candidate) => candidate.developers?.map(d => d.name).join('、') || '';

export const DEFAULT_EDITION = 'Unclassified edition';
/** Adds the work to the collection, or finds the card it already has, and answers its id. */
export async function addWork(candidate: Candidate | { title: string }): Promise<string> {
  const work =
    'id' in candidate
      ? {
          title: candidate.title,
          original_title: candidate.alttitle || candidate.title,
          vndb_id: candidate.id,
          description: candidate.description || '',
          cover: candidate.image?.url || '',
          developer: candidate.developers?.map(d => d.name).join(', ') || '',
          released: candidate.released || '',
          tags: candidate.tags?.map(x => x.name) || [],
        }
      : { title: candidate.title, original_title: candidate.title };
  return (await api<{ id: string }>('/works', work)).id;
}
/** Binds the resource to a work and answers its new revision, which Undo needs. */
export async function bindTo(resource: Subject, work_id: string, release: string): Promise<number> {
  const bound = await api<{ revision: number }>(`/resources/${encodeURIComponent(resource.id)}/bind`, {
    work_id,
    release: release.trim() || DEFAULT_EDITION,
    revision: resource.revision,
  });
  return bound.revision;
}
/** Takes a match back. The resource waits to be matched again; the work stays in the collection. */
export const unbind = (id: string, revision: number) =>
  api(`/resources/${encodeURIComponent(id)}/references`, {
    revision,
    primary_work_id: null,
    bindings: [],
  });
