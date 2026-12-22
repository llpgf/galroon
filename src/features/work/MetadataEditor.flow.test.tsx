import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
});
const apiMock = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testHooks')).mockReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', async original => {
  const actual = await original<typeof import('react-i18next')>();
  const { hooks } = await import('../../core/testHooks');
  return {
    ...actual,
    useTranslation: () =>
      hooks.intercept ? { t: i18n.t.bind(i18n), i18n, ready: true } : actual.useTranslation(),
  };
});
vi.mock('../../core/api', async original => ({
  ...(await original<typeof import('../../core/api')>()),
  api: apiMock.api,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => false }));
import i18n from '../../i18n/i18n';
import { MetadataEditor, MAX_COVER_BYTES, coverFileProblem, type MetadataSnapshot } from './MetadataEditor';
import { button, hooks, nodes, rerender, resetHooks, settle } from '../../core/testHooks';
import type { Work } from '../../core/api';
const work: Work = {
  id: 'w/1',
  title: 'Title',
  original_title: 'Title',
  vndb_id: null,
  description: '',
  cover: '',
  developer: '',
  released: '',
  tags: [],
  aliases: [],
  status: 'none',
  favorite: false,
  notes: '',
  revision: 1,
  resources: 1,
};
const snapshot: MetadataSnapshot = { source: { title: 'Title' }, overrides: {}, revision: 1 };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => {
    resolve = yes;
  });
  return { promise, resolve };
}
class FakeReader {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  result: string | null = null;
  readAsDataURL() {
    this.result = 'data:image/png;base64,iVBORw0KGgo=';
    queueMicrotask(() => this.onload?.());
  }
}
function open(onSaved = vi.fn(async () => {}), onClose = vi.fn()) {
  resetHooks();
  const render = () => nodes(MetadataEditor({ work, onClose, onSaved }));
  render();
  for (const effect of hooks.effects) effect();
  return { render: () => rerender(render), onSaved, onClose };
}
const fileInput = (tree: ReturnType<typeof nodes>) =>
  tree.find(el => el.type === 'input' && el.props.type === 'file')!;
const errorText = (tree: ReturnType<typeof nodes>) =>
  tree
    .filter(el => el.props.role === 'alert')
    .map(el => String(el.props.children))
    .join(' ');
beforeEach(async () => {
  await i18n.changeLanguage('en');
  apiMock.api.mockReset();
  vi.stubGlobal('FileReader', FakeReader);
});
afterEach(() => {
  resetHooks(false);
});
describe('MetadataEditor flows', () => {
  it('explains oversized or unsupported covers before uploading anything', async () => {
    const t = i18n.t.bind(i18n);
    expect(MAX_COVER_BYTES).toBe(16 * 1024 * 1024);
    expect(coverFileProblem({ size: MAX_COVER_BYTES, type: 'image/webp', name: 'a.webp' }, t)).toBeNull();
    expect(coverFileProblem({ size: 2000, type: '', name: 'cover.JPG' }, t)).toBeNull();
    expect(coverFileProblem({ size: MAX_COVER_BYTES + 1, type: 'image/png', name: 'big.png' }, t)).toContain(
      'at most 16.0 MiB',
    );
    expect(coverFileProblem({ size: 10, type: 'image/gif', name: 'a.gif' }, t)).toBe(
      'Choose a PNG, JPEG or WebP image.',
    );
    apiMock.api.mockResolvedValue(snapshot);
    const editor = open();
    await settle();
    fileInput(editor.render()).props.onChange({
      target: { files: [{ size: 20 * 1024 * 1024, type: 'image/png', name: 'huge.png' }] },
    });
    expect(errorText(editor.render())).toContain('at most 16.0 MiB');
    expect(apiMock.api.mock.calls.some(([path]) => String(path).endsWith('/cover'))).toBe(false);
  });
  it('encodes the work id and keeps Save disabled while a cover uploads', async () => {
    const upload = deferred<{ url: string }>();
    apiMock.api.mockImplementation(async (path: string, body?: unknown) => {
      if (path.endsWith('/cover')) return upload.promise;
      if (body === undefined) return snapshot;
      return { revision: 2 };
    });
    const editor = open();
    await settle();
    expect(apiMock.api).toHaveBeenCalledWith('/works/w%2F1/metadata');
    fileInput(editor.render()).props.onChange({
      target: { files: [{ size: 1024, type: 'image/png', name: 'cover.png' }] },
    });
    await settle();
    expect(apiMock.api).toHaveBeenCalledWith('/works/w%2F1/cover', { data_base64: 'iVBORw0KGgo=' });
    expect(button(editor.render(), 'Save')!.props.disabled).toBe(true);
    upload.resolve({ url: 'local://artwork/a.png' });
    await settle();
    expect(button(editor.render(), 'Save')!.props.disabled).toBe(false);
    expect(editor.render().some(el => el.props.role === 'status')).toBe(true);
  });
  it('keeps the saved revision when refreshing the collection fails, so Save again does not conflict', async () => {
    apiMock.api.mockImplementation(async (_path: string, body?: { revision: number }) =>
      body === undefined ? snapshot : { revision: body.revision + 1 },
    );
    const onSaved = vi.fn().mockRejectedValueOnce(new Error('refresh failed')).mockResolvedValue(undefined);
    const editor = open(onSaved);
    await settle();
    button(editor.render(), 'Save')!.props.onClick();
    await settle();
    expect(errorText(editor.render())).toContain('refresh failed');
    expect(editor.onClose).not.toHaveBeenCalled();
    button(editor.render(), 'Save')!.props.onClick();
    await settle();
    const saves = apiMock.api.mock.calls.filter(([, body]) => body !== undefined);
    expect(saves.map(([, body]) => body.revision)).toEqual([1, 2]);
    expect(editor.onClose).toHaveBeenCalledTimes(1);
  });
  it('a source fetch adopts the fetched revision for the next save', async () => {
    apiMock.api.mockImplementation(async (path: string, body?: { revision: number }) =>
      body === undefined
        ? snapshot
        : path.endsWith('fetch-source')
          ? { ...snapshot, revision: 5, providers: { vndb: { title: 'From VNDB' } } }
          : { revision: 6 },
    );
    const editor = open();
    await settle();
    const tabs = editor.render().filter(el => el.type === 'button' && el.props.role === 'tab');
    tabs[0].props.onClick();
    const tree = editor.render();
    tree
      .find(el => el.type === 'input' && el.props.placeholder === 'v12345')!
      .props.onChange({ target: { value: 'v17' } });
    await button(editor.render(), 'Fetch')!.props.onClick();
    await settle();
    expect(apiMock.api).toHaveBeenCalledWith('/works/w%2F1/metadata/fetch-source', {
      source: 'vndb',
      id: 'v17',
      revision: 1,
      apply_empty: true,
    });
    button(editor.render(), 'Save')!.props.onClick();
    await settle();
    expect(apiMock.api.mock.calls.at(-1)![1].revision).toBe(5);
  });
});
