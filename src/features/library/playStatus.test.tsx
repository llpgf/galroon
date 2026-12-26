import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18n from 'i18next';
import type { Work } from '../../core/api';
import { HomePanel } from '../home/HomePanel';
import { LibraryBrowser } from './LibraryBrowser';
import type { CollectionPage } from '../../core/useCollectionPage';
import { fromCollection, START } from '../stats/statistics';
import { StatsBoard } from '../stats/StatsPanel';
import { ALL_STATUSES } from '../../ui/Status';
import { WorkActions } from '../work/WorkActions';
import { newCondition } from '../lists/smartLists';
const fixture = vi.hoisted(() => ({ items: [] as Work[] }));
vi.mock('../../core/useCollectionPage', () => ({
  useCollectionPage: () => ({
    data: {
      items: fixture.items,
      total: 2,
      filtered: 2,
      options: { studio: [], year: [], language: [], tag: [] },
      status_counts: { none: 1, backlog: 1 },
    },
    pageIndex: 0,
  }),
}));
vi.mock('../../core/api', () => ({ api: vi.fn(), readApi: vi.fn(), collectionStorageKey: (k: string) => k }));
const noop = () => {};
beforeEach(async () => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('navigator', { language: 'zh-TW' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
  await import('../../i18n/i18n');
  await i18n.changeLanguage('zh-TW');
  fixture.items = ['none', 'backlog'].map((status, i) => ({
    id: String(i),
    title: '作品 ' + i,
    original_title: 'Original ' + i,
    vndb_id: null,
    description: '',
    cover: '',
    developer: '',
    released: '',
    tags: [],
    aliases: [],
    status,
    favorite: false,
    notes: '',
    revision: 1,
    resources: 0,
  }));
});
afterEach(() => vi.unstubAllGlobals());
it('keeps five home columns and adds the no-status count link', () => {
  const html = renderToStaticMarkup(
    <HomePanel
      generation={0}
      safe
      titleMode="display"
      onSelect={noop}
      onCollection={noop}
      onReference={noop}
    />,
  );
  expect(html).toContain('無狀態 1 部');
  expect(html.match(/class="home-column"/g)).toHaveLength(5);
  expect(html).not.toContain('class="home-column" data-status="none"');
  expect(html).not.toContain('home-tab-none');
  expect(html).toContain('想玩');
});
it('offers no status as a collection segment and badges only the explicit status', () => {
  const html = renderToStaticMarkup(
    <LibraryBrowser
      generation={0}
      query=""
      setQuery={noop}
      status="none"
      setStatus={noop}
      safe
      canWrite
      onAdd={noop}
      onSource={noop}
      onManageTags={() => {}}
      onListed={() => {}}
      onSelect={noop}
      titleMode="display"
      setTitleMode={noop}
    />,
  );
  expect(html).toContain('aria-checked="true"><span class="status-label" data-status="none">');
  expect(html).toContain('class="status-dot" data-status="backlog"');
  expect(html).not.toContain('class="status-dot" data-status="none"');
  expect(html).toContain('想玩');
});
it('includes no status in statistics while new smart conditions remain want-to-play', () => {
  const html = renderToStaticMarkup(
    <StatsBoard
      data={fromCollection({
        items: [],
        total: 2,
        filtered: 2,
        options: { studio: [], year: [], language: [], tag: [] },
        status_counts: { all: 2, none: 1, backlog: 1 },
      } as unknown as CollectionPage)}
      shown=""
      waiting={false}
      view={START}
      change={noop}
      titleMode="display"
      safe
      canWrite
      onCollection={noop}
      onWork={noop}
      onWorkId={noop}
      onPerson={noop}
    />,
  );
  expect(html).toContain('data-status="none"');
  expect(html).toContain('無狀態');
  expect(html).toContain('想玩');
  expect(newCondition()).toMatchObject({ predicate: { values: ['backlog'] } });
});
it('offers every status on the work page, no status first', () => {
  const html = renderToStaticMarkup(
    <WorkActions
      work={fixture.items[1]}
      busy={false}
      canWrite
      spoilers={false}
      onSpoilers={noop}
      onUpdate={noop}
      onRate={noop}
      onEdit={noop}
      onGroup={noop}
    />,
  );
  expect(html).toContain('aria-label="遊玩狀態: 想玩"');
  expect(ALL_STATUSES).toEqual(['none', 'playing', 'backlog', 'completed', 'on_hold', 'dropped']);
});
