import { useEffect, useMemo, useState } from 'react';
import { ApiRequestError, collectionStorageKey, readApi, type Work } from '../../core/api';
import type { CollectionPage } from '../../core/useCollectionPage';
import { retryWhileBusy } from '../../core/useCursorPage';
import { emptyFilters, type Filters } from '../library/library';

/** How many works, and how many bytes their files take. */
export type Pair = [count: number, bytes: number];
export type Tally = {
  count: number;
  bytes: number;
  completed: number;
  rated: number;
  average: number | null;
  /** How long VNDB's readers took for these works, and the part of it that is completed. */
  minutes: number;
  played: number;
  vndb: number | null;
  bangumi: number | null;
};
export type Named = Tally & { value: string; label: string };
export type Person = Tally & { id: string; name: string; original: string | null };
export type Year = Named & { statuses: Record<string, Pair>; months: Pair[] };
export type Ranking<T> = { total: number; rows: T[] };
export type Gem = {
  work: Work;
  score: number;
  votes: number | null;
  rank: number | null;
  minutes: number | null;
};
export type SiteScores = {
  linked: number;
  scored: number;
  average: number | null;
  ratings: Record<string, Pair>;
  shared: { count: number; mine: number | null; theirs: number | null };
  unplayed: Gem[];
};
export type SiteWork = {
  id: string;
  title: string;
  original_title: string;
  vndb: number | null;
  bangumi: number | null;
};
export type Point = SiteWork & { mine: number };
export const CRAFTS = ['voice', 'scenario', 'art', 'music'] as const;
export type Craft = (typeof CRAFTS)[number];
export type ScoreSite = 'vndb' | 'bangumi';
/** How many of the favourites have something, and how many of all. */
export type Share = { liked: number; all: number };
export type Compared = Share & { label: string };
export type TasteWork = { id: string; title: string; original: string };
type Theme = Compared & {
  matches?: TasteWork[];
  unclassified?: boolean;
  id: string;
  value?: string | null;
};
type TasteOptions = { favorites_only: boolean; distribution: boolean; spoilers: boolean };
export type Taste = {
  /** Present only when Core supports changing these scopes. */
  options?: TasteOptions;
  coverage?: { linked: number; incomplete: number; unavailable: number };
  /** Works and characters that Core still has to ask VNDB about. */
  pending: number;
  kinks: {
    works: Share;
    /** `value` is the filter of the collection, where it has the tag too. */
    tags: Theme[];
    other_tags?: Theme[];
    /** Distinct characters with traits in the selected works. */
    characters: number;
    groups: { group: string; rows: { id: string; label: string; all: number }[] }[];
  };
  likes: {
    works: Share;
    /** In distribution mode, every matches array indexes this same list. */
    titles?: TasteWork[];
    tags: (Compared & { value: string })[];
    studios: (Compared & { value: string })[];
    people: Partial<
      Record<Craft, (Compared & { id: string; original: string | null; matches?: number[] })[]>
    >;
    characters: {
      characters: Share;
      marked: number;
      traits: (Compared & { id: string; group: string; matches?: number[] })[];
      incomplete?: number;
    };
    /** An older Core sends the names of the traits only. */
    voices: (Person & {
      characters: number;
      traits: string[];
      trait_ids?: string[];
      trait_groups?: string[];
      trait_counts?: Share[];
      with_traits?: number;
      cast_size?: number;
      matches?: number[];
    })[];
  };
};
export type Statistics = {
  total: number;
  found: Tally;
  statuses: Record<string, Pair>;
  favorites: Pair;
  availability: Record<string, Pair>;
  ratings: Record<string, Pair>;
  years: { rows: Year[]; undated: Tally; span: [number, number] | null };
  studios: Ranking<Named>;
  tags: Ranking<Named>;
  languages: Ranking<Named>;
  /** Missing from a Core up to 0.6.6, which counts the whole collection only and knows nothing of what follows. */
  people?: Record<Craft, Ranking<Person>> & { pending: boolean };
  sites?: Record<ScoreSite, SiteScores> & {
    points: Point[];
    pending: number;
    unplayed_all?: SiteWork[];
    vndb_error?: number;
  };
  taste?: Taste;
  records?: { kind: 'best' | 'largest' | 'newest' | 'oldest'; work: Work; bytes: number }[];
};

export type Facet = 'status' | 'year' | 'studio' | 'tag' | 'language' | 'availability';
/** One value per chart: what the person clicked, with the name it had there. */
export type Choice = { facet: Facet; value: string; label: string };
export const chosen = (scope: Choice[], facet: Facet) => scope.find(choice => choice.facet === facet)?.value;
/** Choosing the chosen one again lets go of it. */
export function toggle(scope: Choice[], next: Choice): Choice[] {
  const rest = scope.filter(choice => choice.facet !== next.facet);
  return chosen(scope, next.facet) === next.value ? rest : [...rest, next];
}
/** The same choice in the words of the collection page. */
export function asFilters(scope: Choice[]): { status: string; filters: Filters } {
  const of = (facet: Facet) => chosen(scope, facet) || '';
  const tag = of('tag');
  return {
    status: of('status') || 'all',
    filters: {
      ...emptyFilters,
      year: of('year'),
      studio: of('studio'),
      language: of('language'),
      availability: of('availability'),
      ...(tag && { tags: [tag] }),
    },
  };
}

const tally = (count: number, average: number | null = null): Tally => ({
  count,
  bytes: 0,
  completed: 0,
  rated: 0,
  average,
  minutes: 0,
  played: 0,
  vndb: null,
  bangumi: null,
});
const pairs = (counts: Record<string, number> | undefined) =>
  Object.fromEntries(Object.entries(counts || {}).map(([key, count]) => [key, [count, 0] as Pair]));
/** What the collection page of an older Core says about the whole collection. */
export function fromCollection(page: CollectionPage): Statistics {
  const named = (facet: 'studio' | 'tag' | 'language' | 'year', counts: Record<string, number> | undefined) =>
    (page.options[facet] || [])
      .map(option => ({ ...option, ...tally(counts?.[option.value] || 0) }))
      .filter(row => row.count)
      .sort((a, b) => b.count - a.count);
  const ranked = (rows: Named[]) => ({ total: rows.length, rows });
  const years = named('year', page.year_counts).filter(row => Number.isFinite(Number(row.label)));
  const labels = years.map(row => Number(row.label));
  const scores = Object.entries(page.rating_counts || {});
  const rated = scores.reduce((sum, [, count]) => sum + count, 0);
  const { all: _, ...statuses } = page.status_counts;
  return {
    total: page.total,
    found: {
      ...tally(
        page.total,
        rated ? scores.reduce((sum, [score, count]) => sum + Number(score) * count, 0) / rated : null,
      ),
      completed: page.status_counts.completed || 0,
      rated,
    },
    statuses: pairs(statuses),
    favorites: [page.favorite_count || 0, 0],
    availability: pairs(page.availability_counts),
    ratings: pairs(page.rating_counts),
    years: {
      rows: years.map(row => ({ ...row, statuses: {}, months: [] })),
      undated: tally(0),
      span: labels.length ? [Math.min(...labels), Math.max(...labels)] : null,
    },
    studios: ranked(named('studio', page.studio_counts)),
    tags: ranked(named('tag', page.tag_counts)),
    languages: ranked(named('language', page.language_counts)),
  };
}

/** The last answers, so that a page that is opened again, or a filter that is taken back, shows at once. */
const remembered = new Map<string, Statistics>();
const REMEMBERED = 24;
function remember(key: string, data: Statistics) {
  remembered.delete(key);
  remembered.set(key, data);
  while (remembered.size > REMEMBERED) remembered.delete(remembered.keys().next().value!);
}
/** Names and scores that Core is still fetching appear by themselves, for as long as that takes a large collection. */
const LOOKS = 200,
  lookAgain = (looks: number) => (looks < 24 ? 5000 : 20_000);

export function useStatistics({ scope, analysis }: View, locale: string, generation: number) {
  const { status, filters } = asFilters(scope);
  const query = JSON.stringify({ filters, query: '', status, sort: 'added', titleMode: 'display', locale });
  const params = new URLSearchParams({ query });
  for (const [option, active] of Object.entries(analysis)) if (active) params.set(option, 'true');
  const search = '?' + params;
  const key = collectionStorageKey('statistics') + '|' + search;
  const [state, setState] = useState<{ key: string; data: Statistics | null; error: string }>({
    key: '',
    data: null,
    error: '',
  });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController(),
      { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (looks: number) => {
      try {
        const data = await retryWhileBusy(
          () =>
            readApi<Statistics>('/statistics' + search, signal).catch(async error => {
              if (!(error instanceof ApiRequestError) || ![403, 404].includes(error.status)) throw error;
              return fromCollection(
                await readApi<CollectionPage>('/collection?' + new URLSearchParams({ query }), signal),
              );
            }),
          signal,
        );
        if (signal.aborted) return;
        remember(key, data);
        setState({ key, data, error: '' });
        if (
          looks < LOOKS &&
          (data.people?.pending || data.sites?.pending || data.sites?.vndb_error || data.taste?.pending)
        )
          timer = setTimeout(() => void read(looks + 1), lookAgain(looks));
      } catch (error) {
        if (signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        setState(old => ({ key, data: remembered.get(key) || old.data, error: message }));
      }
    };
    void read(0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, query, search, generation, retry]);
  const current = state.key === key;
  const known = current ? null : remembered.get(key);
  return {
    data: known || state.data,
    /** Names what `data` is about: while the next answer is on its way, the page keeps the one before. */
    shown: known ? key : state.key,
    waiting: !current && !known,
    error: current ? state.error : '',
    reload: () => setRetry(n => n + 1),
  };
}

export const SORTS = ['count', 'completed', 'bytes', 'minutes', 'average', 'vndb', 'bangumi'] as const;
export type Sort = (typeof SORTS)[number];
export const BOARDS = ['studio', 'tag', ...CRAFTS, 'language'] as const;
export type Board = (typeof BOARDS)[number];
export type Measure = 'count' | 'bytes';
/** Everything the person set on the page. */
export type View = {
  scope: Choice[];
  analysis: TasteOptions;
  measure: Measure;
  stacked: boolean;
  site: ScoreSite;
  board: Board;
  sort: Sort;
  all: boolean;
};
export const START: View = {
  scope: [],
  analysis: { favorites_only: false, distribution: false, spoilers: false },
  measure: 'count',
  stacked: false,
  site: 'vndb',
  board: 'studio',
  sort: 'count',
  all: false,
};
let kept: { collection: string; view: View } | null = null;
/** It stays for the session, so the way back from a work or the collection ends at the same picture. */
export function useStatsView() {
  const collection = collectionStorageKey('statistics');
  const [view, setView] = useState(() => (kept?.collection === collection ? kept.view : START));
  return useMemo(
    () => ({
      view,
      change: (change: Partial<View>) =>
        setView(old => {
          const next = { ...old, ...change };
          kept = { collection, view: next };
          return next;
        }),
    }),
    [view, collection],
  );
}
/** Averages of a single score say little, so rows without a second one go last whatever it is. */
export function sorted<T extends Tally>(rows: T[], sort: Sort): T[] {
  const value = (row: T) => {
    if (sort === 'average') return row.rated > 1 ? row.average || 0 : 0;
    if (sort === 'vndb' || sort === 'bangumi') return row.count > 1 ? row[sort] || 0 : 0;
    return row[sort];
  };
  return rows
    .map((row, at) => ({ row, at, value: value(row) }))
    .sort((a, b) => b.value - a.value || b.row.count - a.row.count || a.at - b.at)
    .map(({ row }) => row);
}

/** One column for every year of the collection, also where a filter or the collection itself leaves a gap. */
export function yearColumns(years: Statistics['years']): { year: number; row?: Year }[] {
  if (!years.span) return [];
  const [first, last] = years.span,
    rows = new Map(years.rows.map(row => [Number(row.label), row]));
  return Array.from({ length: last - first + 1 }, (_, at) => ({
    year: first + at,
    row: rows.get(first + at),
  }));
}
/** The month most of these works came out in, once there is more than one to speak of. */
export function peakMonth(rows: Year[], at: 0 | 1): { month: number; amount: number } | null {
  const sums = Array.from({ length: 12 }, (_, month) =>
    rows.reduce((sum, row) => sum + (row.months[month]?.[at] || 0), 0),
  );
  const amount = Math.max(...sums);
  return amount > (at ? 0 : 1) ? { month: sums.indexOf(amount), amount } : null;
}
/** Where the person and a site disagree most, in both directions. */
export function tasteGaps(points: Point[], site: ScoreSite) {
  const gaps = points
    .filter(point => point[site] !== null)
    // VNDB scores can have hundredths on a ten-point scale. Compare them at that precision.
    .map(point => ({
      ...point,
      theirs: point[site]!,
      gap: Math.round((point.mine - point[site]!) * 100) / 100,
    }))
    .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap) || a.id.localeCompare(b.id));
  return {
    all: gaps,
    mine: gaps.filter(point => point.gap >= 0.5).slice(0, 5),
    theirs: gaps.filter(point => point.gap <= -0.5).slice(0, 5),
  };
}
