import { isDesktop } from '../core/api';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityPage } from '../features/activity/ActivityPage';
import { CopiesPage } from '../features/copies/CopiesPage';
import { HomePage } from '../features/home/HomePage';
import { LibraryPage } from '../features/library/LibraryPage';
import { ListExplorer, ProfileExplorer } from '../features/lists/ListExplorer';
import { OrganizePage } from '../features/organize/OrganizePage';
import { QuarantinePage } from '../features/organize/QuarantinePage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { SourcesPage } from '../features/sources/SourcesPage';
import { StatsPage } from '../features/stats/StatsPage';
import { useLocalWork } from '../features/work/useLocalWork';
import { WorkRoute } from '../features/work/WorkRoute';
import { useCatalog } from './catalog';
import { lazyPanel } from './lazyPanel';
import { useNavigation } from './navigation';
import { usePreferences } from './preferences';

const FavouritesPage = lazyPanel(() =>
  import('../features/favourites/FavouritesPage').then(m => m.FavouritesPage),
);
const ListsPage = lazyPanel(() => import('../features/lists/ListsPage').then(m => m.ListsPage));
const TagsPage = lazyPanel(() => import('../features/tags/TagsPage').then(m => m.TagsPage));

/** A page that stays under what is opened from it. Whoever went in with the keyboard comes back to where they were. */
function Kept({ shown, children }: { shown: boolean; children: ReactNode }) {
  const last = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (shown && document.activeElement === document.body && last.current?.isConnected)
      last.current.focus({ preventScroll: true });
  }, [shown]);
  return (
    <div
      hidden={!shown}
      onPointerDown={() => (last.current = null)}
      onFocus={event => {
        // A press with the mouse focuses too, but a ring on the card would only surprise there.
        last.current = event.target.matches('button:focus-visible, a:focus-visible') ? event.target : null;
      }}
    >
      {children}
    </div>
  );
}

/**
 * The page for the current address. The collection and home stay mounted once seen, and lists, tags and
 * favourites stay under a work opened from them, so returning is instant.
 */
export function Pages() {
  const { route, reference, profile, back } = useNavigation(),
    { canWrite } = useCatalog(),
    { safe } = usePreferences();
  const renderLocalWork = useLocalWork();
  const [seen, setSeen] = useState({ home: route.view === 'home', library: route.view === 'library' });
  useEffect(() => {
    if (route.view === 'home' || route.view === 'library')
      setSeen(old => (old[route.view as 'home' | 'library'] ? old : { ...old, [route.view]: true }));
  }, [route.view]);
  // Nobody waits for them on the first visit, and by then it is quiet.
  useEffect(() => {
    const timer = setTimeout(
      () => [ListsPage, TagsPage, FavouritesPage].forEach(page => page.preload()),
      1500,
    );
    return () => clearTimeout(timer);
  }, []);
  const covered = !!route.work || !!reference || !!profile;
  const at = (view: string) => route.view === view && !covered;
  return (
    <>
      {(seen.home || route.view === 'home') && (
        <Kept shown={at('home')}>
          <HomePage />
        </Kept>
      )}
      {(seen.library || route.view === 'library') && (
        <Kept shown={at('library')}>
          <LibraryPage active={at('library')} />
        </Kept>
      )}
      {route.work && (
        <div hidden={!!profile}>
          <WorkRoute key={route.work} id={route.work} />
        </div>
      )}
      {profile && (
        <div className="page">
          <ProfileExplorer
            key={profile.entity.id}
            start={profile}
            safe={safe}
            canWrite={canWrite}
            renderLocalWork={renderLocalWork}
            onBack={back}
          />
        </div>
      )}
      {reference && (
        <div className="page" hidden={!!profile}>
          <ListExplorer
            key={reference.id}
            workKey={'vndb:' + reference.id}
            title={reference.title}
            reference={reference}
            safe={safe}
            canWrite={canWrite}
            renderLocalWork={renderLocalWork}
            onBack={back}
          />
        </div>
      )}
      {route.view === 'lists' && (
        <Kept shown={!covered}>
          <ListsPage active={!covered} />
        </Kept>
      )}
      {route.view === 'tags' && (
        <Kept shown={!covered}>
          <TagsPage active={!covered} />
        </Kept>
      )}
      {route.view === 'favourites' && (
        <Kept shown={!covered}>
          <FavouritesPage active={!covered} />
        </Kept>
      )}
      {at('stats') && <StatsPage />}
      {at('organize') && <OrganizePage />}
      {at('tasks') && <ActivityPage />}
      {at('sources') && <SourcesPage />}
      {isDesktop && route.view === 'copies' && (
        <Kept shown={!covered}>
          <CopiesPage active={!covered} />
        </Kept>
      )}
      {at('quarantine') && <QuarantinePage />}
      {at('settings') && <SettingsPage />}
    </>
  );
}
