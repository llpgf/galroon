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
import type { ReactNode } from 'react';
import { MetadataEditor } from './MetadataEditor';
import { MetadataFields } from './MetadataFields';
import { MetadataSources } from './MetadataSources';
import { MAX_COVER_BYTES, coverFileProblem, type MetadataSnapshot } from './metadataDraft';
import { hooks, rerender, resetHooks, settle, textOf, type Element } from '../../core/testHooks';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import { ApiRequestError, type Work } from '../../core/api';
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
// Everything the editor shows, with the parts that keep no state of their own drawn out.
const PLAIN: unknown[] = [Button, Notice, Segmented, MetadataFields, MetadataSources];
function nodes(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (typeof node !== 'object' || node === null || !('props' in node)) return [];
  const el = node as Element;
  const inside =
    el.type === Drawer
      ? [el.props.children, el.props.footer]
      : PLAIN.includes(el.type)
        ? (el.type as (props: unknown) => ReactNode)(el.props)
        : typeof el.props.children === 'function'
          ? null
          : el.props.children;
  return [el, ...nodes(inside)];
}
const button = (tree: Element[], label: string) =>
  tree.find(el => el.type === 'button' && textOf(el).includes(label));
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
    .map(textOf)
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
      target: { value: '', files: [{ size: 20 * 1024 * 1024, type: 'image/png', name: 'huge.png' }] },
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
      target: { value: '', files: [{ size: 1024, type: 'image/png', name: 'cover.png' }] },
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
  it('saves over a change to something else, and leaves a change to the same field to the person', async () => {
    const conflict = new ApiRequestError('This work changed.', 409, 'revision_conflict');
    const now: MetadataSnapshot = {
      source: { title: 'Title', description: 'Filled in' },
      overrides: {},
      revision: 4,
    };
    let reads = 0,
      latest = now;
    apiMock.api.mockImplementation(async (_path: string, body?: { revision: number }) => {
      if (body === undefined) return reads++ ? latest : snapshot;
      if (body.revision === 1) throw conflict;
      return { revision: body.revision + 1 };
    });
    const type = (editor: ReturnType<typeof open>) =>
      editor
        .render()
        .find(el => el.type === 'input' && el.props.value === 'Title')!
        .props.onChange({ target: { value: 'My title' } });
    const editor = open();
    await settle();
    type(editor);
    button(editor.render(), 'Save')!.props.onClick();
    await settle();
    const saves = () =>
      apiMock.api.mock.calls.filter(([, body]) => body !== undefined).map(([, body]) => body);
    expect(saves().map(body => body.revision)).toEqual([1, 4]);
    expect(saves()[1].patch).toEqual({ title: 'My title' });
    expect(editor.onClose).toHaveBeenCalledTimes(1);

    apiMock.api.mockClear();
    reads = 0;
    latest = {
      ...now,
      overrides: { title: 'Their title' },
      preferences: { title: 'manual' },
    } as MetadataSnapshot;
    const other = open();
    await settle();
    type(other);
    button(other.render(), 'Save')!.props.onClick();
    await settle();
    expect(saves()).toHaveLength(1);
    expect(errorText(other.render())).toBeTruthy();
    expect(other.onClose).not.toHaveBeenCalled();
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
    button(editor.render(), 'Sources')!.props.onClick();
    editor
      .render()
      .find(el => el.type === 'input' && el.props.placeholder === 'v12345')!
      .props.onChange({ target: { value: 'v17' } });
    editor
      .render()
      .find(el => el.type === 'form')!
      .props.onSubmit({ preventDefault() {} });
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
