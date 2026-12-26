import { useLayoutEffect, useRef } from 'react';
import { ChevronRight, Folder, MoreHorizontal, Pin, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { MenuItem, Popover } from '../../ui/Menu';
import { useSettle } from '../../ui/motion';
import { CoverMosaic } from './CoverMosaic';
import { useLists } from './ListsProvider';
import { byFolder, faceOf, sortLists, type ListSummary } from './lists';
import { NewListMenu } from './NewListMenu';
import { SortMenu } from './SortMenu';

/** Your lists in the sidebar, one press away from anywhere. The heading leads to the overview. */
export function SideLists() {
  const { t, i18n } = useTranslation();
  const { canWrite } = useCatalog(),
    { route, go, openList } = useNavigation(),
    { safe } = usePreferences(),
    { lists, folders, works, side } = useLists();
  const live = sortLists(lists?.filter(list => !list.deleted) || [], i18n.language, side.sort);
  const rows = useSettle<HTMLUListElement>(
    [...live, ...(folders || [])].map(({ id }) => id).join() + side.shut.join(),
  );
  const { loose, groups } = byFolder(live, folders || [], i18n.language);
  const here = route.view === 'lists' ? route.list?.id : undefined;
  // A list opened from somewhere else shows where it stands. Only the sidebar scrolls, never the page.
  const known = live.some(list => list.id === here && !side.shut.includes(list.folder || ''));
  useLayoutEffect(() => {
    const own = rows.current,
      row = own?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!own || !row) return;
    // In a low window the whole navigation scrolls, and Settings stands over the end of it.
    const whole = getComputedStyle(own).overflowY === 'visible' ? own.closest('nav') : null,
      box = whole || own,
      room = box.clientHeight - (whole?.querySelector<HTMLElement>('.nav-foot')?.offsetHeight || 0);
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (top < 0) box.scrollTop += top;
    else if (top + row.offsetHeight > room) box.scrollTop += top + row.offsetHeight - room;
  }, [here, known, rows]);
  const entry = (list: ListSummary) => (
    <li key={list.id}>
      <button
        type="button"
        className="side-list"
        data-view={side.view}
        title={list.name}
        aria-current={list.id === here ? 'page' : undefined}
        onClick={() => openList({ id: list.id, smart: list.smart })}
      >
        {side.view === 'thumbs' && <CoverMosaic {...faceOf(list, works)} safe={safe} />}
        <span>
          {list.name}
          {side.view === 'thumbs' && list.count !== null && (
            <small>{t('listCount', { count: list.count })}</small>
          )}
        </span>
        {list.smart && <Sparkles size={13} aria-label={t('smartLabel')} />}
        {list.pinned && <Pin size={13} aria-label={t('listPinned')} />}
      </button>
    </li>
  );
  return (
    <section className="side-lists" aria-label={t('lists')}>
      <header>
        <button
          type="button"
          className="side-lists-title"
          aria-current={route.view === 'lists' && !route.list ? 'page' : undefined}
          onClick={() => go('lists')}
        >
          {t('lists')}
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        {canWrite && <NewListMenu small />}
        <Popover label={t('sideListsOptions')} icon={<MoreHorizontal size={16} />} floating>
          <SortMenu
            options={[
              { key: 'name', label: t('listSort_name') },
              { key: 'count', label: t('listSort_count') },
              ...(folders ? [{ key: 'modified' as const, label: t('listSort_modified') }] : []),
            ]}
            down={['count', 'modified']}
            sort={side.sort}
            onSort={side.setSort}
          />
          <hr />
          <div role="group" aria-label={t('viewAs')}>
            <p className="menu-heading">{t('viewAs')}</p>
            {(['compact', 'thumbs'] as const).map(view => (
              <MenuItem key={view} checked={side.view === view} onSelect={() => side.setView(view)}>
                {t('sideView_' + view)}
              </MenuItem>
            ))}
          </div>
        </Popover>
      </header>
      {lists && !live.length && <p className="side-lists-none">{t('listEmptyTitle')}</p>}
      <ul ref={rows}>
        {loose.map(entry)}
        {groups.map(({ folder, lists: own }) => {
          const shut = side.shut.includes(folder.id);
          return (
            <li key={folder.id}>
              <button
                type="button"
                className="side-list side-folder"
                aria-expanded={!shut}
                title={folder.name}
                data-here={(shut && own.some(list => list.id === here)) || undefined}
                onClick={() => side.toggle(folder.id)}
              >
                <ChevronRight size={14} aria-hidden="true" />
                <Folder size={14} aria-hidden="true" />
                <span>{folder.name}</span>
              </button>
              {!shut && own.length > 0 && <ul>{own.map(entry)}</ul>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
