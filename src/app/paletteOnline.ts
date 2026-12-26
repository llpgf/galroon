import { useEffect, useRef, useState } from 'react';
import { ApiRequestError, readApi, type Work } from '../core/api';
import type { CoreMessage } from '../core/coreText';
import type { DiscoveryWork } from '../features/work/discovery';
import type { Artwork } from '../features/work/exploration';
import type { Site } from '../ui/SiteLink';
import type { EntityKind, FoundEntity } from './paletteSearch';

type Elsewhere = {
  bangumi_id?: number | null;
  steam_id?: number | null;
  /** Where it opens when there is no page for it here. */
  page?: string | null;
};
/** What was found beyond the collection, whether or not it is in it. */
export type OnlineWork = Elsewhere & {
  vndb_id: string | null;
  title: string;
  alttitle: string | null;
  released: string | null;
  image: Artwork | null;
  developers: DiscoveryWork['developers'] | null;
  /** The other title or alias that fits, when neither title shown does. */
  matched: string | null;
  /** The work in the collection. */
  owned: Work | null;
};
export type OnlineEntity = Elsewhere &
  Omit<FoundEntity, 'roles' | 'id'> & {
    /** On VNDB. */
    id: string | null;
    /** The original title of the work a character is shown with. */
    alttitle: string | null;
  };
export type OnlineAnswer = {
  source: Site;
  groups: (
    | { kind: 'work'; more: boolean; items: OnlineWork[] }
    | { kind: EntityKind; more: boolean; items: OnlineEntity[] }
  )[];
  /** Why a part of it is missing. */
  failed: ({ error: string } & Omit<CoreMessage, 'message'>) | null;
  /** Bangumi was asked without an account, which leaves out adult games. */
  limited?: boolean;
};
export type Online = {
  words: string;
  /** Still awaited. */
  asking: Site[];
  /** In the order they arrived, so that a later one goes below what is already being read. */
  answers: OnlineAnswer[];
  errors: { source: Site; error: unknown }[];
};

/** A result, and everyone who has it. */
export type Shared<T> = T & { sources: Site[] };
export type OnlineSection = { source: Site; first: number | null } & (
  | { kind: 'work'; items: Shared<OnlineWork>[] }
  | { kind: EntityKind; items: Shared<OnlineEntity>[] }
);
/** What each has found, below one another. Whatever several have stays where it was first, and says so. */
export function onlineSections(answers: OnlineAnswer[]): OnlineSection[] {
  type Found = OnlineWork | OnlineEntity;
  const seen = new Map<string, Shared<Found>>();
  const add = (source: Site, items: Found[]) => {
    const fresh: Shared<Found>[] = [];
    for (const item of items) {
      const names = ['id' in item ? item.id : item.vndb_id, 'owned' in item && item.owned?.id];
      const known_by = names.filter((key): key is string => !!key);
      // A page elsewhere can belong to several works, so it only stands for what nothing else is known of.
      const keys = known_by.length || !item.page ? known_by : [item.page];
      const known = keys.map(key => seen.get(key)).find(Boolean);
      const shown: Shared<Found> = known || { ...item, sources: [source] };
      if (known) {
        if (!known.sources.includes(source)) known.sources.push(source);
        known.bangumi_id ??= item.bangumi_id;
        known.steam_id ??= item.steam_id;
        known.matched ??= item.matched;
      } else fresh.push(shown);
      for (const key of keys) seen.set(key, shown);
    }
    return fresh;
  };
  const out: OnlineSection[] = [];
  for (const { source, groups } of answers)
    for (const group of groups) {
      const items = add(source, group.items);
      const first = group.more && items.length === group.items.length ? items.length : null;
      if (items.length) out.push({ source, first, kind: group.kind, items } as OnlineSection);
    }
  return out;
}

const NOTHING = { asking: [], answers: [], errors: [] };
/** Asks each site only when told to. What they find belongs to the words asked for and goes when those change. */
export function useOnlineSearch(words: string, sites: readonly Site[]) {
  const [online, setOnline] = useState<Online | null>(null);
  const request = useRef<AbortController>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      setOnline(null);
    },
    [words],
  );
  const current = online?.words === words ? online : null;
  /** Everyone at first, and later whoever has not answered in full. */
  const ask = () => {
    if (!words || current?.asking.length) return;
    const done = current?.answers.filter(answer => !answer.failed).map(answer => answer.source) || [];
    const asking = sites.filter(site => !done.includes(site));
    if (!asking.length) return;
    const controller = new AbortController();
    request.current = controller;
    setOnline({ ...NOTHING, ...current, words, asking, errors: [] });
    for (const source of asking) {
      const settle = (change: (online: Online) => Partial<Online>) => {
        if (controller.signal.aborted) return;
        setOnline(
          now => now && { ...now, asking: now.asking.filter(site => site !== source), ...change(now) },
        );
      };
      readApi<OnlineAnswer>(
        '/search/online?' + new URLSearchParams({ q: words, source }),
        controller.signal,
      ).then(
        answer =>
          settle(({ answers }) => ({
            answers: answers.some(old => old.source === source)
              ? answers.map(old => (old.source === source ? answer : old))
              : [...answers, answer],
          })),
        error => settle(({ errors }) => ({ errors: [...errors, { source, error }] })),
      );
    }
  };
  return { online: current, ask };
}
/** Core does not offer this here: it is older than the app, or keeps it from this device. */
export const refused = (error: unknown) =>
  error instanceof ApiRequestError && [403, 404].includes(error.status);
