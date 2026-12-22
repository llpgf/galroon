import { VndbPanel } from './features/settings/VndbPanel';
import { BrandMark } from './app/BrandMark';
import { BangumiPanel } from './features/settings/BangumiPanel';
import { readCatalogView, latestOnly } from './core/catalogRefresh';
import { SourcePath } from './features/sources/SourcePath';
import { startCatalogPolling, type CatalogChange } from './core/catalogPolling';
import { MatchWorkChoices } from './features/organize/MatchWorkChoices';
import { OrganizePanel } from './features/organize/OrganizePanel';
import { StatsPanel } from './features/stats/StatsPanel';
import { CatalogGenerationContext } from './core/useOwnedWorks';
import { TaskMessages } from './features/activity/TaskMessages';
import { JobSummary } from './features/activity/JobSummary';
import { JobHistory, type JobPage } from './features/activity/JobHistory';
import { APP_VERSION } from './core/version';
import { CachedImage } from './ui/CachedImage';
import { ClientCachePanel } from './features/settings/ClientCachePanel';
import { reportClientError } from './core/clientDiagnostics';
import type { DiscoveryQuery, DiscoveryWork } from './features/work/discovery';
import { SettingsLayout } from './features/settings/SettingsLayout';
import { CollectionSearch } from './features/library/CollectionSearch';
import { rememberSearch } from './features/library/search';
import { collectionStorageKey } from './core/api';
import { CollectionWorkDetail } from './features/work/CollectionWorkDetail';
import { AutoMatchPanel } from './features/activity/AutoMatchPanel';
import { CollectionContextPanel } from './features/settings/CollectionContextPanel';
import { ResourceGrouping } from './features/organize/ResourceGrouping';
import { ConnectionBanner } from './app/ConnectionBanner';
import { UpdateBanner } from './app/UpdateBanner';
import { AboutPanel } from './features/settings/AboutPanel';
import { useUpdates } from './app/useUpdates';
import { PlanReview } from './features/organize/PlanReview';
import { LibraryBrowser } from './features/library/LibraryBrowser';
import { HomePanel } from './features/home/HomePanel';
import { ListExplorer } from './features/lists/ListExplorer';
import { titleFor, emptyFilters, type Filters } from './features/library/library';
import { WebLogin } from './app/WebLogin';
import { FirstRun, type RestoreCandidatesResponse } from './app/FirstRun';
import { AcquirePanel } from './features/organize/AcquirePanel';
import { ResourceKindsPanel } from './features/organize/ResourceKindsPanel';
import { BatchOrganizePanel } from './features/organize/BatchOrganizePanel';
import React, { useEffect, useState, useCallback, useRef, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { installDrawerKeys } from './app/drawerKeys';
import { resolveLanguage } from './i18n/i18n';
import './styles/theme.css';
import { DisplayContext, type NameMode } from './ui/display';
import { applyTheme, storedTheme, type ThemeChoice } from './app/themeChoice';
import { useTranslation } from 'react-i18next';
import {
  House,
  ChartColumn,
  Sun,
  Moon,
  Monitor,
  SunMoon,
  Languages,
  Inbox,
  BookOpen,
  LibraryBig,
  Folder,
  FolderOpen,
  Layers,
  Activity,
  Archive,
  Settings,
  Search,
  Plus,
  ArrowUpRight,
  ChevronRight,
  ChevronLeft,
  X,
  Heart,
  Pause,
  Play,
  Square,
  Check,
  ShieldCheck,
  HardDrive,
  RefreshCw,
  Globe,
  EyeOff,
} from 'lucide-react';
import {
  isLocalDesktop,
  requireCollectionPaging,
  ConnectionLostError,
  connectionSnapshot,
  subscribeConnection,
  AuthenticationError,
  signOut,
  type AccessIdentity,
  type CollectionContext,
  SessionChangedError,
  sessionChanging,
  isDesktop,
  stopCore,
  api,
  connect,
  folder,
  bytes,
  type Work,
  type Resource,
  type Root,
  type Job,
  type Plan,
  type Isolated,
} from './core/api';
const ACTIVE_JOB_STATES = new Set(['queued', 'running', 'pausing', 'cancelling', 'executing']);
/** Secondary panels load on first use so the first paint ships less code. */
function lazyPanel<C extends React.ComponentType<any>>(load: () => Promise<{ default: C }>) {
  const Panel = React.lazy(load) as React.ComponentType<any>;
  return (props: React.ComponentProps<C>) => (
    <React.Suspense
      fallback={
        <p role="status" className="loading">
          …
        </p>
      }
    >
      <Panel {...props} />
    </React.Suspense>
  );
}
const AccessPanel = lazyPanel(() =>
  import('./features/settings/AccessPanel').then(m => ({ default: m.AccessPanel })),
);
const TranslationPanel = lazyPanel(() =>
  import('./features/settings/TranslationPanel').then(m => ({ default: m.TranslationPanel })),
);
const BackupPanel = lazyPanel(() =>
  import('./features/settings/BackupPanel').then(m => ({ default: m.BackupPanel })),
);
const DiagnosticsPanel = lazyPanel(() =>
  import('./features/settings/DiagnosticsPanel').then(m => ({ default: m.DiagnosticsPanel })),
);
const OfflineArtworkPanel = lazyPanel(() =>
  import('./features/settings/OfflineArtworkPanel').then(m => ({ default: m.OfflineArtworkPanel })),
);
const ArtworkCachePanel = lazyPanel(() =>
  import('./features/settings/ArtworkCachePanel').then(m => ({ default: m.ArtworkCachePanel })),
);
const ConnectionsPanel = lazyPanel(() =>
  import('./features/settings/ConnectionsPanel').then(m => ({ default: m.ConnectionsPanel })),
);
const SourceRemap = lazyPanel(() =>
  import('./features/sources/SourceRemap').then(m => ({ default: m.SourceRemap })),
);
const SourceWatch = lazyPanel(() =>
  import('./features/sources/SourceWatch').then(m => ({ default: m.SourceWatch })),
);
const Timeline = lazyPanel(() => import('./features/activity/Timeline').then(m => ({ default: m.Timeline })));
const IssuesPanel = lazyPanel(() =>
  import('./features/activity/IssuesPanel').then(m => ({ default: m.IssuesPanel })),
);
const MatchHistory = lazyPanel(() =>
  import('./features/organize/MatchHistory').then(m => ({ default: m.MatchHistory })),
);
const PlanHistory = lazyPanel(() =>
  import('./features/organize/PlanHistory').then(m => ({ default: m.PlanHistory })),
);
const ListsWorkspace = lazyPanel(() =>
  import('./features/lists/ListsWorkspace').then(m => ({ default: m.ListsWorkspace })),
);
const DuplicatePanel = lazyPanel(() =>
  import('./features/organize/DuplicatePanel').then(m => ({ default: m.DuplicatePanel })),
);
const ResourceReferences = lazyPanel(() =>
  import('./features/organize/ResourceReferences').then(m => ({ default: m.ResourceReferences })),
);
const GroupingEditor = lazyPanel(() =>
  import('./features/work/GroupingEditor').then(m => ({ default: m.GroupingEditor })),
);
const MetadataEditor = lazyPanel(() =>
  import('./features/work/MetadataEditor').then(m => ({ default: m.MetadataEditor })),
);
import { formatRoute, parseRoute, type View } from './app/route';
type Candidate = {
  id: string;
  title: string;
  alttitle?: string;
  description?: string;
  image?: { url: string };
  released?: string;
  developers?: { name: string }[];
  tags?: { name: string }[];
  match?: { reason: string; matched_title: string; strength: string; ambiguous?: boolean };
};
function App() {
  const [initialSearch, setInitialSearch] = useState<DiscoveryQuery | null>(null),
    [collectionSeed, setCollectionSeed] = useState<{ filters: Filters; at: number } | null>(null);
  const { t, i18n } = useTranslation();
  const [ready, setReady] = useState(false),
    [view, setView] = useState<View>('home'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [query, setQuery] = useState('');
  const coreConnection = useSyncExternalStore(subscribeConnection, connectionSnapshot);
  const reportError = (e: unknown) => {
    reportClientError(e);
    if (isDesktop && e instanceof ConnectionLostError) return;
    if (e instanceof AuthenticationError && !isDesktop) setReady(false);
    if (!(e instanceof SessionChangedError)) setError(e instanceof Error ? e.message : String(e));
  };
  const [identity, setIdentity] = useState<AccessIdentity | null>(null);
  const canWrite = identity?.can_write === true;
  const [context, setContext] = useState<CollectionContext | null>(null);
  const updates = useUpdates(
    ready && context ? context.core.device.id + ':' + context.core.instance_id : null,
    context?.core.version,
  );
  const [roots, setRoots] = useState<Root[]>([]),
    [jobPage, setJobPage] = useState<JobPage>({ items: [], next: null }),
    [plans, setPlans] = useState<Plan[]>([]),
    [isolated, setIsolated] = useState<Isolated[]>([]);
  const jobs = jobPage.items;
  const [collectionGeneration, setCollectionGeneration] = useState(0),
    [collectionSummary, setCollectionSummary] = useState({ works: 0, unassigned: 0 });
  const collectionSignature = useRef('');
  const [titleMode, setTitleModeValue] = useState<'display' | 'original'>(
    localStorage.getItem('galroon.titleMode') === 'original' ? 'original' : 'display',
  );
  const setTitleMode = (mode: 'display' | 'original') => {
    setTitleModeValue(mode);
    localStorage.setItem('galroon.titleMode', mode);
  };
  const [nameMode, setNameModeValue] = useState<NameMode>(
    localStorage.getItem('galroon.nameMode') === 'original' ? 'original' : 'romanized',
  );
  const setNameMode = (mode: NameMode) => {
    setNameModeValue(mode);
    localStorage.setItem('galroon.nameMode', mode);
  };
  const [theme, setThemeValue] = useState<ThemeChoice>(storedTheme());
  const setTheme = (choice: ThemeChoice) => {
    setThemeValue(choice);
    applyTheme(choice);
  };
  const [filter, setFilter] = useState('all'),
    [safe, setSafe] = useState(
      localStorage.getItem('galroon.safe') === null
        ? !isDesktop && window.matchMedia('(max-width:700px)').matches
        : localStorage.getItem('galroon.safe') === 'true',
    ),
    [detail, setDetail] = useState<Work | null>(null),
    [matcher, setMatcher] = useState<Resource | null>(null),
    [manual, setManual] = useState(false),
    [candidates, setCandidates] = useState<Candidate[]>([]),
    [matchQuery, setMatchQuery] = useState(''),
    [matchInfo, setMatchInfo] = useState<{
      searched: string[];
      incomplete: boolean;
      warning?: string;
      needs_title?: boolean;
    } | null>(null),
    [edition, setEdition] = useState('Unclassified edition');
  const [newSource, setNewSource] = useState(false),
    [path, setPath] = useState(''),
    [label, setLabel] = useState(''),
    [scanRoot, setScanRoot] = useState<Root | null>(null),
    [scope, setScope] = useState(''),
    [excludes, setExcludes] = useState(''),
    [plan, setPlan] = useState<Plan | null>(null),
    [organizeTarget, setOrganizeTarget] = useState<Resource | null>(null),
    [organizeDest, setOrganizeDest] = useState('');
  const [firstRun, setFirstRun] = useState<{ candidates: RestoreCandidatesResponse } | null>(null);
  const firstRunChecked = useRef<string | null>(null);

  const [acquiring, setAcquiring] = useState<Resource | null>(null),
    [password, setPassword] = useState('');
  const matchEpoch = useRef(0);
  const jobSignature = useRef('');
  const catalogChange = useRef<CatalogChange | undefined>(undefined);
  const resumeChanged = useRef<() => Promise<void>>(async () => {});
  const [resuming, setResuming] = useState<Job | null>(null);
  const [groupingWork, setGroupingWork] = useState<Work | null>(null);
  const [historyResource, setHistoryResource] = useState<Pick<Resource, 'id' | 'title' | 'path'> | null>(
    null,
  );
  const [regroupResource, setRegroupResource] = useState<Resource | null>(null);
  const [referenceResource, setReferenceResource] = useState<Resource | null>(null);
  // A release-calendar entry outside the collection, shown as a VNDB reference page over Home.
  const [homeReference, setHomeReference] = useState<DiscoveryWork | null>(null);
  const homeY = useRef(0);
  const [remapping, setRemapping] = useState<Root | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [editingMetadata, setEditingMetadata] = useState<Work | null>(null);
  const detailTarget = useRef<string | null>(null);
  detailTarget.current = detail?.id || null;
  const reloadWork = async (id: string) => {
    const updated = await api<Work>(`/works/${encodeURIComponent(id)}`);
    setDetail(old => (old?.id === id && old.revision <= updated.revision ? updated : old));
    setCollectionGeneration(n => n + 1);
  };
  // Polling and post-action refreshes overlap; only the newest read may update the lists.
  const readLatestView = useRef(latestOnly(readCatalogView)).current;
  const refresh = useCallback(async () => {
    const target = detailTarget.current;
    const view = await readLatestView(target);
    if (!view) return;
    const {
      roots: s,
      jobs: j,
      plans: p,
      isolated: q,
      access,
      changes,
      context,
      summary,
      work: currentWork,
    } = view;
    requireCollectionPaging(context);
    catalogChange.current = changes;
    setContext(context);
    setIdentity(access);
    if (currentWork !== undefined) {
      setDetail(old =>
        old?.id === target ? (currentWork && old.revision > currentWork.revision ? old : currentWork) : old,
      );
    }
    setRoots(s);
    setJobPage(j);
    setPlans(p);
    setIsolated(q);
    setCollectionSummary(summary);
    const signature = JSON.stringify([
      context.library.id,
      changes.seq,
      summary.revision,
      s.map(root => [root.id, root.online]),
    ]);
    if (signature !== collectionSignature.current) {
      collectionSignature.current = signature;
      setCollectionGeneration(n => n + 1);
    }
  }, []);
  useEffect(() => {
    if (ready && detail?.id) void refresh().catch(reportError);
  }, [detail?.id, ready, refresh]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await refresh();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    connect()
      .then(ok => {
        if (ok && !isDesktop) {
          refresh()
            .then(() => setReady(true))
            .catch(reportError);
        }
      })
      .catch(reportError);
  }, [refresh]);
  useEffect(() => {
    if (isDesktop && coreConnection.phase === 'connected') {
      void refresh()
        .then(() => setReady(true))
        .catch(reportError);
    }
  }, [coreConnection, refresh]);
  useEffect(() => {
    if (ready && canWrite) void api('/matching/start', {}).catch(reportError);
  }, [ready, canWrite]);
  useEffect(() => {
    if (!ready || !identity?.can_manage_access || !context) return;
    const key = `${context.core.instance_id}:${context.library.id}`;
    if (firstRunChecked.current === key) return;
    firstRunChecked.current = key;
    let active = true;
    void api<{ configured: boolean }>('/access/status')
      .then(async status => {
        if (!active || status.configured) return;
        try {
          const candidates = await api<RestoreCandidatesResponse>('/setup/restore/candidates');
          if (active) setFirstRun({ candidates });
        } catch {
          /* 409 core_not_fresh or older Core: continue into the collection. */
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [ready, identity?.can_manage_access, context]);
  // Poll quickly while a task is active; otherwise only often enough to notice tasks started elsewhere.
  useEffect(() => {
    if (!ready) return;
    return startCatalogPolling({
      initial: catalogChange.current,
      blocked: sessionChanging,
      error: reportError,
      changes: () => api<CatalogChange>('/changes'),
      refresh,
      jobs: async () => {
        const j = await api<JobPage>('/jobs?paged=true');
        setJobPage(j);
        const signature = j.items
          .map(x => x.id + ':' + x.state + (x.kind === 'match' ? ':' + x.processed : ''))
          .join('|');
        if (signature !== jobSignature.current) {
          jobSignature.current = signature;
          await refresh();
        }
        return j.items.some(x => ACTIVE_JOB_STATES.has(x.state));
      },
    });
  }, [ready, refresh]);
  const collectionY = useRef(0);
  const [scrolled, setScrolled] = useState(false);
  // "More" menus are <details>; close them on outside clicks and Escape like a normal menu.
  useEffect(() => {
    const close = (keep?: EventTarget | null) =>
      document.querySelectorAll<HTMLDetailsElement>('details.toolbar-menu[open]').forEach(menu => {
        if (!(keep instanceof Node && menu.contains(keep))) menu.open = false;
      });
    const onClick = (e: MouseEvent) => close(e.target);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const selectWork = (w: Work) => {
    setInitialSearch(null);
    rememberSearch(query, collectionStorageKey('search-history'));
    if (!detail) collectionY.current = window.scrollY;
    setDetail(w);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  };
  const backCollection = () => {
    setDetail(null);
    requestAnimationFrame(() => window.scrollTo(0, collectionY.current));
  };
  // The collection stays mounted while other pages are open, so its filters, loaded pages and scroll position are still there on return.
  const [libraryKept, setLibraryKept] = useState<{ status: string; query: string; y: number } | null>(null);
  const navigate = (v: View, fresh = false) => {
    const leaving = view === 'library' && v !== 'library';
    const kept = leaving
      ? { status: filter, query, y: detail ? collectionY.current : window.scrollY }
      : libraryKept;
    if (leaving) setLibraryKept(kept);
    setView(v);
    setDetail(null);
    setHomeReference(null);
    if (v === 'library' && kept && !fresh && view !== 'library') {
      setFilter(kept.status);
      setQuery(kept.query);
      requestAnimationFrame(() => window.scrollTo(0, kept.y));
    } else {
      setFilter('all');
      setQuery('');
      requestAnimationFrame(() => window.scrollTo(0, 0));
    }
  };
  // Opens the collection on a status and, optionally, a fresh set of facet filters (statistics rows, home shortcuts).
  const openCollection = (status?: string, filters?: Partial<Filters>) => {
    navigate('library', true);
    if (status) setFilter(status);
    setCollectionSeed({ filters: { ...emptyFilters, ...filters }, at: Date.now() });
  };

  // Keep the address bar in step with the page, so Back, Forward and reloads land on the same page or work.
  const routeHandler = useRef<(hash: string) => void>(() => {});
  routeHandler.current = hash => {
    const route = parseRoute(hash);
    if (!route) return;
    if (route.view !== view) navigate(route.view);
    if (!route.work) {
      if (detail && route.view === view) backCollection();
      return;
    }
    if (detail?.id === route.work) return;
    void api<Work>(`/works/${encodeURIComponent(route.work)}`)
      .then(work => {
        if (parseRoute(window.location.hash)?.work !== work.id) return;
        if (!detailTarget.current) collectionY.current = window.scrollY;
        setInitialSearch(null);
        setDetail(work);
        requestAnimationFrame(() => window.scrollTo(0, 0));
      })
      .catch(() => {
        window.history.replaceState(null, '', formatRoute({ view: route.view, work: null }));
      });
  };
  const routed = useRef(false);
  useEffect(() => {
    if (!ready || routed.current) return;
    routed.current = true;
    routeHandler.current(window.location.hash);
  }, [ready]);
  useEffect(() => {
    const onPop = () => routeHandler.current(window.location.hash);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    if (!routed.current) return;
    const target = formatRoute({ view, work: detail?.id || null });
    if (window.location.hash !== target) window.history.pushState(null, '', target);
  }, [view, detail?.id]);
  const startMatch = (r: Resource) => {
    matchEpoch.current++;
    setMatcher(r);
    setManual(false);
    setMatchQuery(r.title);
    setEdition(r.release);
    setCandidates([]);
    setMatchInfo(null);
  };
  const chooseWork = async (wid: string) => {
    if (matcher)
      await api(`/resources/${encodeURIComponent(matcher.id)}/bind`, {
        work_id: wid,
        release: edition,
        revision: matcher.revision,
      });
    setMatcher(null);
    setManual(false);
  };
  const createCandidate = async (c?: Candidate) => {
    const value = c
      ? {
          title: c.title,
          original_title: c.alttitle || c.title,
          vndb_id: c.id,
          description: c.description || '',
          cover: c.image?.url || '',
          developer: c.developers?.map(d => d.name).join(', ') || '',
          released: c.released || '',
          tags: c.tags?.map(x => x.name) || [],
        }
      : { title: matchQuery, original_title: matchQuery };
    const wid = (await api<{ id: string }>('/works', value)).id;
    await chooseWork(wid);
  };
  const pickPlan = async (r: Resource) => {
    if (!isLocalDesktop()) {
      setOrganizeTarget(r);
      setOrganizeDest('');
      return;
    }
    const dest = await folder();
    if (dest) {
      const p = await api<Plan>('/plans/organize', { resource_id: r.id, destination: dest });
      setPlan(p);
    }
  };
  const renderLocalWork = (
    work: Work,
    onBack: () => void,
    onWork: (w: Work) => void,
    initialSearch: DiscoveryQuery | null = null,
    backLabel = 'back',
  ) => (
    <CollectionWorkDetail
      key={work.id + (initialSearch?.value || '')}
      work={work}
      safe={safe}
      canWrite={canWrite}
      titleMode={titleMode}
      initialSearch={initialSearch}
      backLabel={backLabel}
      onBack={onBack}
      onWork={onWork}
      roots={roots}
      busy={busy}
      act={act}
      refresh={refresh}
      onEdit={setEditingMetadata}
      onGroup={setGroupingWork}
      onReferences={setReferenceResource}
      onAcquire={r => {
        setAcquiring(r);
        setPassword('');
      }}
      onOrganize={r => void act(() => pickPlan(r))}
    />
  );
  const active = jobs.filter(j => ['running', 'queued', 'pausing'].includes(j.state)).length;
  if (!ready)
    return (
      <div className="connect">
        <div className="wordmark">
          <BrandMark />
          galroon
        </div>
        <h1>{t('tagline')}</h1>
        {isDesktop ? (
          <>
            <ConnectionBanner state={coreConnection} />
            <p>{t('connectionHelp')}</p>
            <button
              className="primary"
              disabled={
                busy ||
                ['connecting', 'reconnecting', 'restoring', 'stopping', 'repair_required'].includes(
                  coreConnection.phase,
                )
              }
              onClick={() => void connect().catch(reportError)}
            >
              {t('reconnectCore')}
            </button>
            {error && <p role="alert">{error}</p>}
          </>
        ) : (
          <>
            {error && <p role="alert">{error}</p>}
            <WebLogin
              onConnected={async () => {
                setError('');
                await refresh();
                setReady(true);
              }}
            />
          </>
        )}
      </div>
    );
  if (firstRun)
    return (
      <FirstRun
        initialCandidates={firstRun.candidates}
        onComplete={async () => {
          setFirstRun(null);
          await refresh();
        }}
        onSkip={isLocalDesktop() ? () => setFirstRun(null) : undefined}
      />
    );
  return (
    <DisplayContext.Provider value={{ names: nameMode, titles: titleMode }}>
      <CatalogGenerationContext.Provider value={collectionGeneration}>
        <>
          <a className="skip-link" href="#main-content">
            {t('skipToContent')}
          </a>
          <ConnectionBanner state={coreConnection} />
          <UpdateBanner
            state={updates.state}
            coreVersion={context?.core.version}
            canWrite={canWrite}
            updates={updates}
          />
          <div
            className="shell"
            inert={
              coreConnection.phase === 'collection_changed' ||
              (isDesktop && coreConnection.phase !== 'connected')
            }
          >
            <aside className="sidebar">
              <div className="wordmark">
                <BrandMark />
                galroon
              </div>
              <nav aria-label={t('primaryNavigation')}>
                {(
                  [
                    [
                      'navGroupLibrary',
                      [
                        ['home', House],
                        ['library', LibraryBig],
                        ['lists', Layers],
                        ['stats', ChartColumn],
                      ],
                    ],
                    [
                      'navGroupWork',
                      [
                        ['organize', Inbox],
                        ['tasks', Activity],
                      ],
                    ],
                    [
                      'navGroupStorage',
                      [
                        ['sources', Folder],
                        ['quarantine', Archive],
                      ],
                    ],
                  ] as const
                ).map(([group, items]) => (
                  <React.Fragment key={group}>
                    <div className="nav-group" aria-hidden="true">
                      {t(group)}
                    </div>
                    {items
                      .filter(([v]) => canWrite || !['organize', 'quarantine'].includes(v))
                      .map(([v, Icon]) => (
                        <button
                          key={v}
                          aria-current={view === v ? 'page' : undefined}
                          className={view === v ? 'nav active' : 'nav'}
                          onClick={() => navigate(v)}
                        >
                          <Icon size={18} />
                          {t(v)}
                          {v === 'organize' && collectionSummary.unassigned > 0 && (
                            <small>{collectionSummary.unassigned}</small>
                          )}
                          {v === 'tasks' && active > 0 && <small className="live">{active}</small>}
                        </button>
                      ))}
                  </React.Fragment>
                ))}
                <button
                  aria-current={view === 'settings' ? 'page' : undefined}
                  className={view === 'settings' ? 'nav active mobile-settings' : 'nav mobile-settings'}
                  onClick={() => navigate('settings')}
                >
                  <Settings size={18} />
                  {t('settings')}
                </button>
              </nav>
              <div className="sidebar-bottom">
                <button
                  aria-current={view === 'settings' ? 'page' : undefined}
                  className={view === 'settings' ? 'nav active' : 'nav'}
                  onClick={() => navigate('settings')}
                >
                  <Settings size={18} />
                  {t('settings')}
                </button>
                <div
                  className="theme-switch"
                  role="radiogroup"
                  aria-label={t('themeSetting')}
                  data-choice={theme}
                >
                  {(
                    [
                      ['light', Sun, 'themeLight'],
                      ['dark', Moon, 'themeDark'],
                      ['system', Monitor, 'system'],
                    ] as const
                  ).map(([value, Icon, label]) => (
                    <button
                      key={value}
                      role="radio"
                      aria-checked={theme === value}
                      aria-label={t(label)}
                      title={t(label)}
                      onClick={() => setTheme(value)}
                    >
                      <Icon size={15} />
                    </button>
                  ))}
                </div>
                <div className="core-status">
                  <span
                    className={
                      isDesktop && coreConnection.phase !== 'connected'
                        ? 'status-dot disconnected'
                        : 'status-dot'
                    }
                  />
                  <div>
                    {context?.library.name || t('localCore')}
                    <small>
                      {t(
                        isDesktop && coreConnection.phase !== 'connected'
                          ? 'connection_' + coreConnection.phase
                          : 'connected',
                      )}{' '}
                      · v{APP_VERSION}
                    </small>
                  </div>
                </div>
              </div>
            </aside>
            <main id="main-content" tabIndex={-1}>
              <header className={scrolled ? 'topbar scrolled' : 'topbar'}>
                <div className="top-actions">
                  <CollectionSearch
                    key={collectionStorageKey('search-history')}
                    storageKey={collectionStorageKey('search-history')}
                    query={query}
                    onChange={value => {
                      if (view !== 'library' || detail) navigate('library');
                      setQuery(value);
                    }}
                  />
                </div>
              </header>
              {error && (
                <div className="error-banner" role="alert">
                  <span>{error}</span>
                  <button aria-label={t('close')} onClick={() => setError('')}>
                    <X size={16} />
                  </button>
                </div>
              )}
              <div className="content">
                {identity?.role === 'web' && <p className="read-only-note">{t('readOnlySession')}</p>}

                {view === 'stats' && !detail && (
                  <StatsPanel
                    generation={collectionGeneration}
                    titleMode={titleMode}
                    onCollection={openCollection}
                  />
                )}
                {view === 'home' && !detail && (
                  <div hidden={!!homeReference}>
                    <HomePanel
                      generation={collectionGeneration}
                      safe={safe}
                      titleMode={titleMode}
                      onSelect={selectWork}
                      onCollection={openCollection}
                      onReference={work => {
                        homeY.current = window.scrollY;
                        setHomeReference(work);
                        requestAnimationFrame(() => window.scrollTo(0, 0));
                      }}
                    />
                  </div>
                )}
                {view === 'home' && !detail && homeReference && (
                  <ListExplorer
                    key={homeReference.id}
                    workKey={'vndb:' + homeReference.id}
                    title={homeReference.title}
                    reference={homeReference}
                    safe={safe}
                    canWrite={canWrite}
                    renderLocalWork={renderLocalWork}
                    onBack={() => {
                      setHomeReference(null);
                      requestAnimationFrame(() => window.scrollTo(0, homeY.current));
                    }}
                  />
                )}
                {view === 'home' &&
                  detail &&
                  renderLocalWork(detail, backCollection, selectWork, initialSearch, 'home')}
                {view === 'lists' && (
                  <ListsWorkspace renderLocalWork={renderLocalWork} safe={safe} canWrite={canWrite} />
                )}
                {(view === 'library' || libraryKept) && (
                  <div hidden={view !== 'library' || !!detail}>
                    <LibraryBrowser
                      generation={collectionGeneration}
                      seed={collectionSeed}
                      query={view === 'library' ? query : libraryKept?.query || ''}
                      setQuery={setQuery}
                      status={view === 'library' ? filter : libraryKept?.status || 'all'}
                      setStatus={setFilter}
                      safe={safe}
                      canWrite={canWrite}
                      onAdd={() => {
                        matchEpoch.current++;
                        setCandidates([]);
                        setMatchInfo(null);
                        setManual(true);
                        setMatchQuery('');
                        setMatcher(null);
                      }}
                      onSource={() => navigate('sources')}
                      onSelect={selectWork}
                      onStudio={(work, studio) => {
                        collectionY.current = window.scrollY;
                        setInitialSearch({ kind: 'studio', value: studio, label: studio });
                        setDetail(work);
                        requestAnimationFrame(() => window.scrollTo(0, 0));
                      }}
                      titleMode={titleMode}
                      setTitleMode={setTitleMode}
                    />
                  </div>
                )}
                {view === 'library' &&
                  detail &&
                  renderLocalWork(detail, backCollection, selectWork, initialSearch, 'myCollection')}
                {view === 'sources' && (
                  <>
                    <Heading
                      title={t('sourceTitle')}
                      subtitle={t('sourceSubtitle')}
                      action={
                        canWrite && (
                          <button className="primary" onClick={() => setNewSource(true)}>
                            <Plus size={17} />
                            {t('addSource')}
                          </button>
                        )
                      }
                    />
                    {roots.length === 0 && (
                      <div className="empty">
                        <HardDrive size={38} />
                        <p>{t('emptyBody')}</p>
                      </div>
                    )}
                    {roots.map(r => (
                      <div className="source-card" key={r.id}>
                        <div className="source-row">
                          <div className="source-icon">
                            <HardDrive size={24} />
                          </div>
                          <div>
                            <h2>{r.label}</h2>
                            <SourcePath path={r.path} />
                            <span className="pill">{t('rootRole_' + r.role, { defaultValue: r.role })}</span>{' '}
                            <span className={`pill ${r.online ? '' : 'failed'}`}>
                              {t(r.online ? 'sourceOnline' : 'sourceOffline')}
                            </span>
                            {(r.missing > 0 || r.unverified > 0) && (
                              <p>
                                {t('sourceAvailability', { missing: r.missing, unverified: r.unverified })}
                              </p>
                            )}
                          </div>
                          {canWrite && (
                            <>
                              <button onClick={() => setRemapping(r)}>{t('remapSource')}</button>
                              <button
                                className="primary"
                                onClick={() => {
                                  setScanRoot(r);
                                  setScope('');
                                  setExcludes('');
                                }}
                              >
                                {t('scan')}
                                <ArrowUpRight size={16} />
                              </button>
                            </>
                          )}
                        </div>
                        <SourceWatch
                          rootId={r.id}
                          readOnly={!canWrite}
                          onScan={exclude => {
                            setScanRoot(r);
                            setScope('');
                            setExcludes(exclude.join('\n'));
                          }}
                        />
                      </div>
                    ))}
                  </>
                )}
                {view === 'tasks' && (
                  <>
                    <Heading title={t('activityTitle')} subtitle={t('activitySubtitle')} />
                    {canWrite && (
                      <IssuesPanel
                        canWrite={canWrite}
                        onChanged={refresh}
                        onReview={setHistoryResource}
                        onSource={() => navigate('sources')}
                      />
                    )}
                    {context && (
                      <AutoMatchPanel
                        key={context.library.id}
                        jobs={jobs}
                        libraryId={context.library.id}
                        workCount={collectionSummary.works}
                        canWrite={canWrite}
                        onCollection={() => navigate('library')}
                        onReview={() => {
                          navigate('organize');
                          setFilter('unmatched');
                        }}
                        onSources={() => navigate('sources')}
                      />
                    )}
                    <JobHistory
                      key={'jobs:' + context?.library.id}
                      latest={jobPage}
                      render={(j, changed) => (
                        <article className={`job job-${j.state}`} key={j.id}>
                          <div className="job-head">
                            <div className="job-title">
                              <span className={`pill ${j.state}`}>{t(j.state)}</span>
                              <h2>
                                {t(
                                  j.kind === 'match'
                                    ? 'job_match'
                                    : j.reuse_existing
                                      ? 'job_reuse'
                                      : j.automatic
                                        ? 'automaticScan'
                                        : 'job_' + j.kind,
                                )}
                              </h2>
                              <time
                                dateTime={new Date(j.created * 1000).toISOString()}
                                title={new Date(j.created * 1000).toLocaleString(i18n.language)}
                              >
                                {relativeTime(j.created, i18n.language)}
                              </time>
                            </div>
                            <div className="inline">
                              {canWrite && j.state === 'running' && (
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    void act(async () => {
                                      await api(`/jobs/${encodeURIComponent(j.id)}/pause`, {});
                                      await changed();
                                    })
                                  }
                                >
                                  <Pause size={15} />
                                  {t('pause')}
                                </button>
                              )}
                              {canWrite &&
                                ['paused', 'interrupted', 'failed', 'cancelled'].includes(j.state) && (
                                  <button
                                    disabled={busy}
                                    onClick={() => {
                                      if (j.kind === 'acquire') {
                                        resumeChanged.current = changed;
                                        setResuming(j);
                                        setPassword('');
                                      } else {
                                        void act(async () => {
                                          await api(`/jobs/${encodeURIComponent(j.id)}/resume`, {});
                                          await changed();
                                        });
                                      }
                                    }}
                                  >
                                    <Play size={15} />
                                    {t('resume')}
                                  </button>
                                )}
                              {canWrite && ['running', 'queued', 'paused'].includes(j.state) && (
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    void act(async () => {
                                      await api(`/jobs/${encodeURIComponent(j.id)}/cancel`, {});
                                      await changed();
                                    })
                                  }
                                >
                                  <Square size={14} />
                                  {t('stop')}
                                </button>
                              )}
                            </div>
                          </div>
                          {['running', 'queued', 'pausing', 'paused'].includes(j.state) && (
                            <div
                              className={`progress ${j.state === 'running' ? 'indeterminate' : ''}`}
                              role="progressbar"
                              aria-label={t('taskProgress')}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuetext={t('progressUnknown', { processed: j.processed })}
                            >
                              {j.state === 'running' && <span />}
                            </div>
                          )}
                          <div className="job-stats">
                            <span>
                              <strong>{j.processed.toLocaleString()}</strong>
                              {t('processed')}
                            </span>
                            {j.kind !== 'match' && (
                              <span>
                                <strong>{bytes(j.bytes)}</strong>
                                {t(
                                  j.kind === 'scan'
                                    ? 'bytes'
                                    : j.kind === 'hash'
                                      ? 'hashedSize'
                                      : j.kind === 'artwork'
                                        ? 'downloadedSize'
                                        : 'copiedSize',
                                )}
                              </span>
                            )}
                            <span>
                              <strong>{j.discovered.toLocaleString()}</strong>
                              {t('discovered')}
                            </span>
                            <span className={j.errors > 0 ? 'has-errors' : undefined}>
                              <strong>{j.errors.toLocaleString()}</strong>
                              {t('errors')}
                            </span>
                          </div>
                          {j.summary && <JobSummary job={j} />}
                          {['failed', 'interrupted', 'paused'].includes(j.state) && (
                            <TaskMessages activity={j.current_path} message={j.message} state={j.state} />
                          )}
                          <details className="job-details">
                            <summary>{t('taskDetails')}</summary>
                            {!j.summary && <JobSummary job={j} />}
                            {!['failed', 'interrupted', 'paused'].includes(j.state) && (
                              <TaskMessages activity={j.current_path} message={j.message} state={j.state} />
                            )}
                            <p className="path">
                              {t('timelineJob')}: {j.id}
                            </p>
                          </details>
                        </article>
                      )}
                    />
                    {canWrite && <Timeline onPlan={setPlan} />}
                    {canWrite && <PlanHistory plans={plans} updatedPlan={plan} onOpen={setPlan} />}
                  </>
                )}
                {view === 'organize' && (
                  <>
                    <Heading title={t('organizeTitle')} subtitle={t('organizeSubtitle')} />
                    {canWrite && <BatchOrganizePanel generation={collectionGeneration} onChanged={refresh} />}
                    <OrganizePanel
                      canWrite={canWrite}
                      onChanged={refresh}
                      status={filter}
                      onStatus={setFilter}
                      generation={collectionGeneration}
                      busy={busy}
                      onHistory={setHistoryResource}
                      onMatch={startMatch}
                      onReferences={setReferenceResource}
                      onGroup={setRegroupResource}
                      onPreview={r => void act(() => pickPlan(r))}
                    />
                    {canWrite && <ResourceKindsPanel onChanged={refresh} />}
                  </>
                )}
                {view === 'quarantine' && (
                  <>
                    <Heading title={t('quarantineTitle')} subtitle={t('quarantineSubtitle')} />
                    <DuplicatePanel
                      roots={roots}
                      jobs={jobs}
                      onStarted={refresh}
                      onPlan={setPlan}
                      onActivity={() => navigate('tasks')}
                    />
                    <h2>{t('quarantine')}</h2>
                    {isolated.length === 0 ? (
                      <p className="muted">{t('noQuarantine')}</p>
                    ) : (
                      isolated.map(q => (
                        <div className="resource-row" key={q.id}>
                          <Archive size={20} />
                          <div>
                            <strong>{q.original.split(/[\\/]/).pop()}</strong>
                            <p className="path">{q.original}</p>
                          </div>
                          <span className="pill">{q.state}</span>
                          {q.state === 'isolated' && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                void act(async () =>
                                  setPlan(await api(`/quarantine/${encodeURIComponent(q.id)}/restore`, {})),
                                )
                              }
                            >
                              {t('restore')}
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </>
                )}
                {view === 'settings' && (
                  <>
                    <Heading title={t('settings')} subtitle={`Galroon · ${APP_VERSION}`} />
                    <SettingsLayout
                      appearance={
                        <>
                          <section className="settings-row">
                            <Globe size={22} />
                            <div>
                              <h2>{t('language')}</h2>
                              <p>{t('languageHint')}</p>
                            </div>
                            <select
                              aria-label={t('language')}
                              value={localStorage.getItem('galroon.language') || 'system'}
                              onChange={e => {
                                if (e.target.value === 'system') localStorage.removeItem('galroon.language');
                                else localStorage.setItem('galroon.language', e.target.value);
                                void i18n.changeLanguage(
                                  resolveLanguage(
                                    e.target.value === 'system' ? navigator.language : e.target.value,
                                  ),
                                );
                              }}
                            >
                              <option value="system">{t('system')}</option>
                              <option value="en">English</option>
                              <option value="zh-TW">繁體中文</option>
                            </select>
                          </section>
                          <section className="settings-row">
                            <SunMoon size={22} />
                            <div>
                              <h2>{t('themeSetting')}</h2>
                              <p>{t('themeHint')}</p>
                            </div>
                            <select
                              aria-label={t('themeSetting')}
                              value={theme}
                              onChange={e => setTheme(e.target.value as ThemeChoice)}
                            >
                              <option value="system">{t('system')}</option>
                              <option value="dark">{t('themeDark')}</option>
                              <option value="light">{t('themeLight')}</option>
                            </select>
                          </section>
                          <section className="settings-row">
                            <Languages size={22} />
                            <div>
                              <h2>{t('nameDisplay')}</h2>
                              <p>{t('nameDisplayHint')}</p>
                            </div>
                            <select
                              aria-label={t('nameDisplay')}
                              value={nameMode}
                              onChange={e => setNameMode(e.target.value as NameMode)}
                            >
                              <option value="romanized">{t('nameRomanized')}</option>
                              <option value="original">{t('nameOriginal')}</option>
                            </select>
                          </section>
                          <section className="settings-row">
                            <BookOpen size={22} />
                            <div>
                              <h2>{t('titleDisplay')}</h2>
                              <p>{t('titleDisplayHint')}</p>
                            </div>
                            <select
                              aria-label={t('titleDisplay')}
                              value={titleMode}
                              onChange={e => setTitleMode(e.target.value as 'display' | 'original')}
                            >
                              <option value="display">{t('displayTitle')}</option>
                              <option value="original">{t('originalTitleChoice')}</option>
                            </select>
                          </section>
                          <section className="settings-row">
                            <EyeOff size={22} />
                            <div>
                              <h2>{t('safeMode')}</h2>
                              <p>{t('safeHint')}</p>
                            </div>
                            <input
                              type="checkbox"
                              role="switch"
                              checked={safe}
                              aria-label={t('safeMode')}
                              onChange={e => {
                                setSafe(e.target.checked);
                                localStorage.setItem('galroon.safe', String(e.target.checked));
                              }}
                            />
                          </section>
                        </>
                      }
                      collection={
                        <>
                          <ClientCachePanel />
                          {canWrite && <OfflineArtworkPanel />}
                          {identity?.can_manage_access && <ArtworkCachePanel />}
                          {isDesktop && <ConnectionsPanel />}
                          {context && (
                            <CollectionContextPanel
                              key={context.library.id + ':' + context.library.revision}
                              context={context}
                              onChanged={refresh}
                            />
                          )}
                          {isDesktop && identity?.can_manage_access && (
                            <section className="settings-row">
                              <HardDrive size={22} />
                              <div>
                                <h2>{t('backgroundCore')}</h2>
                                <p>{t('backgroundCoreHint')}</p>
                              </div>
                              {confirmStop ? (
                                <div className="inline" role="group" aria-label={t('stopCoreConfirm')}>
                                  <span>{t('stopCoreConfirm')}</span>
                                  <button
                                    className="plan-execute"
                                    disabled={busy}
                                    onClick={() => {
                                      setConfirmStop(false);
                                      void act(stopCore);
                                    }}
                                  >
                                    {t('stopCoreYes')}
                                  </button>
                                  <button disabled={busy} onClick={() => setConfirmStop(false)}>
                                    {t('cancel')}
                                  </button>
                                </div>
                              ) : (
                                <button disabled={busy} onClick={() => setConfirmStop(true)}>
                                  {t('stopCore')}
                                </button>
                              )}
                            </section>
                          )}
                        </>
                      }
                      account={
                        <>
                          {canWrite && (
                            <>
                              <TranslationPanel onChanged={refresh} />
                              <BangumiPanel onChanged={refresh} />
                              <VndbPanel onChanged={refresh} />
                            </>
                          )}
                          {identity?.can_manage_access ? (
                            <AccessPanel />
                          ) : (
                            <p>{t('settingsAccessManaged')}</p>
                          )}
                          {!isDesktop && <DiagnosticsPanel core={false} />}{' '}
                          {!isDesktop && (
                            <button
                              disabled={busy}
                              onClick={() => {
                                setError('');
                                void signOut().then(() => {
                                  setReady(false);
                                  setIdentity(null);
                                  setDetail(null);
                                }, reportError);
                              }}
                            >
                              {t('signOut')}
                            </button>
                          )}
                        </>
                      }
                      about={
                        <AboutPanel
                          updates={updates}
                          coreVersion={context?.core.version}
                          canWrite={canWrite}
                        />
                      }
                      backup={
                        canWrite ? (
                          <>
                            <BackupPanel
                              allowRestore={identity?.can_manage_access === true}
                              onRestored={async () => {
                                window.location.reload();
                              }}
                            />
                            {isDesktop && identity?.can_manage_access && <DiagnosticsPanel />}
                          </>
                        ) : null
                      }
                    />
                  </>
                )}
              </div>
            </main>
            {(newSource ||
              scanRoot ||
              matcher ||
              manual ||
              plan ||
              acquiring ||
              resuming ||
              organizeTarget) && (
              <div className="scrim">
                <aside className="drawer">
                  <button
                    className="drawer-close icon-button"
                    aria-label={t('close')}
                    onClick={() => {
                      matchEpoch.current++;
                      setNewSource(false);
                      setScanRoot(null);
                      setMatcher(null);
                      setManual(false);
                      setPlan(null);
                      setAcquiring(null);
                      setResuming(null);
                      setOrganizeTarget(null);
                      setOrganizeDest('');
                      setPassword('');
                    }}
                  >
                    <X />
                  </button>
                  {resuming && (
                    <>
                      <h2>{t('resume')}</h2>
                      <p>{t('passwordHint')}</p>
                      <label>
                        {t('password')}
                        <input
                          type="password"
                          value={password}
                          onChange={e => setPassword(e.target.value)}
                          autoComplete="off"
                        />
                      </label>
                      <footer>
                        <button
                          className="primary"
                          disabled={busy}
                          onClick={() =>
                            void act(async () => {
                              await api(`/jobs/${encodeURIComponent(resuming.id)}/resume`, {
                                password: password || undefined,
                              });
                              await resumeChanged.current();
                              setPassword('');
                              setResuming(null);
                            })
                          }
                        >
                          {t('resume')}
                        </button>
                      </footer>
                    </>
                  )}
                  {acquiring && (
                    <AcquirePanel
                      deviceName={context?.core.device.name}
                      key={acquiring.id}
                      resource={acquiring}
                      onStarted={() => {
                        setAcquiring(null);
                        navigate('tasks');
                        void refresh().catch(reportError);
                      }}
                    />
                  )}
                  {newSource && (
                    <>
                      <div className="eyebrow">{t('eyebrowSource')}</div>
                      <h2>{t('addSource')}</h2>
                      <p>{t('sourceSubtitle')}</p>
                      <label>
                        {t('sourceLabel')}
                        <input value={label} onChange={e => setLabel(e.target.value)} />
                      </label>
                      <label>
                        {t('sourcePath')}
                        <textarea
                          value={path}
                          placeholder={isLocalDesktop() ? undefined : t('corePathPlaceholder')}
                          onChange={e => setPath(e.target.value)}
                        />
                      </label>
                      {isLocalDesktop() ? (
                        <button
                          onClick={() =>
                            void act(async () => {
                              const p = await folder();
                              if (p) setPath(p);
                            })
                          }
                        >
                          <FolderOpen size={16} />
                          {t('browse')}
                        </button>
                      ) : (
                        <p className="muted">{t('corePathHint')}</p>
                      )}
                      <footer>
                        <button
                          className="primary"
                          disabled={busy || !path}
                          onClick={() =>
                            void act(async () => {
                              await api('/roots', { path, label });
                              setNewSource(false);
                              setPath('');
                              setLabel('');
                            })
                          }
                        >
                          {t('save')}
                        </button>
                      </footer>
                    </>
                  )}
                  {organizeTarget && (
                    <>
                      <div className="eyebrow">{t('organizeTitle')}</div>
                      <h2>{t('preview')}</h2>
                      <p className="path">{organizeTarget.path}</p>
                      <label>
                        {t('organizeDestination')}
                        <input
                          value={organizeDest}
                          disabled={busy}
                          placeholder={t('corePathPlaceholder')}
                          onChange={e => setOrganizeDest(e.target.value)}
                        />
                      </label>
                      <p className="muted">{t('corePathHint')}</p>
                      <footer>
                        <button
                          className="primary"
                          disabled={busy || !organizeDest.trim()}
                          onClick={() =>
                            void act(async () => {
                              const p = await api<Plan>('/plans/organize', {
                                resource_id: organizeTarget.id,
                                destination: organizeDest.trim(),
                              });
                              setOrganizeTarget(null);
                              setOrganizeDest('');
                              setPlan(p);
                            })
                          }
                        >
                          {t('preview')}
                        </button>
                      </footer>
                    </>
                  )}
                  {scanRoot && (
                    <>
                      <div className="eyebrow">{t('eyebrowScan')}</div>
                      <h2>{t('scan')}</h2>
                      <p className="path">{scanRoot.path}</p>
                      <label>
                        {t('scope')}
                        <input
                          placeholder={t('scopeHint')}
                          value={scope}
                          onChange={e => setScope(e.target.value)}
                        />
                      </label>
                      <label>
                        {t('exclude')}
                        <textarea
                          placeholder={t('excludeHint')}
                          value={excludes}
                          onChange={e => setExcludes(e.target.value)}
                        />
                      </label>
                      <footer>
                        <button
                          className="primary"
                          disabled={busy}
                          onClick={() =>
                            void act(async () => {
                              await api('/scans', {
                                root_id: scanRoot.id,
                                scope,
                                exclude: excludes
                                  .split('\n')
                                  .map(x => x.trim())
                                  .filter(Boolean),
                              });
                              setScanRoot(null);
                              navigate('tasks');
                            })
                          }
                        >
                          <Play size={16} />
                          {t('scan')}
                        </button>
                      </footer>
                    </>
                  )}
                  {(matcher || manual) && (
                    <>
                      <div className="eyebrow">{t('eyebrowMatch')}</div>
                      <h2>{t('matchTitle')}</h2>
                      {matcher && <p className="path">{matcher.path}</p>}
                      <label>
                        {t('query')}
                        <input
                          value={matchQuery}
                          onChange={e => {
                            matchEpoch.current++;
                            setMatchQuery(e.target.value);
                            setCandidates([]);
                            setMatchInfo(null);
                          }}
                        />
                      </label>
                      {matcher && (
                        <label>
                          {t('edition')}
                          <input value={edition} onChange={e => setEdition(e.target.value)} />
                        </label>
                      )}
                      <div className="inline">
                        <button
                          disabled={busy || !matchQuery}
                          className="primary"
                          onClick={() =>
                            void act(async () => {
                              const epoch = ++matchEpoch.current;
                              setCandidates([]);
                              setMatchInfo(null);
                              const data = await api<{
                                results: Candidate[];
                                searched: string[];
                                incomplete: boolean;
                                warning?: string;
                                needs_title?: boolean;
                              }>('/vndb/search', {
                                query: matchQuery,
                                ...(matcher && matchQuery === matcher.title
                                  ? { resource_id: matcher.id }
                                  : {}),
                              });
                              if (epoch === matchEpoch.current) {
                                setCandidates(data.results);
                                setMatchInfo(data);
                              }
                            })
                          }
                        >
                          <Search size={15} />
                          {t('searchVndb')}
                        </button>
                        <button
                          disabled={busy || !matchQuery}
                          onClick={() => void act(() => createCandidate())}
                        >
                          {t('manual')}
                        </button>
                      </div>
                      {matchInfo && (
                        <div className="match-evidence" role="status">
                          <p>{t('matchReviewHint')}</p>
                          {matchInfo.searched.length > 0 && (
                            <p>
                              {t('matchSearched')}: {matchInfo.searched.join(' · ')}
                            </p>
                          )}
                          {matchInfo.needs_title && <p>{t('matchNeedsTitle')}</p>}
                          {!matchInfo.needs_title && candidates.length === 0 && <p>{t('matchNoResults')}</p>}
                          {matchInfo.incomplete && <p>{t('matchIncomplete')}</p>}
                          {matchInfo.warning && <p className="error-text">{matchInfo.warning}</p>}
                        </div>
                      )}
                      {candidates.map(c => (
                        <button
                          className="candidate"
                          disabled={busy}
                          key={c.id}
                          onClick={() => void act(() => createCandidate(c))}
                        >
                          {c.image?.url && !safe && <CachedImage source={c.image.url} />}
                          <span>
                            <strong>{c.title}</strong>
                            <small>{c.alttitle}</small>
                            <small>
                              {c.id} · {c.released}
                            </small>
                            {c.match && (
                              <>
                                <small className="match-reason">
                                  {t(`matchReason_${c.match.reason}`)}
                                  {c.match.matched_title ? `: ${c.match.matched_title}` : ''}
                                </small>
                                <small>
                                  {t(
                                    c.match.ambiguous
                                      ? 'matchAmbiguous'
                                      : c.match.strength === 'strong'
                                        ? 'matchStrong'
                                        : 'matchReview',
                                  )}
                                </small>
                              </>
                            )}
                          </span>
                          <ChevronRight size={18} />
                        </button>
                      ))}
                      {matcher && (
                        <MatchWorkChoices
                          query={matchQuery}
                          generation={collectionGeneration}
                          busy={busy}
                          onChoose={id => void act(() => chooseWork(id))}
                        />
                      )}
                    </>
                  )}
                  {plan && (
                    <PlanReview
                      key={plan.id}
                      plan={plan}
                      canWrite={canWrite}
                      onChanged={p => {
                        setPlan(p);
                        void refresh().catch(reportError);
                      }}
                    />
                  )}
                  {busy && (
                    <p className="busy-note" role="status">
                      <RefreshCw size={14} className="spin" />
                      {t('loading')}
                    </p>
                  )}
                  {error && (
                    <p className="error-text" role="alert">
                      {error}
                    </p>
                  )}
                </aside>
              </div>
            )}
            {historyResource && (
              <MatchHistory resource={historyResource} onClose={() => setHistoryResource(null)} />
            )}
            {regroupResource && (
              <ResourceGrouping
                resource={regroupResource}
                onClose={() => setRegroupResource(null)}
                onSaved={refresh}
              />
            )}
            {referenceResource && (
              <ResourceReferences
                resource={referenceResource}
                onClose={() => setReferenceResource(null)}
                onSaved={refresh}
              />
            )}
            {remapping && (
              <SourceRemap root={remapping} onClose={() => setRemapping(null)} onSaved={refresh} />
            )}
            {groupingWork && (
              <GroupingEditor work={groupingWork} onClose={() => setGroupingWork(null)} onSaved={refresh} />
            )}
            {editingMetadata && (
              <MetadataEditor
                work={editingMetadata}
                onClose={() => setEditingMetadata(null)}
                onSaved={() => reloadWork(editingMetadata.id)}
              />
            )}
          </div>
        </>
      </CatalogGenerationContext.Provider>
    </DisplayContext.Provider>
  );
}
/** Short, human timestamps for activity; the exact time stays in the tooltip. */
function relativeTime(seconds: number, locale: string) {
  const diff = seconds - Date.now() / 1000,
    abs = Math.abs(diff);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (abs < 60) return format.format(0, 'second');
  if (abs < 3600) return format.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return format.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return format.format(Math.round(diff / 86400), 'day');
  return new Date(seconds * 1000).toLocaleDateString(locale);
}
function Heading({ title, subtitle, action }: { title: string; subtitle: string; action?: React.ReactNode }) {
  return (
    <section className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {action}
    </section>
  );
}
const container = document.getElementById('root')! as HTMLElement & {
  __galroonRoot?: ReturnType<typeof createRoot>;
  __galroonDrawerKeys?: () => void;
};
container.__galroonDrawerKeys ??= installDrawerKeys();
const appRoot = (container.__galroonRoot ??= createRoot(container));
appRoot.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
