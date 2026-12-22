import { useTranslation } from 'react-i18next';

export const PLAY_STATUSES = ['playing', 'backlog', 'completed', 'on_hold', 'dropped'] as const;
export type PlayStatus = (typeof PLAY_STATUSES)[number];
export const ALL_STATUSES = ['none', ...PLAY_STATUSES] as const;
/** Play status as a coloured dot plus words; colour is never the only signal. */
export function StatusLabel({ status, quiet }: { status: string; quiet?: boolean }) {
  const { t } = useTranslation();
  if (status === 'none' && quiet) return null;
  return (
    <span className="status-label" data-status={status}>
      <i aria-hidden="true" />
      {t(status)}
    </span>
  );
}
