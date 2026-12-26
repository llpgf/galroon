import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../core/api', () => ({ api: vi.fn(() => new Promise(() => {})), artworkBlob: vi.fn() }));
import i18n from 'i18next';
import { MetadataEditor } from './MetadataEditor';
import { autoField, draftChanged, draftFromSnapshot, saveBody, type MetadataSnapshot } from './metadataDraft';
import type { Work } from '../../core/api';
const work: Work = {
  id: 'w1',
  title: 'SUMMER-田舎の性活-',
  original_title: 'SUMMER-田舎の性活-',
  vndb_id: null,
  description: 'DLsite RJ351325',
  cover: '',
  developer: 'ディーゼルマイン',
  released: '2021-12-24',
  tags: [],
  aliases: [],
  status: 'none',
  favorite: false,
  notes: '',
  revision: 1,
  resources: 1,
};
beforeEach(async () => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
  await import('../../i18n/i18n');
  await i18n.changeLanguage('en');
});
afterEach(() => vi.unstubAllGlobals());
describe('MetadataEditor', () => {
  it('offers the fields and their sources in both languages', async () => {
    const draw = () =>
      renderToStaticMarkup(<MetadataEditor work={work} onClose={vi.fn()} onSaved={vi.fn()} />);
    for (const text of ['Fields', 'Sources', 'Follow sources everywhere']) expect(draw()).toContain(text);
    await i18n.changeLanguage('zh-TW');
    for (const text of ['欄位', '來源', '全部跟隨來源']) expect(draw()).toContain(text);
    await i18n.changeLanguage('en');
  });
  it('saves only what was written by hand as text, and knows when nothing would change', () => {
    const snapshot: MetadataSnapshot = {
      source: { title: 'Old' },
      overrides: { developer: 'Studio' },
      revision: 3,
    };
    const draft = draftFromSnapshot(snapshot);
    expect(draftChanged(draft, snapshot)).toBe(false);
    // Text kept aside while a source is followed is not a change by itself.
    expect(draftChanged({ ...draft, manual: { ...draft.manual, title: 'Mine' } }, snapshot)).toBe(false);
    const edited = {
      prefs: { ...draft.prefs, tags: 'manual' as const, title: 'vndb' as const },
      manual: { ...draft.manual, title: 'Mine', tags: ' a \n\nb' },
    };
    expect(draftChanged(edited, snapshot)).toBe(true);
    expect(saveBody(edited, 3)).toMatchObject({
      revision: 3,
      patch: { developer: 'Studio', tags: ['a', 'b'] },
      preferences: { title: 'vndb', tags: 'manual', developer: 'manual', cover: 'auto' },
    });
    expect(saveBody(edited, 3).patch).not.toHaveProperty('title');
  });
  it('follows the source the collection prefers, and the usual order when that one has nothing', () => {
    const snapshot: MetadataSnapshot = {
      source: { title: 'V', developer: 'Studio V' },
      overrides: {},
      revision: 1,
      providers: { vndb: { title: 'V', developer: 'Studio V' }, bangumi: { title: 'B', developer: '' } },
      defaults: { title: 'bangumi', developer: 'bangumi' },
    };
    expect(autoField(snapshot, 'title')).toEqual({ value: 'B', from: 'bangumi' });
    expect(autoField(snapshot, 'developer')).toEqual({ value: 'Studio V', from: 'vndb' });
    expect(autoField({ ...snapshot, defaults: {} }, 'title').value).toBe('V');
  });
  it('keeps unsaved edits and an uploaded cover when a source fetch refreshes the snapshot', () => {
    const before: MetadataSnapshot = {
      source: { title: 'Old' },
      overrides: { developer: 'Saved studio' },
      revision: 1,
    };
    const opened = draftFromSnapshot(before);
    expect(opened.prefs.developer).toBe('manual');
    expect(opened.manual.developer).toBe('Saved studio');
    const current = {
      prefs: { ...opened.prefs, description: 'manual' as const, cover: 'manual' as const },
      manual: { ...opened.manual, description: 'My notes', cover: 'local://cover.png' },
    };
    const fetched: MetadataSnapshot = {
      source: { title: 'Old' },
      overrides: { developer: 'Fetched studio', description: 'Fetched text' },
      revision: 2,
      providers: { bangumi: { title: 'New' } },
    };
    const merged = draftFromSnapshot(fetched, current, new Set(['description', 'cover']));
    expect(merged.manual.description).toBe('My notes');
    expect(merged.manual.cover).toBe('local://cover.png');
    expect(merged.prefs.cover).toBe('manual');
    expect(merged.manual.developer).toBe('Fetched studio');
  });
});
