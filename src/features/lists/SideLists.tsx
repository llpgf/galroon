import { useLayoutEffect, useRef } from 'react';
import { ChevronRight, MoreHorizontal, Pin, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { MenuItem, Popover } from '../../ui/Menu';
import { useSettle } from '../../ui/motion';
import { CoverMosaic } from './CoverMosaic';
import { useLists } from './ListsProvider';
import { sortLists } from './lists';
import { NewListMenu } from './NewListMenu';
import { SortMenu } from './SortMenu';

/** Your lists in the sidebar, one press away from anywhere. The heading leads to the overview. */
export function SideLists() {
  const { t, i18n } = useTranslation();
  const { canWrite } = useCatalog(),
    { route, go, openList } = useNavigation(),
    { safe } = usePreferences(),
    { lists, works, side } = useLists();
  const live = sortLists(lists?.filter(list => !list.deleted) || [], i18n.language, side.sort);
  const rows = useSettle<HTMLUListElement>(live.map(list => list.id).join());
  const here = route.view === 'lists' ? route.list?.id : undefined;
  // A list opened from somewhere else shows where it stands. Only the sidebar scrolls, never the page.
  const known = live.some(list => list.id === here);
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
            ]}
            down={['count']}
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
        {live.map(list => (
          <li key={list.id}>
            <button
              type="button"
              className="side-list"
              data-view={side.view}
              title={list.name}
              aria-current={list.id === here ? 'page' : undefined}
              onClick={() => openList({ id: list.id, smart: list.smart })}
            >
              {side.view === 'thumbs' && (
                <CoverMosaic works={list.covers.flatMap(key => works.get(key) || [])} safe={safe} />
              )}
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
        ))}
      </ul>
    </section>
  );
}
