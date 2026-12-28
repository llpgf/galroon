/** The address-bar form of where the user is: `#/library`, `#/library/work/<id>`, `#/settings/<section>`. Hash routes work the same in the desktop app and the web app. */
export const VIEWS = [
  'home',
  'lists',
  'tags',
  'favourites',
  'stats',
  'library',
  'organize',
  'sources',
  'tasks',
  'copies',
  'quarantine',
  'settings',
] as const;
export type View = (typeof VIEWS)[number];
/** A list's own page: `#/lists/<id>`, or `#/lists/smart/<id>` for one filled by rules. */
export type ListAddress = { id: string; smart: boolean };
/**
 * `section` is a page's own subdivision, such as one group of settings. `entity` is a character, person or company
 * by its VNDB id, opened from the favourites: `#/favourites/c1`. `tag` is one of your own: `#/tags/<id>`.
 */
export type Route = {
  view: View;
  work: string | null;
  list?: ListAddress;
  entity?: string;
  tag?: string;
  section?: string;
};

const decoded = (part: string | undefined) => {
  if (!part) return null;
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};
export function parseRoute(hash: string): Route | null {
  const parts = hash.replace(/^#\/?/, '').split('/');
  const view = parts[0] as View;
  if (!(VIEWS as readonly string[]).includes(view)) return null;
  let rest = parts.slice(1),
    list: ListAddress | undefined,
    entity: string | undefined,
    tag: string | undefined;
  if (view === 'lists' && rest[0] && rest[0] !== 'work') {
    const smart = rest[0] === 'smart';
    const id = decoded(rest[smart ? 1 : 0]);
    if (!id) return { view, work: null };
    list = { id, smart };
    rest = rest.slice(smart ? 2 : 1);
  }
  if (view === 'favourites' && /^[csp]\d{1,12}$/.test(rest[0] || '')) {
    entity = rest[0];
    rest = rest.slice(1);
  }
  if (view === 'tags' && rest[0] && rest[0] !== 'work') {
    tag = decoded(rest[0]) || undefined;
    rest = rest.slice(1);
  }
  if (view === 'settings' && rest.length === 1 && /^[a-z]+$/.test(rest[0]))
    return { view, work: null, section: rest[0] };
  const work = rest.length === 2 && rest[0] === 'work' ? decoded(rest[1]) : null;
  return { view, work, ...(list && { list }), ...(entity && { entity }), ...(tag && { tag }) };
}

export function formatRoute({ view, work, list, entity, tag, section }: Route) {
  if (section) return `#/${view}/${section}`;
  return (
    '#/' +
    view +
    (list ? (list.smart ? '/smart/' : '/') + encodeURIComponent(list.id) : '') +
    (entity ? '/' + entity : '') +
    (tag ? '/' + encodeURIComponent(tag) : '') +
    (work ? '/work/' + encodeURIComponent(work) : '')
  );
}
