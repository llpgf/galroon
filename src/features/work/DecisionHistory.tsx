import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';

/** Earlier saved states of an editor; choosing one only fills the draft, it still has to be reviewed and saved. */
export function DecisionHistory({
  items,
  more,
  busy,
  onUse,
  onMore,
}: {
  items: { revision: number; created?: number }[];
  more: boolean;
  busy: boolean;
  onUse: (revision: number) => void;
  onMore: () => void;
}) {
  const { t, i18n } = useTranslation();
  if (!items.length) return null;
  return (
    <details className="drawer-history">
      <summary>{t('relationHistory')}</summary>
      <ul className="change-rows">
        {items.map(item => (
          <li key={item.revision}>
            <span>
              {item.created
                ? new Date(item.created * 1000).toLocaleString(i18n.language, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })
                : '#' + item.revision}
            </span>
            <Button size="s" variant="quiet" disabled={busy} onClick={() => onUse(item.revision)}>
              {t('relationUseBefore')}
            </Button>
          </li>
        ))}
      </ul>
      {more && (
        <Button size="s" variant="link" disabled={busy} onClick={onMore}>
          {t('historyOlder')}
        </Button>
      )}
    </details>
  );
}
