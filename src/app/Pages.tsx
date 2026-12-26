import { useEffect, useState } from 'react';
import { ActivityPage } from '../features/activity/ActivityPage';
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
  const covered = !!route.work || !!reference || !!profile;
  const at = (view: string) => route.view === view && !covered;
  return (
    <>
      {(seen.home || route.view === 'home') && (
        <div hidden={!at('home')}>
          <HomePage />
        </div>
      )}
      {(seen.library || route.view === 'library') && (
        <div hidden={!at('library')}>
          <LibraryPage active={at('library')} />
        </div>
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
        <div hidden={covered}>
          <ListsPage active={!covered} />
        </div>
      )}
      {route.view === 'tags' && (
        <div hidden={covered}>
          <TagsPage active={!covered} />
        </div>
      )}
      {route.view === 'favourites' && (
        <div hidden={covered}>
          <FavouritesPage active={!covered} />
        </div>
      )}
      {at('stats') && <StatsPage />}
      {at('organize') && <OrganizePage />}
      {at('tasks') && <ActivityPage />}
      {at('sources') && <SourcesPage />}
      {at('quarantine') && <QuarantinePage />}
      {at('settings') && <SettingsPage />}
    </>
  );
}
