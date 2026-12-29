import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Work } from '../core/api';
import { emptyFilters, type Filters } from '../features/library/library';
import type { DiscoveryQuery, DiscoveryWork } from '../features/work/discovery';
import type { Artwork, Character, Company, Person } from '../features/work/exploration';
import { pass } from '../ui/motion';
import { formatRoute, parseRoute, type ListAddress, type Route, type View } from './route';

const HOME: Route = { view: 'home', work: null };
const readHash = () => window.location.hash;

/** Organize from left to right: find the work, file it, everything there is. */
export type OrganizeStage = 'unmatched' | 'to_file' | 'all' | 'tree';
export type LibraryView = { status: string; query: string; seed: { filters: Filters; at: number } | null };
type Entity = { id: string; name: string; original?: string; image?: Artwork };
/** A person, a character or a studio, as far as the place that names them knows. */
export type Profile =
  | { kind: 'person'; entity: Person }
  | { kind: 'character'; entity: Character }
  | { kind: 'company'; entity: Company };
type Navigation = {
  route: Route;
  go: (view: View) => void;
  /** A list at its own address. */
  openList: (list: ListAddress) => void;
  /** One of your own tags at its own address. */
  openTag: (id: string) => void;
  openSettings: (section: string) => void;
  /** A favourite character, person or company at its own address. Passing it paints its name and picture at once. */
  openEntity: (entity: Entity) => void;
  entityOf: (id: string) => Entity | undefined;
  /** Opens a work over the current page. Passing the work itself paints it at once. */
  openWork: (work: Work, search?: DiscoveryQuery) => void;
  /** A VNDB work outside the collection, such as a release-calendar entry. */
  openReference: (work: DiscoveryWork) => void;
  reference: DiscoveryWork | null;
  /** Someone's page, over whatever is open. */
  openProfile: (profile: Profile) => void;
  profile: Profile | null;
  back: () => void;
  library: LibraryView;
  setLibrary: (change: Partial<LibraryView>) => void;
  openLibrary: (status?: string, filters?: Partial<Filters>, query?: string) => void;
  /** The stage of Organize to show; '' lets the page open on the first one with something to do. */
  organizeStatus: OrganizeStage | '';
  setOrganizeStatus: (stage: OrganizeStage) => void;
  /** Opens the files that wait for a work, narrowed to this name. */
  openWaiting: (name: string) => void;
  waiting: { name: string } | null;
  seedOf: (id: string) => { work: Work; search?: DiscoveryQuery } | undefined;
};
const NavigationContext = createContext<Navigation | null>(null);
export function useNavigation() {
  const value = useContext(NavigationContext);
  if (!value) throw new Error('useNavigation outside NavigationProvider');
  return value;
}

/**
 * The address bar is the only record of where the user is, so Back, Forward, reloads and links always agree
 * with the page. Each address keeps its own scroll position for the session.
 */
export function NavigationProvider({ children }: { children: ReactNode }) {
  const [hash, setHash] = useState(readHash);
  const route = useMemo(() => parseRoute(hash) || HOME, [hash]);
  const [library, setLibraryState] = useState<LibraryView>({ status: 'all', query: '', seed: null });
  const [organizeStatus, setOrganizeStatus] = useState<OrganizeStage | ''>('');
  const [waiting, setWaiting] = useState<Navigation['waiting']>(null);
  const [reference, setReference] = useState<DiscoveryWork | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const seeds = useRef(new Map<string, { work: Work; search?: DiscoveryQuery }>()).current;
  const entities = useRef(new Map<string, Entity>()).current;
  const positions = useRef(new Map<string, number>()).current;
  const shown = useRef(hash),
    depth = useRef(0);
  /** Where the page was when a reference or a profile opened over it. They share an address, so it is kept apart. */
  const under = useRef<number | null>(null);

  // The page follows the address in one movement; a work's cover travels between its card and its page.
  useLayoutEffect(() => {
    let heading = readHash();
    const follow = () => {
      const next = readHash();
      if (next === heading) return;
      const from = parseRoute(heading) || HOME,
        to = parseRoute(next) || HOME;
      heading = next;
      const update = () => {
        under.current = null;
        setReference(null);
        setProfile(null);
        setHash(next);
      };
      // The list of settings stays where it is, so only what stands beside it changes.
      if (from.view === 'settings' && to.view === 'settings') update();
      else pass(to.work ? 'open' : from.work ? 'close' : 'page', update, to.work || from.work || undefined);
    };
    setHash(heading);
    window.addEventListener('hashchange', follow);
    window.addEventListener('popstate', follow);
    return () => {
      window.removeEventListener('hashchange', follow);
      window.removeEventListener('popstate', follow);
    };
  }, []);

  // Remember where each page was scrolled to, continuously: by the time a hash changes the page may already be gone.
  useEffect(() => {
    window.history.scrollRestoration = 'manual';
    const save = () => {
      if (under.current === null) positions.set(shown.current, window.scrollY);
    };
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, [positions]);
  /** Set by our own navigation; Back and Forward leave it unset and get their position back. */
  const fresh = useRef(false);
  useLayoutEffect(() => {
    if (shown.current === hash) return;
    const y = fresh.current ? 0 : positions.get(hash) || 0;
    fresh.current = false;
    shown.current = hash;
    // At once, so a cover on its way back finds its card, and again over two frames: the page paints its kept data first, then the position it had is reachable again.
    window.scrollTo(0, y);
    requestAnimationFrame(() => {
      window.scrollTo(0, y);
      requestAnimationFrame(() => window.scrollTo(0, y));
    });
  }, [hash, positions]);
  useLayoutEffect(() => {
    if (reference || profile) {
      window.scrollTo(0, 0);
      return;
    }
    const y = under.current;
    if (y === null) return;
    window.scrollTo(0, y);
    // Only once the page is back at its place does its position count again.
    requestAnimationFrame(() => {
      if (under.current !== y) return;
      window.scrollTo(0, y);
      under.current = null;
    });
  }, [reference, profile]);

  const push = useCallback((next: Route) => {
    const target = formatRoute(next);
    if (target === window.location.hash) {
      under.current = null;
      setReference(null);
      setProfile(null);
      window.scrollTo(0, 0);
      return;
    }
    fresh.current = true;
    depth.current++;
    window.location.hash = target;
  }, []);
  const go = useCallback(
    (view: View) => {
      // The collection keeps its place when the user comes back to it from the sidebar.
      push({ view, work: null });
      if (view === 'library') fresh.current = false;
    },
    [push],
  );
  const { view, list, entity, tag } = route;
  const openList = useCallback(
    (next: ListAddress) => push({ view: 'lists', work: null, list: next }),
    [push],
  );
  const openTag = useCallback((id: string) => push({ view: 'tags', work: null, tag: id }), [push]);
  const openSettings = useCallback(
    (section: string) => push({ view: 'settings', work: null, section }),
    [push],
  );
  const openEntity = useCallback(
    (next: Entity) => {
      entities.set(next.id, next);
      push({ view: 'favourites', work: null, entity: next.id });
    },
    [push, entities],
  );
  const openWork = useCallback(
    (work: Work, search?: DiscoveryQuery) => {
      seeds.set(work.id, { work, search });
      push({ view, work: work.id, list, entity, tag });
    },
    [push, seeds, view, list, entity, tag],
  );
  const back = useCallback(() => {
    if (profile) {
      pass('close', () => setProfile(null));
      return;
    }
    if (reference) {
      pass('close', () => setReference(null), reference.id);
      return;
    }
    if (depth.current > 0) {
      depth.current--;
      window.history.back();
    } else {
      window.location.hash = formatRoute({ view, work: null, ...(route.work && { list, entity, tag }) });
    }
  }, [profile, reference, view, list, entity, tag, route.work]);
  const setLibrary = useCallback(
    (change: Partial<LibraryView>) => setLibraryState(old => ({ ...old, ...change })),
    [],
  );
  const value: Navigation = {
    route,
    go,
    openList,
    openTag,
    openSettings,
    openEntity,
    entityOf: id => entities.get(id),
    openWork,
    openReference: work => {
      under.current ??= window.scrollY;
      pass('open', () => setReference(work), work.id);
    },
    reference: route.work ? null : reference,
    openProfile: next => {
      under.current ??= window.scrollY;
      pass('open', () => setProfile(next));
    },
    profile,
    back,
    library,
    setLibrary,
    openLibrary: (status = 'all', filters, query = '') => {
      setLibraryState({ status, query, seed: { filters: { ...emptyFilters, ...filters }, at: Date.now() } });
      push({ view: 'library', work: null });
    },
    organizeStatus,
    setOrganizeStatus,
    openWaiting: name => {
      setOrganizeStatus('unmatched');
      setWaiting({ name });
      push({ view: 'organize', work: null });
    },
    waiting,
    seedOf: id => seeds.get(id),
  };
  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}
