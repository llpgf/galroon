import { describe, it, expect } from 'vitest';
import { relationshipChoices } from './relationshipChoices';
import type { Exploration } from './exploration';
describe('relationship edit choices', () => {
  it('deduplicates identities and does not expose spoiler-only voices', () => {
    const data = {
      vn: {
        staff: [
          { id: 's1', name: 'Writer' },
          { id: 's1', name: 'Alias' },
        ],
        va: [{ staff: { id: 's2', name: 'Spoiler voice' }, character: { id: 'c2' } }],
        developers: [{ id: 'p1', name: 'Studio' }],
        relations: [],
      },
      characters: [
        { id: 'c1', name: 'Visible', vns: [{ id: 'v1', spoiler: 0 }] },
        { id: 'c2', name: 'Spoiler', vns: [{ id: 'v1', spoiler: 1 }] },
      ],
    } as unknown as Exploration;
    const ids = relationshipChoices(data, 'v1', false).map(c => c.id);
    expect(ids).toEqual(['s1', 'c1', 'p1']);
    expect(relationshipChoices(data, 'v1', true).map(c => c.id)).toEqual(['s1', 's2', 'c1', 'c2', 'p1']);
  });
  it('does not invent choices from unavailable data', () => {
    expect(relationshipChoices(null, 'v1', false)).toEqual([]);
  });
});
