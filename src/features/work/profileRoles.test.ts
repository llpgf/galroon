import { describe, expect, it } from 'vitest';
import { creditRows, type Character, type Related, type Voice } from './exploration';
import { dutiesIn, groupTraits, voicesIn, voicesOf, yearsOf } from './profileRoles';

const character = (id: string, spoiler = 0): Character =>
  ({ id, name: id, vns: [{ id: 'v1', role: 'main', spoiler }] }) as Character;
const voice = (who: Character, staff: string, note = ''): Voice =>
  ({ character: who, staff: { id: staff, aid: 1, name: staff }, note }) as unknown as Voice;
const work = (more: Partial<Related>): Related => ({ id: 'v1', title: 'One', ...more }) as Related;

describe('credits', () => {
  it('puts two short roles on a line and gives a crowd or a leftover its own', () => {
    const of = (...sizes: number[]) =>
      creditRows(sizes.map(size => ({ people: Array(size).fill('p') }))).map(row => row.wide);
    expect(of(1, 2, 1, 1)).toEqual([false, false, false, false]);
    expect(of(1, 5, 1)).toEqual([true, true, true]);
    expect(of(1, 1, 1)).toEqual([false, false, true]);
  });
});
describe('what someone did', () => {
  it('lists each voice once and only theirs, and holds back spoilers', () => {
    const open = character('c1'),
      secret = character('c2', 2);
    const one = work({ va: [voice(open, 's1'), voice(open, 's1'), voice(secret, 's1'), voice(open, 's2')] });
    expect(voicesIn(one, 'person', 's1', false).map(v => v.character.id)).toEqual(['c1']);
    expect(voicesIn(one, 'person', 's1', true).map(v => v.character.id)).toEqual(['c1', 'c2']);
    expect(voicesOf([one, one], open, false).map(p => p.id)).toEqual(['s1', 's2']);
  });
  it('gathers the notes of one duty and leaves out other people', () => {
    const staff = [
      { id: 's1', role: 'scenario', note: 'A' },
      { id: 's1', role: 'scenario', note: 'B' },
      { id: 's1', role: 'art' },
      { id: 's2', role: 'music' },
    ] as Related['staff'];
    expect(dutiesIn(work({ staff }), 's1')).toEqual([
      { role: 'scenario', notes: ['A', 'B'] },
      { role: 'art', notes: [] },
    ]);
  });
  it('spans the years that have a date', () => {
    const of = (...dates: (string | undefined)[]) => yearsOf(dates.map(released => work({ released })));
    expect(of('2020-01-02', undefined, 'TBA', '2008')).toBe('2008–2020');
    expect(of('2020', '2020-05')).toBe('2020');
    expect(of('TBA')).toBe('');
  });
  it('keeps traits in order under their group', () => {
    const traits = [
      { group_name: 'Hair', n: 1 },
      { group_name: 'Eyes', n: 2 },
      { group_name: 'Hair', n: 3 },
    ];
    expect(groupTraits(traits).map(([group, all]) => [group, all.map(t => t.n)])).toEqual([
      ['Hair', [1, 3]],
      ['Eyes', [2]],
    ]);
  });
});
