import { describe, it, expect } from 'vitest';
import type { Work } from '../../core/api';
import { tagNames, titleFor } from './library';
const work = (id: string, extra: Partial<Work> = {}): Work => ({
  id,
  title: id,
  original_title: id,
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
  resources: 0,
  ...extra,
});
describe('names of a work', () => {
  it('reads the names out of tags however they are kept', () => {
    expect(tagNames(['Drama', 'Drama'])).toEqual(['Drama']);
  });
  it('selects the original title while preserving the manual display title and fallback', () => {
    const w = work('w', { title: '自訂中文名稱', original_title: '原題' });
    expect(titleFor(w, 'display')).toBe('自訂中文名稱');
    expect(titleFor(w, 'original')).toBe('原題');
    expect(w.title).toBe('自訂中文名稱');
    expect(titleFor({ ...w, original_title: '' }, 'original')).toBe('自訂中文名稱');
  });
});
