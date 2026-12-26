import type { TFunction } from 'i18next';
import { api } from '../../core/api';
import { entryKey, resolveKeys, type ListEntry, type ManualList } from './lists';
import type { SmartResult } from './smartLists';
import type { Row } from './listView';

type Line = Row & { key: string };
/** One field: quoted when it has to be, and never something a spreadsheet would run as a formula. */
export function csvField(value: string | number | null | undefined) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
/** The table, starting with the mark that tells Excel it is UTF-8. */
export const csvOf = (rows: (string | number | null | undefined)[][]) =>
  '\ufeff' + rows.map(row => row.map(csvField).join(',') + '\r\n').join('');
/** A list's name as a file name every system takes. */
export function fileNameOf(name: string) {
  const kept = [...name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')].slice(0, 80).join('');
  return (kept.replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '') || 'galroon-list') + '.csv';
}
export function csvLines(lines: Line[], smart: boolean, t: TFunction) {
  const day = (seconds?: number) => {
    if (!seconds) return '';
    const date = new Date(seconds * 1000),
      two = (part: number) => String(part).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  };
  const own = smart ? [] : [t('listColumn_added'), t('listEntryNotes')];
  return [
    [
      t('listPlace'),
      t('listColumn_title'),
      t('field_original_title'),
      t('listColumn_status'),
      t('listColumn_studio'),
      t('field_released'),
      t('listColumn_rating'),
      ...own,
      'VNDB',
    ],
    ...lines.map(({ position, title, work, key, notes, added }) => [
      position,
      work?.title || title,
      work?.original_title,
      t(work ? work.status : key.startsWith('vndb:') ? 'listState_external' : 'listState_missing'),
      work?.developer,
      work?.released,
      work?.personal_rating ? (work.personal_rating / 10).toFixed(1) : '',
      ...(smart ? [] : [day(added), notes]),
      work?.vndb_id || (key.startsWith('vndb:') ? key.slice(5) : ''),
    ]),
  ];
}

/** Everything on the list as Core has it now, however much of it the page has read. */
async function everyLine(id: string, smart: boolean, signal: AbortSignal): Promise<Line[]> {
  const path = `/${smart ? 'smart-lists' : 'lists'}/${encodeURIComponent(id)}`;
  const line = (key: string, title: string, index: number, entry?: ListEntry): Line => ({
    id: entry?.id || key,
    key,
    title: entry?.current_title || title,
    position: index + 1,
    notes: entry?.notes || '',
    added: entry?.added,
  });
  const lines: Line[] = [];
  if (smart) {
    let page = await api<SmartResult>(path + '/results');
    for (;;) {
      for (const entry of page.entries) lines.push(line(entry.work_key, entry.title, lines.length));
      if (page.next_after == null) break;
      page = await api<SmartResult>(
        `${path}/results?snapshot=${encodeURIComponent(page.snapshot!)}&after=${page.next_after}`,
      );
    }
  } else {
    let page = await api<ManualList>(path);
    for (;;) {
      for (const entry of page.entries) lines.push(line(entryKey(entry), entry.title, lines.length, entry));
      if (page.next_after === null) break;
      page = await api<ManualList>(`${path}?revision=${page.revision}&after=${page.next_after}`);
    }
  }
  const works = new Map(
    await resolveKeys(
      lines.map(({ key }) => key),
      signal,
    ),
  );
  return lines.map(row => ({ ...row, work: works.get(row.key) }));
}
/** Saves the list as a table for a spreadsheet; resolves to the name of the file. */
export async function exportList(list: { id: string; name: string }, smart: boolean, t: TFunction) {
  const lines = await everyLine(list.id, smart, new AbortController().signal);
  const url = URL.createObjectURL(
    new Blob([csvOf(csvLines(lines, smart, t))], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = fileNameOf(list.name);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return link.download;
}
