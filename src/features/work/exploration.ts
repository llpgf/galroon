export type Artwork = { url?: string; sexual?: number; violence?: number };
export type ExternalLink = { url: string; label: string };
export type Person = {
  local_fields?: string[];
  id: string;
  aid?: number;
  name: string;
  original?: string;
  image?: Artwork;
  role?: string;
  note?: string;
  eid?: number | null;
  description?: string;
  lang?: string;
  gender?: string;
  extlinks?: ExternalLink[];
  aliases?: { name: string; latin?: string; ismain?: boolean }[];
};
export type Company = {
  local_fields?: string[];
  id: string;
  name: string;
  original?: string;
  description?: string;
  type?: string;
  lang?: string;
  aliases?: string[];
  extlinks?: ExternalLink[];
};
export type Character = {
  local_fields?: string[];
  id: string;
  name: string;
  original?: string;
  description?: string;
  aliases?: string[];
  birthday?: [number, number];
  age?: number;
  height?: number;
  blood_type?: string;
  traits?: {
    id: string;
    name: string;
    group_name: string;
    spoiler: number;
    lie: boolean;
    sexual?: boolean;
  }[];
  image?: Artwork;
  vns?: { id: string; title?: string; role?: string; spoiler?: number }[];
};
export type Voice = { staff: Person; character: Character; note?: string };
export type Related = {
  profile_membership?: boolean;
  id: string;
  title: string;
  alttitle?: string;
  released?: string;
  relation?: string;
  image?: Artwork;
  staff?: Person[];
  va?: Voice[];
};
export type Exploration = {
  vn: null | {
    id: string;
    title?: string;
    alttitle?: string;
    aliases?: string[];
    description?: string;
    released?: string;
    image?: Artwork;
    developers?: Company[];
    tags?: { id: string; name: string; spoiler: number; lie?: boolean }[];
    staff: Person[];
    va: Voice[];
    relations: Related[];
  };
  characters: Character[];
  more: boolean;
  local?: boolean;
  partial?: boolean;
  stale?: boolean;
  warning?: string;
  fetched_at?: number;
};
export type ProfileData = {
  relationship_revision?: number;
  local_relationships_incomplete?: boolean;
  continuation_verified?: boolean;
  person?: Person;
  character?: Character;
  company?: Company;
  works: Related[];
  more: boolean;
  page: number;
  stale?: boolean;
  partial?: boolean;
  warning?: string;
  fetched_at?: number;
};
export type PersonData = {
  person: Person;
  works: Related[];
  more: boolean;
  page: number;
  stale?: boolean;
  warning?: string;
};
/** Two initials of a Latin name; one character of any other, which is as wide as two. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  if (/^[^\p{Script=Latin}]/u.test(words[0] || '')) return Array.from(words[0])[0];
  return words.length > 1
    ? words
        .slice(0, 2)
        .map(w => Array.from(w)[0])
        .join('')
        .toLocaleUpperCase()
    : Array.from(words[0] || '?')
        .slice(0, 2)
        .join('')
        .toLocaleUpperCase();
}
export function safeExternalUrl(url: string) {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}
export function visibleTraits(character: Character, spoilers: boolean, hideText: boolean) {
  return (character.traits || []).filter(
    trait => !trait.lie && (spoilers || trait.spoiler === 0) && (!hideText || !trait.sexual),
  );
}
export function appendWorks(previous: Related[], incoming: Related[]) {
  const unique = new Map(previous.map(work => [work.id, work]));
  for (const work of incoming) unique.set(work.id, work);
  return [...unique.values()];
}
/** Source ratings are vote averages. Hiding all pictures takes precedence. */
export function imageAllowed(image: Artwork | undefined, hidden: boolean, hideRated = false) {
  return (
    !hidden &&
    !!image?.url &&
    (!hideRated || (!(Number(image.sexual) >= 1.5) && !(Number(image.violence) >= 1.5)))
  );
}
export function visibleCharacter(c: Character, vndbId: string, spoilers: boolean) {
  return c.vns?.some(v => v.id === vndbId && (spoilers || v.spoiler === 0)) === true;
}
export function voiceFor(data: Exploration, cid: string): Voice[] {
  const seen = new Set<string>();
  return (data.vn?.va || []).filter(v => {
    const key = `${v.staff.id}:${v.staff.aid ?? ''}:${v.note ?? ''}`;
    if (v.character.id !== cid || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
const STAFF_ORDER = ['scenario', 'director', 'chardesign', 'art', 'music', 'songs'];
/** Credits grouped by role, the ones people look for first; one entry per person and alias with all their notes. */
export function staffByRole(staff: Person[]) {
  const roles = new Map<string, Map<string, { person: Person; notes: string[] }>>();
  for (const person of staff) {
    const role = person.role || '',
      people = roles.get(role) || new Map<string, { person: Person; notes: string[] }>(),
      key = `${person.id}:${person.aid ?? ''}`,
      entry = people.get(key) || { person, notes: [] };
    if (person.note && !entry.notes.includes(person.note)) entry.notes.push(person.note);
    people.set(key, entry);
    roles.set(role, people);
  }
  const rank = (role: string) =>
    STAFF_ORDER.includes(role) ? STAFF_ORDER.indexOf(role) : role && role !== 'staff' ? 50 : 99;
  return [...roles]
    .map(([role, people]) => ({ role, people: [...people.values()] }))
    .sort((a, b) => rank(a.role) - rank(b.role));
}
/** Two roles share a line while each has one or two people; a crowd, or a role left without a partner, takes a whole one. */
export function creditRows<T extends { people: unknown[] }>(roles: T[]): (T & { wide: boolean })[] {
  const rows: (T & { wide: boolean })[] = [];
  let waiting = -1;
  for (const role of roles) {
    const crowd = role.people.length > 2;
    if (crowd && waiting >= 0) {
      rows[waiting].wide = true;
      waiting = -1;
    }
    rows.push({ ...role, wide: crowd });
    if (!crowd) waiting = waiting < 0 ? rows.length - 1 : -1;
  }
  if (waiting >= 0) rows[waiting].wide = true;
  return rows;
}
export function plainDescription(text: string, spoilers = false) {
  return text
    .replace(/\[spoiler\][\s\S]*?\[\/spoiler\]/gi, m =>
      spoilers ? m.replace(/\[\/?spoiler\]/gi, '') : '[Spoiler hidden]',
    )
    .replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/gi, '$2')
    .replace(/\[url\]([\s\S]*?)\[\/url\]/gi, '$1')
    .replace(/\[\/?(?:b|i|u|s|quote|raw|code|center|right|left|list|item|spoiler)(?:=[^\]]*)?\]/gi, '');
}
/** The local list can also contain store tags. Never restore a hidden source tag through its local spelling. */
export function visibleWorkTags(
  vndbTags: { name: string; spoiler: number; lie?: boolean }[] | undefined,
  localTags: string[],
  spoilers: boolean,
) {
  if (!vndbTags) return localTags;
  const source = new Set(vndbTags.map(t => t.name.toLowerCase()));
  const visible = vndbTags.filter(tag => !tag.lie && (spoilers || tag.spoiler === 0)).map(tag => tag.name);
  return [...visible, ...localTags.filter(name => !source.has(name.toLowerCase()))];
}
