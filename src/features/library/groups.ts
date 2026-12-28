/** How many works stand under each heading, in the order they are shown: a month as `2026-12`, a year, or '' for neither. */
export type Heading = [key: string, count: number];
export type Group<T> = { key: string; count: number; at: number; items: T[] };

/** What a page shows, cut where a heading belongs. `offset` is how many come before the page. */
export function grouped<T>(items: T[], headings: Heading[], offset: number): Group<T>[] {
  const groups: Group<T>[] = [];
  let start = 0;
  for (const [key, count] of headings) {
    const from = Math.max(start, offset),
      to = Math.min(start + count, offset + items.length);
    if (from < to) groups.push({ key, count, at: start, items: items.slice(from - offset, to - offset) });
    start += count;
  }
  return groups;
}

/** `2026-12` as people say it. */
export function monthName(key: string, language: string) {
  const [year, month] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(language, { year: 'numeric', month: 'long' }).format(
    new Date(year, month - 1, 1),
  );
}
/** The day of a moment in seconds, as people say it. */
export const dayName = (at: number, language: string) =>
  new Intl.DateTimeFormat(language, { year: 'numeric', month: 'long', day: 'numeric' }).format(at * 1000);
