/** Short, human timestamps for activity; the exact time stays in the tooltip. */
export function relativeTime(seconds: number, locale: string) {
  const diff = seconds - Date.now() / 1000,
    abs = Math.abs(diff);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (abs < 60) return format.format(0, 'second');
  if (abs < 3600) return format.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return format.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return format.format(Math.round(diff / 86400), 'day');
  return new Date(seconds * 1000).toLocaleDateString(locale);
}
