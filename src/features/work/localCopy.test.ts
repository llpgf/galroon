import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resource, Root } from '../../core/api';

const state = vi.hoisted(() => ({ isDesktop: true, isLocalDesktop: false }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => true }));
vi.mock('../../core/api', () => ({
  get isDesktop() {
    return state.isDesktop;
  },
  isLocalDesktop: () => state.isLocalDesktop,
  api: vi.fn(),
  localFolder: vi.fn(),
  revealInFolder: vi.fn(),
}));

import {
  MappingNeededError,
  buildTransferItems,
  defaultCopySelection,
  localSourcePath,
  transferRunning,
} from './localCopy';

const roots: Root[] = [
  {
    id: 'nas',
    path: '/volume1/Galgame',
    label: 'NAS',
    role: 'source',
    online: true,
    missing: 0,
    unverified: 0,
  },
];
const res = (id: string, role: string, patch: Partial<Resource> = {}): Resource =>
  ({
    id,
    title: id,
    path: '2026/' + id,
    kind: 'folder',
    work_id: 'w1',
    release: '',
    files: 1,
    bytes: 10,
    root_id: 'nas',
    root_path: '/volume1/Galgame',
    missing: 0,
    unverified: 0,
    revision: 1,
    bindings: [{ work_id: 'w1', release_id: null, role }],
    ...patch,
  }) as Resource;

let stored: Record<string, string> = {};
beforeEach(() => {
  stored = {};
  state.isDesktop = true;
  state.isLocalDesktop = false;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored[k] ?? null,
    setItem: (k: string, v: string) => {
      stored[k] = v;
    },
    removeItem: (k: string) => {
      delete stored[k];
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('copy to this PC', () => {
  it('ticks everything except bonus material by default', () => {
    expect(defaultCopySelection(res('a', 'main'), 'w1')).toBe(true);
    expect(defaultCopySelection(res('b', 'patch'), 'w1')).toBe(true);
    expect(defaultCopySelection(res('c', 'unknown'), 'w1')).toBe(true);
    expect(defaultCopySelection(res('d', 'extra'), 'w1')).toBe(false);
    expect(defaultCopySelection(res('e', 'soundtrack'), 'w1')).toBe(false);
    expect(defaultCopySelection(res('f', 'drama'), 'w1')).toBe(false);
    expect(defaultCopySelection(res('g', 'save'), 'w1')).toBe(true);
  });
  it('maps Core paths through the saved share mapping', () => {
    expect(
      localSourcePath('/volume1/Galgame/2026/a/setup.exe', '/volume1/Galgame', '\\\\nas\\Galgame', false),
    ).toBe('\\\\nas\\Galgame\\2026\\a\\setup.exe');
    expect(localSourcePath('/volume1/Galgame/2026/a/setup.exe', '/volume1/Galgame/', 'Z:\\', false)).toBe(
      'Z:\\2026\\a\\setup.exe',
    );
    expect(localSourcePath('D:\\Games\\A\\x.exe', 'd:\\games', '\\\\pc\\Games', false)).toBe(
      '\\\\pc\\Games\\A\\x.exe',
    );
  });
  it('refuses paths outside the root or without a mapping', () => {
    expect(localSourcePath('/volume1/Galgame2/a.exe', '/volume1/Galgame', 'Z:\\', false)).toBeNull();
    expect(localSourcePath('/other/a.exe', '/volume1/Galgame', 'Z:\\', false)).toBeNull();
    expect(localSourcePath('/volume1/Galgame/a.exe', '/volume1/Galgame', '', false)).toBeNull();
    expect(localSourcePath('/volume1/Galgame/a.exe', '/volume1/Galgame', '', true)).toBe(
      '/volume1/Galgame/a.exe',
    );
  });
  it('builds one item per resource and asks for a mapping when it is missing', () => {
    const preview = {
      source_folder: '/volume1/Galgame/2026/a',
      bytes: 3,
      files: [
        {
          id: 'f',
          path: '/volume1/Galgame/2026/a/game.7z',
          relative: 'game.7z',
          size: 3,
          archive_entry: true,
        },
      ],
    };
    expect(() => buildTransferItems([{ resource: res('a', 'main'), preview }], roots)).toThrow(
      MappingNeededError,
    );
    stored['galroon.localRootPath.nas'] = 'Z:\\Galgame';
    expect(buildTransferItems([{ resource: res('a', 'main'), preview }], roots)).toEqual([
      { label: 'a', files: [{ source: 'Z:\\Galgame\\2026\\a\\game.7z', relative: 'game.7z', size: 3 }] },
    ]);
    state.isLocalDesktop = true;
    expect(buildTransferItems([{ resource: res('a', 'main'), preview }], roots)[0].files[0].source).toBe(
      '/volume1/Galgame/2026/a/game.7z',
    );
  });
  it('knows which states are still running', () => {
    expect(transferRunning(null)).toBe(false);
    for (const s of ['preparing', 'copying', 'extracting'] as const)
      expect(
        transferRunning({ state: s, bytes_done: 0, bytes_total: 0, current: '', error: null, output: null }),
      ).toBe(true);
    expect(
      transferRunning({
        state: 'done',
        bytes_done: 1,
        bytes_total: 1,
        current: '',
        error: null,
        output: 'x',
      }),
    ).toBe(false);
  });
});
