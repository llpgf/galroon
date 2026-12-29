import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  AuthenticationError,
  ConnectionLostError,
  SessionChangedError,
  api,
  connect,
  connectionSnapshot,
  isDesktop,
  requireCollectionPaging,
  sessionChanging,
  subscribeConnection,
  type AccessIdentity,
  type CollectionContext,
  type ConnectionSnapshot,
  type Isolated,
  type Plan,
  type Root,
  type Trial,
} from '../core/api';
import { latestOnly, readCatalogView } from '../core/catalogRefresh';
import { startCatalogPolling, type CatalogChange } from '../core/catalogPolling';
import { reportClientError } from '../core/clientDiagnostics';
import { CatalogGenerationContext } from '../core/useOwnedWorks';
import type { JobPage } from '../features/activity/JobHistory';
import { TermsProvider } from '../ui/terms';
import { useUpdates } from './useUpdates';

const ACTIVE_JOB_STATES = new Set(['queued', 'running', 'pausing', 'cancelling', 'executing']);

export type Catalog = {
  /** False until the first successful read of the collection. */
  ready: boolean;
  connection: ConnectionSnapshot;
  context: CollectionContext | null;
  identity: AccessIdentity | null;
  canWrite: boolean;
  /** May also move, copy and isolate files, choose folders, and change backups, accounts and updates. */
  canFile: boolean;
  /** Signed in from outside the home (docs/features/REMOTE.md). */
  outside: boolean;
  roots: Root[];
  jobPage: JobPage;
  plans: Plan[];
  isolated: Isolated[];
  summary: { works: number; unassigned: number; resources?: number };
  /** Goes up whenever the collection changed; readers use it to know when to read again. */
  generation: number;
  busy: boolean;
  error: string;
  setError: (message: string) => void;
  reportError: (error: unknown) => void;
  refresh: () => Promise<void>;
  /** Runs a change, then refreshes. Failures become the page error; `busy` disables other changes meanwhile. */
  act: (change: () => Promise<unknown>) => Promise<void>;
  touch: () => void;
  enter: () => Promise<void>;
  leave: () => void;
  updates: ReturnType<typeof useUpdates>;
};
const CatalogContext = createContext<Catalog | null>(null);
const BUILT_AS_TRIAL: Trial | null = import.meta.env.GALROON_TRIAL
  ? { build: import.meta.env.GALROON_TRIAL }
  : null;
/** Set in a test build, also before anything is connected. */
export function useTrial(): Trial | null {
  return useContext(CatalogContext)?.context?.trial ?? BUILT_AS_TRIAL;
}
export function useCatalog() {
  const value = useContext(CatalogContext);
  if (!value) throw new Error('useCatalog outside CatalogProvider');
  return value;
}

/** Owns the connection to Core and the collection-wide state every page shares. */
export function CatalogProvider({ children }: { children: ReactNode }) {
  const connection = useSyncExternalStore(subscribeConnection, connectionSnapshot);
  const [ready, setReady] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [identity, setIdentity] = useState<AccessIdentity | null>(null),
    [context, setContext] = useState<CollectionContext | null>(null);
  const [roots, setRoots] = useState<Root[]>([]),
    [jobPage, setJobPage] = useState<JobPage>({ items: [], next: null }),
    [plans, setPlans] = useState<Plan[]>([]),
    [isolated, setIsolated] = useState<Isolated[]>([]),
    [summary, setSummary] = useState<Catalog['summary']>({ works: 0, unassigned: 0 }),
    [generation, setGeneration] = useState(0);
  const updates = useUpdates(
    ready && context && !context.trial ? context.core.device.id + ':' + context.core.instance_id : null,
    context?.core.version,
  );
  const reportError = useCallback((e: unknown) => {
    reportClientError(e);
    if (isDesktop && e instanceof ConnectionLostError) return;
    if (e instanceof AuthenticationError && !isDesktop) setReady(false);
    if (!(e instanceof SessionChangedError)) setError(e instanceof Error ? e.message : String(e));
  }, []);

  // Polling and post-action refreshes overlap; only the newest read may update the shared state.
  const readLatest = useRef(latestOnly(readCatalogView)).current;
  const signature = useRef(''),
    lastChange = useRef<CatalogChange | undefined>(undefined);
  const refresh = useCallback(async () => {
    const view = await readLatest(null);
    if (!view) return;
    requireCollectionPaging(view.context);
    lastChange.current = view.changes;
    setContext(view.context);
    setIdentity(view.access);
    setRoots(view.roots);
    setJobPage(view.jobs);
    setPlans(view.plans);
    setIsolated(view.isolated);
    setSummary(view.summary);
    const next = JSON.stringify([
      view.context.library.id,
      view.changes.seq,
      view.summary.revision,
      view.roots.map(root => [root.id, root.online]),
    ]);
    if (next !== signature.current) {
      signature.current = next;
      setGeneration(n => n + 1);
    }
  }, [readLatest]);
  const enter = useCallback(async () => {
    setError('');
    await refresh();
    setReady(true);
  }, [refresh]);

  useEffect(() => {
    connect()
      .then(ok => (ok && !isDesktop ? enter() : undefined))
      .catch(reportError);
  }, [enter, reportError]);
  useEffect(() => {
    if (isDesktop && connection.phase === 'connected') void enter().catch(reportError);
  }, [connection, enter, reportError]);

  const canWrite = identity?.can_write === true,
    outside = context?.core.transport === 'remote',
    // An older Core does not say; there everyone who may edit may also move files.
    canFile = canWrite && context?.capabilities.file_operations !== false;
  useEffect(() => {
    if (ready && canWrite) void api('/matching/start', {}).catch(reportError);
  }, [ready, canWrite, reportError]);

  // Poll quickly while a task is active; otherwise only often enough to notice tasks started elsewhere.
  const jobSignature = useRef('');
  useEffect(() => {
    if (!ready) return;
    return startCatalogPolling({
      initial: lastChange.current,
      blocked: sessionChanging,
      error: reportError,
      changes: () => api<CatalogChange>('/changes'),
      refresh,
      jobs: async () => {
        const jobs = await api<JobPage>('/jobs?paged=true');
        setJobPage(jobs);
        const next = jobs.items
          .map(x => x.id + ':' + x.state + (x.kind === 'match' ? ':' + x.processed : ''))
          .join('|');
        if (next !== jobSignature.current) {
          jobSignature.current = next;
          await refresh();
        }
        return jobs.items.some(x => ACTIVE_JOB_STATES.has(x.state));
      },
    });
  }, [ready, refresh, reportError]);

  const act = useCallback(
    async (change: () => Promise<unknown>) => {
      setBusy(true);
      setError('');
      try {
        await change();
        await refresh();
      } catch (e) {
        reportError(e);
      } finally {
        setBusy(false);
      }
    },
    [refresh, reportError],
  );
  const value: Catalog = {
    ready,
    connection,
    context,
    identity,
    canWrite,
    canFile,
    outside,
    roots,
    jobPage,
    plans,
    isolated,
    summary,
    generation,
    busy,
    error,
    setError,
    reportError,
    refresh,
    act,
    touch: useCallback(() => setGeneration(n => n + 1), []),
    enter,
    leave: useCallback(() => {
      setReady(false);
      setIdentity(null);
    }, []),
    updates,
  };
  return (
    <CatalogContext.Provider value={value}>
      <CatalogGenerationContext.Provider value={generation}>
        <TermsProvider available={!!context?.capabilities.term_names}>{children}</TermsProvider>
      </CatalogGenerationContext.Provider>
    </CatalogContext.Provider>
  );
}
