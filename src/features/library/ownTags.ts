import { collectionStorageKey } from '../../core/api';
import { readStored, writeStored } from '../../core/storage';
import { tagNameKey } from './tagNames';

/** Answer of `/custom-tags/assignments`: your tags and how many of the asked works have each. */
export type TagState = {
  works: number;
  /** Asked for, but merged into another work or gone by now. */
  missing: string[];
  tags: { id: string; name: string; count: number }[];
  /** Names a deleted tag still holds. */
  deleted_names: string[];
};
export type TagBatch = {
  batch_id: string | null;
  works: number;
  tags: { id: string; name: string; added: number; removed: number; created: boolean }[];
};
/** What should become of a tag; one without a wish keeps the works it has. */
export type Wishes = Readonly<Record<string, boolean>>;

/** The next wish when a tag is pressed. A tag some of the works have goes to all, to none, and back to as it was. */
export function pressed(wishes: Wishes, tag: { id: string; count: number }, works: number): Wishes {
  const { [tag.id]: wish, ...others } = wishes;
  if (tag.count > 0 && tag.count < works)
    return wish === undefined
      ? { ...others, [tag.id]: true }
      : wish
        ? { ...others, [tag.id]: false }
        : others;
  return wish === undefined ? { ...others, [tag.id]: tag.count === 0 } : others;
}
/** What a checkbox shows for a tag. */
export function checked(wishes: Wishes, tag: { id: string; count: number }, works: number) {
  const wish = wishes[tag.id];
  if (wish !== undefined) return wish;
  return tag.count === 0 ? false : tag.count >= works ? true : 'mixed';
}
/** Tags the works already have, then those used last, then the rest by name as Core sent them. */
export function byUse<T extends { id: string; count: number }>(tags: T[], recent: string[]): T[] {
  const place = (tag: T) => {
    if (tag.count) return -1;
    const index = recent.indexOf(tag.id);
    return index < 0 ? recent.length : index;
  };
  return tags
    .map((tag, index) => ({ tag, index, place: place(tag) }))
    .sort((a, b) => a.place - b.place || a.index - b.index)
    .map(({ tag }) => tag);
}
export const sameName = (a: string, b: string) => tagNameKey(a) === tagNameKey(b);

const RECENT = 'recent-tags';
/** Tags used last on this device, newest first. */
export function recentTags(): string[] {
  try {
    const saved: unknown = JSON.parse(readStored(collectionStorageKey(RECENT)) || '[]');
    return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
export function rememberTags(ids: string[]) {
  if (!ids.length) return;
  writeStored(
    collectionStorageKey(RECENT),
    JSON.stringify([...ids, ...recentTags().filter(id => !ids.includes(id))].slice(0, 12)),
  );
}
