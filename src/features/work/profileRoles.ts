import { visibleCharacter, type Character, type Person, type Related, type Voice } from './exploration';

type Kind = 'character' | 'person' | 'company';

/** The voice credits of one work that concern this person or character, each once. */
export function voicesIn(work: Related, kind: Kind, id: string, spoilers: boolean): Voice[] {
  const seen = new Set<string>();
  return (work.va || []).filter(voice => {
    if ((kind === 'character' ? voice.character.id : voice.staff.id) !== id) return false;
    if (!visibleCharacter(voice.character, work.id, spoilers)) return false;
    const key = voiceKey(voice);
    return !seen.has(key) && !!seen.add(key);
  });
}
export const voiceKey = (voice: Voice) =>
  JSON.stringify([voice.character.id, voice.staff.id, voice.staff.aid, voice.note]);

/** What the person did on one work besides giving a voice: each duty once, with everything noted about it. */
export function dutiesIn(work: Related, id: string): { role: string; notes: string[] }[] {
  const duties = new Map<string, string[]>();
  for (const { id: who, role = '', note } of work.staff || []) {
    if (who !== id) continue;
    const notes = duties.get(role) || [];
    if (note && !notes.includes(note)) notes.push(note);
    duties.set(role, notes);
  }
  return [...duties].map(([role, notes]) => ({ role, notes }));
}

/** The first and last year something came out. Works without a date, or still to be announced, do not count. */
export function yearsOf(works: Related[]): string {
  const years = works.map(work => /^\d{4}/.exec(work.released || '')?.[0]).filter((y): y is string => !!y);
  if (!years.length) return '';
  const sorted = years.sort();
  return sorted[0] === sorted.at(-1) ? sorted[0] : `${sorted[0]}–${sorted.at(-1)}`;
}

/** Everyone who has given this character a voice, in the order of the works. */
export function voicesOf(works: Related[], character: Character, spoilers: boolean): Person[] {
  const people = new Map<string, Person>();
  for (const work of works)
    for (const { staff } of voicesIn(work, 'character', character.id, spoilers))
      if (!people.has(staff.id)) people.set(staff.id, staff);
  return [...people.values()];
}

/** Traits under their group, both in the order VNDB gives them. */
export function groupTraits<T extends { group_name: string }>(traits: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const trait of traits) groups.set(trait.group_name, [...(groups.get(trait.group_name) || []), trait]);
  return [...groups];
}
