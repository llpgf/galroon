import { useState, type ReactNode } from 'react';
import {
  Activity,
  Archive,
  ChartColumn,
  Folder,
  HardDrive,
  Heart,
  House,
  Inbox,
  Layers,
  LibraryBig,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sun,
  Tag,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isDesktop } from '../core/api';
import { APP_VERSION } from '../core/version';
import { useLists } from '../features/lists/ListsProvider';
import { SideLists } from '../features/lists/SideLists';
import { IconButton } from '../ui/Button';
import { useGlide } from '../ui/motion';
import { Segmented } from '../ui/Segmented';
import { useMedia } from '../ui/useMedia';
import { BrandMark } from './BrandMark';
import { useCatalog } from './catalog';
import { ConnectionBanner } from './ConnectionBanner';
import { MoreButton, MoreSheet } from './MoreNav';
import { useNavigation } from './navigation';
import { usePreferences } from './preferences';
import type { View } from './route';
import { TrialMark } from './TrialMark';
import { UpdateBanner } from './UpdateBanner';

const GROUPS = [
  [
    ['home', House],
    ['library', LibraryBig],
    ['lists', Layers],
    ['tags', Tag],
    ['favourites', Heart],
    ['stats', ChartColumn],
  ],
  [
    ['organize', Inbox],
    ['tasks', Activity],
  ],
  [
    ['sources', Folder],
    ['copies', HardDrive],
    ['quarantine', Archive],
  ],
] as const;
/** What a phone has room for along its lower edge: the first four of these the session may see. */
const PHONE: View[] = ['home', 'library', 'lists', 'organize', 'favourites'];

/** Sidebar, banners and the page area. Everything inside goes quiet while the collection can't be reached. */
export function Shell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { canFile, canWrite, connection, context, error, identity, jobPage, setError, summary, updates } =
    useCatalog();
  const { route, go } = useNavigation(),
    { sidebarOpen, setSidebarOpen, theme, setTheme } = usePreferences(),
    { beside } = useLists();
  const running = jobPage.items.filter(j => ['running', 'queued', 'pausing'].includes(j.state)).length;
  const phone = useMedia('(max-width: 760px)'),
    // The page the sheet was opened on: it goes away together with that page.
    [moreOn, setMoreOn] = useState<View | null>(null),
    more = moreOn === route.view;
  const nav = useGlide<HTMLElement>('.nav-item[aria-current]', route.view + phone);
  const online = !isDesktop || connection.phase === 'connected';
  const item = (view: View, Icon: typeof House, badge?: { count: number; live?: boolean }) => (
    <button
      key={view}
      type="button"
      className="nav-item"
      data-view={view}
      aria-current={route.view === view ? 'page' : undefined}
      title={sidebarOpen ? undefined : t(view)}
      onClick={() => {
        if (view === route.view) setMoreOn(null);
        go(view);
      }}
    >
      <Icon size={18} aria-hidden="true" />
      <span>{t(view)}</span>
      {!!badge?.count && <small className={badge.live ? 'live' : undefined}>{badge.count}</small>}
    </button>
  );
  const groups = GROUPS.map(group =>
    group
      .filter(([view]) => (view === 'quarantine' ? canFile : canWrite || view !== 'organize'))
      .filter(([view]) => isDesktop || view !== 'copies')
      // With room for the lists themselves, their own heading takes the place of this entry.
      .filter(([view]) => view !== 'lists' || !beside)
      .map(([view, Icon]) => ({
        view,
        node: item(
          view,
          Icon,
          view === 'organize'
            ? { count: summary.unassigned }
            : view === 'tasks'
              ? { count: running, live: true }
              : undefined,
        ),
      })),
  );
  const themes = (
    <Segmented
      className="theme-switch"
      label={t('themeSetting')}
      value={theme}
      onChange={setTheme}
      options={[
        { value: 'light', label: <Sun size={15} />, title: t('themeLight') },
        { value: 'dark', label: <Moon size={15} />, title: t('themeDark') },
        { value: 'system', label: <Monitor size={15} />, title: t('system') },
      ]}
    />
  );
  const status = (
    <div className="side-status" title={`${context?.library.name || ''} · v${APP_VERSION}`}>
      <i data-online={online} aria-hidden="true" />
      <span>
        {context?.library.name || t('localCore')}
        <small>
          {t(online ? 'connected' : 'connection_' + connection.phase)} · v{APP_VERSION}
        </small>
      </span>
    </div>
  );
  const all = groups.flat(),
    near = PHONE.flatMap(view => all.find(entry => entry.view === view) || []).slice(0, 4),
    isNear = (view: View) => near.some(entry => entry.view === view);
  return (
    <>
      <a className="skip-link" href="#main-content" onClick={skipToContent}>
        {t('skipToContent')}
      </a>
      <ConnectionBanner state={connection} />
      <div
        className="app"
        data-sidebar={sidebarOpen ? 'open' : 'rail'}
        inert={connection.phase === 'collection_changed' || !online}
      >
        <aside className="side">
          <div className="side-head">
            <BrandMark />
            <span className="side-name">galroon</span>
            <TrialMark />
            <IconButton
              size="s"
              className="side-toggle"
              label={t(sidebarOpen ? 'sidebarCollapse' : 'sidebarExpand')}
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen(!sidebarOpen)}
            >
              {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
            </IconButton>
          </div>
          <nav ref={nav} aria-label={t('primaryNavigation')}>
            {phone ? (
              <>
                {near.map(entry => entry.node)}
                <MoreButton
                  current={!isNear(route.view)}
                  waiting={running > 0 || (!isNear('organize') && canWrite && summary.unassigned > 0)}
                  open={more}
                  onOpen={() => setMoreOn(route.view)}
                />
              </>
            ) : (
              groups.map((group, index) => (
                <div className="nav-section" key={index}>
                  {group.map(entry => entry.node)}
                </div>
              ))
            )}
            {beside && <SideLists />}
            {!phone && <div className="nav-section nav-foot">{item('settings', Settings)}</div>}
          </nav>
          {!phone && themes}
          {!phone && status}
        </aside>
        <main id="main-content" tabIndex={-1}>
          {error && (
            <div className="error-bar" role="alert">
              <span>{error}</span>
              <IconButton size="s" label={t('close')} onClick={() => setError('')}>
                <X size={16} />
              </IconButton>
            </div>
          )}
          {identity?.role === 'web' && <p className="read-only-note">{t('readOnlySession')}</p>}
          {children}
        </main>
      </div>
      {phone && more && (
        <MoreSheet onClose={() => setMoreOn(null)}>
          <nav aria-label={t('navMore')}>
            {all.filter(entry => !isNear(entry.view)).map(entry => entry.node)}
            {item('settings', Settings)}
          </nav>
          <footer>
            {status}
            {themes}
          </footer>
        </MoreSheet>
      )}
      {/* The About section shows the same update with its progress. */}
      {route.section !== 'about' && (
        <UpdateBanner updates={updates} coreVersion={context?.core.version} canWrite={canFile} />
      )}
    </>
  );
}
/** The address is the route here, so the skip link moves focus itself instead of changing it. */
function skipToContent(event: React.MouseEvent) {
  event.preventDefault();
  document.getElementById('main-content')?.focus();
}
