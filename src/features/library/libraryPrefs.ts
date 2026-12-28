import { readStored } from '../../core/storage';

export const SORT_OPTIONS = ['added', 'title', 'newest', 'oldest', 'status_changed', 'rating'] as const;
export type CollectionSort = (typeof SORT_OPTIONS)[number];
export const PAGE_SIZE_OPTIONS = ['infinite', '60', '100', '150', '200'] as const;
export type CollectionPageSize = (typeof PAGE_SIZE_OPTIONS)[number];
export const VIEW_MODES = ['compact', 'posters', 'details'] as const;
export type ViewMode = (typeof VIEW_MODES)[number];
export const SORT_KEY = 'galroon.collectionSort',
  PAGE_SIZE_KEY = 'galroon.collectionPageSize',
  VIEW_KEY = 'galroon.collectionView',
  GROUPS_KEY = 'galroon.collectionGroups';

const oneOf =
  <T extends string>(options: readonly T[], fallback: T) =>
  (saved: string | null): T =>
    (options as readonly string[]).includes(saved || '') ? (saved as T) : fallback;
export const parseSort = oneOf<CollectionSort>(SORT_OPTIONS, 'added');
export const parsePageSize = oneOf<CollectionPageSize>(PAGE_SIZE_OPTIONS, 'infinite');
export const parseView = oneOf<ViewMode>(VIEW_MODES, 'posters');
export const parseGroups = oneOf<'on' | 'off'>(['on', 'off'], 'on');
/** Sorts that put works under a month or a year. */
export const isGrouped = (sort: CollectionSort) => ['added', 'newest', 'oldest'].includes(sort);
export const savedCollectionSort = () => parseSort(readStored(SORT_KEY));
export const savedCollectionPageSize = () => parsePageSize(readStored(PAGE_SIZE_KEY));
