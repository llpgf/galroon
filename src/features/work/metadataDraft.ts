import type { TFunction } from 'i18next';
import { bytes } from '../../core/api';

export const fields = [
  'title',
  'original_title',
  'description',
  'cover',
  'developer',
  'released',
  'tags',
  'aliases',
] as const;
export type Field = (typeof fields)[number];
export type ProviderKey = 'vndb' | 'bangumi' | 'dlsite' | 'steam';
export type PrefValue = 'auto' | ProviderKey | 'manual';
export const providerOrder: ProviderKey[] = ['vndb', 'bangumi', 'dlsite', 'steam'];
export type MetadataSnapshot = {
  source: Record<string, unknown>;
  overrides: Record<string, unknown>;
  revision: number;
  providers?: Partial<Record<ProviderKey, Record<string, unknown>>>;
  preferences?: Partial<Record<Field, PrefValue>>;
  /** The source the whole collection prefers for a field. */
  defaults?: Partial<Record<Field, ProviderKey>>;
  ids?: {
    vndb_id?: string | null;
    vndb_release?: string | null;
    bangumi_id?: number | null;
    dlsite_code?: string | null;
    steam_app_id?: number | null;
  };
};
export const format = (v: unknown) => (Array.isArray(v) ? v.join('\n') : typeof v === 'string' ? v : '');
const isNonEmpty = (v: unknown) =>
  Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim().length > 0;
export function providerField(snap: MetadataSnapshot, p: ProviderKey, f: Field): string {
  const v = snap.providers?.[p]?.[f];
  return isNonEmpty(v) ? format(v) : '';
}
export function autoField(
  snap: MetadataSnapshot,
  f: Field,
): { value: string; from?: ProviderKey | 'source' } {
  const preferred = snap.defaults?.[f];
  for (const p of preferred ? [preferred, ...providerOrder] : providerOrder) {
    const v = providerField(snap, p, f);
    if (v) return { value: v, from: p };
  }
  const base = format(snap.source[f]);
  return base ? { value: base, from: 'source' } : { value: '' };
}
export function effectiveField(
  snap: MetadataSnapshot,
  f: Field,
  pref: PrefValue,
  manualValue: string,
): string {
  if (pref === 'manual') return manualValue;
  if (pref === 'vndb' || pref === 'bangumi' || pref === 'dlsite' || pref === 'steam') {
    const chosen = providerField(snap, pref, f);
    if (chosen) return chosen;
  }
  return autoField(snap, f).value;
}
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(';base64,');
      resolve(idx >= 0 ? result.slice(idx + 8) : result);
    };
    reader.readAsDataURL(file);
  });
}
// Core accepts at most 24 MiB of JSON body for a cover upload (about 18 MiB of image once base64 adds a third)
// and stores at most 16 MiB of decoded image, so the smaller limit applies.
const COVER_BODY_LIMIT = 24 * 1024 * 1024,
  COVER_IMAGE_LIMIT = 16 * 1024 * 1024;
export const MAX_COVER_BYTES = Math.min(COVER_IMAGE_LIMIT, Math.floor((COVER_BODY_LIMIT - 64) / 4) * 3);
const coverTypes = ['image/png', 'image/jpeg', 'image/webp'];
/** Explains why a chosen cover file cannot be uploaded, or returns null when it can. */
export function coverFileProblem(
  file: { size: number; type: string; name: string },
  t: TFunction,
): string | null {
  if (file.type ? !coverTypes.includes(file.type) : !/\.(png|jpe?g|webp)$/i.test(file.name))
    return t('metadataCoverWrongType');
  if (file.size > MAX_COVER_BYTES)
    return t('metadataCoverTooLarge', { size: bytes(file.size), limit: bytes(MAX_COVER_BYTES) });
  return null;
}
export type MetadataDraft = { prefs: Record<Field, PrefValue>; manual: Record<Field, string> };
/** Builds the editor draft from a server snapshot. Fields in `edited` keep the values from
 * `current`, so a source fetch never discards edits that have not been saved yet. */
export function draftFromSnapshot(
  s: MetadataSnapshot,
  current?: MetadataDraft,
  edited: ReadonlySet<Field> = new Set(),
): MetadataDraft {
  const prefs = {} as Record<Field, PrefValue>;
  const manual = {} as Record<Field, string>;
  for (const f of fields) {
    if (current && edited.has(f)) {
      prefs[f] = current.prefs[f];
      manual[f] = current.manual[f];
      continue;
    }
    const hasOverride = Object.hasOwn(s.overrides, f);
    prefs[f] = s.preferences?.[f] || (hasOverride ? 'manual' : 'auto');
    manual[f] = hasOverride ? format(s.overrides[f]) : '';
  }
  return { prefs, manual };
}
/** The request that saves a draft: every field's source, and the text of those written by hand. */
export function saveBody(draft: MetadataDraft, revision: number) {
  const patch: Record<string, unknown> = {};
  for (const f of fields)
    if (draft.prefs[f] === 'manual')
      patch[f] = ['tags', 'aliases'].includes(f)
        ? draft.manual[f]
            .split('\n')
            .map(x => x.trim())
            .filter(Boolean)
        : draft.manual[f];
  return { revision, patch, reset: [], preferences: { ...draft.prefs } };
}
/** Whether one of these fields was changed between two states of a work, for example on another device. */
export function changedSince(before: MetadataSnapshot, now: MetadataSnapshot, which: Iterable<Field>) {
  const [a, b] = [draftFromSnapshot(before), draftFromSnapshot(now)];
  return [...which].some(
    f => a.prefs[f] !== b.prefs[f] || (a.prefs[f] === 'manual' && a.manual[f] !== b.manual[f]),
  );
}
/** Whether saving would change anything. Text kept aside while another source is chosen does not count. */
export function draftChanged(draft: MetadataDraft, snapshot: MetadataSnapshot) {
  const saved = draftFromSnapshot(snapshot);
  return fields.some(
    f =>
      draft.prefs[f] !== saved.prefs[f] ||
      (draft.prefs[f] === 'manual' && draft.manual[f] !== saved.manual[f]),
  );
}
