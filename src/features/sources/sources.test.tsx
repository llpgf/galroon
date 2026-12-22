import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ local: false }));
vi.mock('../../core/api', () => ({ api: vi.fn(), folder: vi.fn(), isLocalDesktop: () => mock.local }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
import type { Job, Root } from '../../core/api';
import { SourceRemap } from './SourceRemap';
import { adviceFor, folderLines, nameFromPath, scansOf, type Watch } from './sourceState';

const root: Root = {
  id: 'r',
  label: 'NAS',
  path: '/games',
  role: 'source',
  online: true,
  missing: 0,
  unverified: 0,
};
const watch = { enabled: true, needs_scan: false } as Watch;

it('offers one piece of advice, worst first, and none while a scan is on its way', () => {
  expect(adviceFor(root, watch, false)).toBeNull();
  expect(adviceFor({ ...root, online: false, missing: 3 }, watch, true)).toBe('offline');
  expect(adviceFor({ ...root, missing: 3, unverified: 2 }, watch, false)).toBe('missing');
  expect(adviceFor({ ...root, unverified: 2 }, watch, false)).toBe('unverified');
  expect(adviceFor({ ...root, missing: 3 }, watch, true)).toBeNull();
  expect(adviceFor(root, { ...watch, needs_scan: true }, false)).toBeNull();
  expect(adviceFor(root, { ...watch, enabled: false, needs_scan: true }, false)).toBe('unscanned');
});
it('suggests a source name from the folder', () => {
  expect(nameFromPath('/volume1/Galgame/')).toBe('Galgame');
  expect(nameFromPath('\\\\?\\UNC\\nas\\share\\ゲーム')).toBe('ゲーム');
  expect(nameFromPath('D:\\')).toBe('');
});
it('reads folder lists line by line', () => {
  expect(folderLines(' a \n\n b/c\n')).toEqual(['a', 'b/c']);
});
it('finds the scans of a source and ignores tasks that do not name one', () => {
  const jobs = [
    { id: '1', kind: 'match' },
    { id: '2', kind: 'scan', root_id: 'r' },
    { id: '3', kind: 'scan' },
    { id: '4', kind: 'scan', root_id: 'other' },
  ] as Job[];
  expect(scansOf(root, jobs).map(job => job.id)).toEqual(['2']);
});
it('asks for a typed path when the folder is on another computer', () => {
  const markup = () => renderToStaticMarkup(<SourceRemap root={root} onClose={vi.fn()} onSaved={vi.fn()} />);
  expect(markup()).toContain('corePathHint');
  expect(markup()).not.toContain('browse');
  mock.local = true;
  expect(markup()).toContain('browse');
  expect(markup()).not.toContain('corePathHint');
});
