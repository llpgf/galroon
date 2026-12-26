import type { Artwork } from '../work/exploration';

export type FavouriteKind = 'character' | 'person' | 'company';
export const KINDS: FavouriteKind[] = ['character', 'person', 'company'];
export type Favourite = {
  id: string;
  kind: FavouriteKind;
  name: string;
  original?: string | null;
  image?: Artwork | null;
  added: number;
};
