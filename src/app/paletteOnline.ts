import { useEffect, useRef, useState } from 'react';
import { ApiRequestError, readApi, type Work } from '../core/api';
import type { CoreMessage } from '../core/coreText';
import type { DiscoveryWork } from '../features/work/discovery';
import type { Artwork } from '../features/work/exploration';
import { pageOn, type Site } from '../ui/SiteLink';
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
  next?: number;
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

/** A result, and its page on each site that found it. */
export type Shared<T> = T & { pages: Partial<Record<Site, string>> };
export type OnlineSection =
  { kind: 'work'; items: Shared<OnlineWork>[] } | { kind: EntityKind; items: Shared<OnlineEntity>[] };
/**
 * What all of them have found, one section for each kind. Whatever several have is there once, where it was first,
 * and what a later one adds goes to the end of its section.
 */
export function onlineSections(answers: OnlineAnswer[]): OnlineSection[] {
  type Found = OnlineWork | OnlineEntity;
  const seen = new Map<string, Shared<Found>>();
  const sections = new Map<OnlineSection['kind'], Shared<Found>[]>();
  const add = (source: Site, item: Found, items: Shared<Found>[]) => {
    const id = 'id' in item ? item.id : item.vndb_id;
    const known_by = [id, 'owned' in item && item.owned?.id].filter((key): key is string => !!key);
    // A page elsewhere can belong to several works, so it only stands for what nothing else is known of.
    const keys = known_by.length || !item.page ? known_by : [item.page];
    const known = keys.map(key => seen.get(key)).find(Boolean);
    const shown: Shared<Found> = known || { ...item, pages: {} };
    if (known) {
      known.bangumi_id ??= item.bangumi_id;
      known.steam_id ??= item.steam_id;
      known.matched ??= item.matched;
    } else items.push(shown);
    const page = item.page || (source === 'vndb' && id && pageOn.vndb(id));
    if (page) shown.pages[source] ??= page;
    for (const key of keys) seen.set(key, shown);
  };
  for (const { source, groups } of answers)
    for (const { kind, items } of groups) {
      if (!sections.has(kind)) sections.set(kind, []);
      for (const item of items) add(source, item, sections.get(kind)!);
    }
  return [...sections]
    .filter(([, items]) => items.length)
    .map(([kind, items]) => ({ kind, items }) as OnlineSection);
}
/** How many of the results each site has that has answered, in the order of `sites`. */
export function onlineCounts(sites: readonly Site[], answers: OnlineAnswer[]) {
  const found = onlineSections(answers).flatMap<Shared<OnlineWork | OnlineEntity>>(section => section.items);
  return sites.flatMap(site => {
    const answer = answers.find(({ source }) => source === site);
    const count = found.filter(item => item.pages[site]).length;
    // Nothing from a site that failed is not the same as nothing there.
    if (!answer || (answer.failed && !count)) return [];
    return { site, count, more: !!answer.next || answer.groups.some(group => group.more) };
  });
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
    const retry = current?.errors.length || current?.answers.some(a => a.failed);
    const done =
      current?.answers
        .filter(
          answer =>
            !answer.failed &&
            !current.errors.some(e => e.source === answer.source) &&
            (retry || !answer.next),
        )
        .map(answer => answer.source) || [];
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
      const previous = current?.answers.find(a => a.source === source);
      const page = previous?.next;
      readApi<OnlineAnswer>(
        '/search/online?' +
          new URLSearchParams({ q: words, source, ...(page ? { page: String(page) } : {}) }),
        controller.signal,
      ).then(
        response => {
          const answer =
            page && previous
              ? {
                  ...response,
                  next: response.failed ? page : response.next,
                  groups: [...previous.groups.map(g => ({ ...g, more: false })), ...response.groups],
                }
              : response.failed
                ? { ...response, next: undefined }
                : response;
          settle(({ answers }) => ({
            answers: answers.some(old => old.source === source)
              ? answers.map(old => (old.source === source ? answer : old))
              : [...answers, answer],
          }));
        },
        error => settle(({ errors }) => ({ errors: [...errors, { source, error }] })),
      );
    }
  };
  return { online: current, ask };
}
/** Core does not offer this here: it is older than the app, or keeps it from this device. */
export const refused = (error: unknown) =>
  error instanceof ApiRequestError && [403, 404].includes(error.status);
