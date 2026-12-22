import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { Work } from '../core/api';
import { emptyFilters, type Filters } from '../features/library/library';
import type { DiscoveryQuery, DiscoveryWork } from '../features/work/discovery';
import { formatRoute, parseRoute, type ListAddress, type Route, type View } from './route';

const HOME: Route = { view: 'home', work: null };
const subscribeHash = (listener: () => void) => {
  window.addEventListener('hashchange', listener);
  window.addEventListener('popstate', listener);
  return () => {
    window.removeEventListener('hashchange', listener);
    window.removeEventListener('popstate', listener);
  };
};
const readHash = () => window.location.hash;

/** Organize from left to right: find the work, file it, everything there is. */
export type OrganizeStage = 'unmatched' | 'to_file' | 'all';
export type LibraryView = { status: string; query: string; seed: { filters: Filters; at: number } | null };
type Navigation = {
  route: Route;
  go: (view: View) => void;
  /** A list at its own address. */
  openList: (list: ListAddress) => void;
  /** Opens a work over the current page. Passing the work itself paints it at once. */
  openWork: (work: Work, search?: DiscoveryQuery) => void;
  /** A VNDB work outside the collection, such as a release-calendar entry. */
  openReference: (work: DiscoveryWork) => void;
  reference: DiscoveryWork | null;
  back: () => void;
  library: LibraryView;
  setLibrary: (change: Partial<LibraryView>) => void;
  openLibrary: (status?: string, filters?: Partial<Filters>, query?: string) => void;
  /** The stage of Organize to show; '' lets the page open on the first one with something to do. */
  organizeStatus: OrganizeStage | '';
  setOrganizeStatus: (stage: OrganizeStage) => void;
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
  const hash = useSyncExternalStore(subscribeHash, readHash);
  const route = useMemo(() => parseRoute(hash) || HOME, [hash]);
  const [library, setLibraryState] = useState<LibraryView>({ status: 'all', query: '', seed: null });
  const [organizeStatus, setOrganizeStatus] = useState<OrganizeStage | ''>('');
  const [reference, setReference] = useState<DiscoveryWork | null>(null);
  const seeds = useRef(new Map<string, { work: Work; search?: DiscoveryQuery }>()).current;
  const positions = useRef(new Map<string, number>()).current;
  const shown = useRef(hash),
    depth = useRef(0);

  // Remember where each page was scrolled to, continuously: by the time a hash changes the page may already be gone.
  useEffect(() => {
    window.history.scrollRestoration = 'manual';
    const save = () => positions.set(shown.current, window.scrollY);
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
    // Two frames: the page paints its kept data first, then the position it had is reachable again.
    requestAnimationFrame(() => {
      window.scrollTo(0, y);
      requestAnimationFrame(() => window.scrollTo(0, y));
    });
  }, [hash, positions]);

  const push = useCallback((next: Route) => {
    setReference(null);
    const target = formatRoute(next);
    if (target === window.location.hash) {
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
  const { view, list } = route;
  const openList = useCallback(
    (next: ListAddress) => push({ view: 'lists', work: null, list: next }),
    [push],
  );
  const openWork = useCallback(
    (work: Work, search?: DiscoveryQuery) => {
      seeds.set(work.id, { work, search });
      push({ view, work: work.id, list });
    },
    [push, seeds, view, list],
  );
  const back = useCallback(() => {
    if (reference) {
      setReference(null);
      const y = positions.get(shown.current) || 0;
      requestAnimationFrame(() => window.scrollTo(0, y));
      return;
    }
    if (depth.current > 0) {
      depth.current--;
      window.history.back();
    } else {
      window.location.hash = formatRoute({ view, work: null, list: route.work ? list : undefined });
    }
  }, [positions, reference, view, list, route.work]);
  const setLibrary = useCallback(
    (change: Partial<LibraryView>) => setLibraryState(old => ({ ...old, ...change })),
    [],
  );
  const value: Navigation = {
    route,
    go,
    openList,
    openWork,
    openReference: work => {
      setReference(work);
      requestAnimationFrame(() => window.scrollTo(0, 0));
    },
    reference: route.work ? null : reference,
    back,
    library,
    setLibrary,
    openLibrary: (status = 'all', filters, query = '') => {
      setLibraryState({ status, query, seed: { filters: { ...emptyFilters, ...filters }, at: Date.now() } });
      push({ view: 'library', work: null });
    },
    organizeStatus,
    setOrganizeStatus,
    seedOf: id => seeds.get(id),
  };
  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}
