import { expect, it } from 'vitest';
import { byUse, checked, pressed, type Wishes } from './ownTags';
import { extended, toggled } from './useSelection';

const some = { id: 'some', count: 1 },
  all = { id: 'all', count: 3 },
  none = { id: 'none', count: 0 };

it('takes a tag some works have to all, to none, and back to as it was', () => {
  let wishes: Wishes = {};
  const seen = [checked(wishes, some, 3)];
  for (let i = 0; i < 3; i++) {
    wishes = pressed(wishes, some, 3);
    seen.push(checked(wishes, some, 3));
  }
  expect(seen).toEqual(['mixed', true, false, 'mixed']);
  expect(wishes).toEqual({});
});
it('forgets a wish that only puts things back, so nothing is sent for it', () => {
  for (const [tag, wish] of [
    [all, false],
    [none, true],
  ] as const) {
    const once = pressed({}, tag, 3);
    expect(once).toEqual({ [tag.id]: wish });
    expect(checked(once, tag, 3)).toBe(wish);
    expect(pressed(once, tag, 3)).toEqual({});
  }
  expect(checked({}, { id: 'one', count: 1 }, 1)).toBe(true);
});
it('lists tags the works have, then those used last, then the rest as they came', () => {
  const tags = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, count: id === 'd' ? 1 : 0 }));
  expect(byUse(tags, ['e', 'gone', 'c']).map(tag => tag.id)).toEqual(['d', 'e', 'c', 'a', 'b']);
});
it('stops choosing when the last work is taken back', () => {
  const one = toggled({ active: false, ids: new Set() }, 'a');
  expect(one).toEqual({ active: true, ids: new Set(['a']) });
  expect(toggled(one, 'a')).toEqual({ active: false, ids: new Set() });
});
it('extends to a range in either direction and keeps what was chosen before', () => {
  const order = ['a', 'b', 'c', 'd'],
    old = { active: true, ids: new Set(['elsewhere', 'c']) };
  expect([...extended(old, order, 'c', 'a').ids].sort()).toEqual(['a', 'b', 'c', 'elsewhere']);
  // The first one may be on a page that is no longer shown.
  expect([...extended(old, order, 'elsewhere', 'b').ids].sort()).toEqual(['b', 'c', 'elsewhere']);
  expect([...extended({ active: false, ids: new Set() }, order, null, 'd').ids]).toEqual(['d']);
  // A choice that was left behind does not reach into the next one.
  expect([...extended({ active: false, ids: new Set() }, order, 'a', 'd').ids]).toEqual(['d']);
});
