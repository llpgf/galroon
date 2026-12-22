/** The address-bar form of where the user is: `#/library`, `#/library/work/<id>`, `#/settings/<section>`. Hash routes work the same in the desktop app and the web app. */
export const VIEWS = [
  'home',
  'lists',
  'stats',
  'library',
  'organize',
  'sources',
  'tasks',
  'quarantine',
  'settings',
] as const;
export type View = (typeof VIEWS)[number];
/** `section` is a page's own subdivision, such as one group of settings. */
export type Route = { view: View; work: string | null; section?: string };

export function parseRoute(hash: string): Route | null {
  const parts = hash.replace(/^#\/?/, '').split('/');
  const view = parts[0] as View;
  if (!(VIEWS as readonly string[]).includes(view)) return null;
  if (parts.length === 1) return { view, work: null };
  if (parts.length === 3 && parts[1] === 'work' && parts[2]) {
    try {
      return { view, work: decodeURIComponent(parts[2]) };
    } catch {
      return { view, work: null };
    }
  }
  if (view === 'settings' && parts.length === 2 && /^[a-z]+$/.test(parts[1]))
    return { view, work: null, section: parts[1] };
  return { view, work: null };
}

export function formatRoute(route: Route) {
  if (route.section) return `#/${route.view}/${route.section}`;
  return '#/' + route.view + (route.work ? '/work/' + encodeURIComponent(route.work) : '');
}
