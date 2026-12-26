import { afterEach, describe, it, expect, vi } from 'vitest';
import { fuzzyIncludes, readHistory, releaseMonth, rememberSearch } from './search';
describe('collection search and dates', () => {
  it('finds title punctuation, width variants, word order and small typos', () => {
    for (const query of ['steinsgate', 'ＳＴＥＩＮＳ gate', 'stiens gate', 'gate steins'])
      expect(fuzzyIncludes('STEINS;GATE NITRO PLUS', query)).toBe(true);
    expect(fuzzyIncludes('マガルミナ Purple software', 'マガル')).toBe(true);
    expect(fuzzyIncludes('マガルミナ Purple software', 'まがるみな')).toBe(true);
    expect(fuzzyIncludes('やりなおしクランクイン', 'ヤリナオシ')).toBe(true);
    expect(fuzzyIncludes('Café Stella', 'cafe')).toBe(true);
  });
  it('requires every query term and avoids fuzzy matching tiny terms', () => {
    expect(fuzzyIncludes('STEINS;GATE', 'steins clannad')).toBe(false);
    expect(fuzzyIncludes('Key', 'kay')).toBe(false);
    expect(fuzzyIncludes('CLANNAD', 'clanxad')).toBe(true);
  });
  it('shows known months without inventing missing dates', () => {
    expect(releaseMonth('2026-02-27')).toBe('2026-02');
    expect(releaseMonth('2026-99-99')).toBe('2026');
    expect(releaseMonth('2026')).toBe('2026');
    expect(releaseMonth('TBA')).toBe('—');
  });
});
describe('search history', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('keeps the last ten, each once however it was typed', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
    });
    vi.stubGlobal('window', new EventTarget());
    for (let i = 0; i < 12; i++) rememberSearch('word' + i, 'k');
    rememberSearch('  ', 'k');
    rememberSearch('ＷＯＲＤ５', 'k');
    expect(readHistory('k')).toHaveLength(10);
    expect(readHistory('k').slice(0, 2)).toEqual(['ＷＯＲＤ５', 'word11']);
    expect(readHistory('k')).not.toContain('word5');
  });
});
