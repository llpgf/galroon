import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type { Work } from '../../core/api';
import { csvField, csvLines, csvOf, fileNameOf } from './exportList';

const t = ((key: string) => key) as unknown as TFunction;
describe('a list as a table', () => {
  it('quotes what would break a line and disarms formulas', () => {
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"\nthere')).toBe('"say ""hi""\nthere"');
    expect(csvField('=1+1')).toBe("'=1+1");
    expect(csvField('@cmd,x')).toBe('"\'@cmd,x"');
    expect(csvField(null)).toBe('');
    expect(csvField(0)).toBe('0');
  });
  it('says it is UTF-8 and ends every line', () => {
    expect(csvOf([['夏', 1], ['b']])).toBe('\ufeff夏,1\r\nb\r\n');
  });
  it('has one row for every work, in the collection or not', () => {
    const work = { title: 'T', original_title: 'O', status: 'completed', personal_rating: 85, vndb_id: 'v2' };
    const lines = [
      {
        id: '1',
        key: 'local:a',
        position: 1,
        title: 'Old',
        notes: 'Mine',
        added: 86400 * 365,
        work: work as Work,
      },
      { id: '2', key: 'vndb:v7', position: 2, title: 'Outside', notes: '' },
    ];
    const [head, first, second] = csvLines(lines, false, t);
    expect([first.length, second.length]).toEqual([head.length, head.length]);
    expect(first.slice(0, 4)).toEqual([1, 'T', 'O', 'completed']);
    expect(first.slice(6)).toEqual(['8.5', expect.stringMatching(/^19(70|71)-/), 'Mine', 'v2']);
    expect(second[3]).toBe('listState_external');
    expect(second.at(-1)).toBe('v7');
    expect(csvLines(lines, true, t)[0]).toHaveLength(head.length - 2);
  });
  it('names the file after the list', () => {
    expect(fileNameOf('夏天: a/b?')).toBe('夏天 a b.csv');
    expect(fileNameOf('...')).toBe('galroon-list.csv');
  });
});
