import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';

export type Conflict = { field: string; mine: unknown; provider: unknown };
const shown = (value: unknown) => (Array.isArray(value) ? value.join(', ') : String(value ?? ''));

/** After a refresh: the fields where VNDB and your own edit disagree, settled one by one. */
export function RefreshConflicts({
  items,
  busy,
  onResolve,
}: {
  items: Conflict[];
  busy: boolean;
  onResolve: (item: Conflict, useProvider: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="conflicts" aria-label={t('refreshConflicts')}>
      <h2>{t('refreshConflicts')}</h2>
      <ul>
        {items.map(item => (
          <li key={item.field}>
            <strong>{t('field_' + item.field)}</strong>
            <dl>
              <div>
                <dt>{t('conflictMine')}</dt>
                <dd>{shown(item.mine) || t('metadataNothing')}</dd>
              </div>
              <div>
                <dt>{t('conflictProvider')}</dt>
                <dd>{shown(item.provider) || t('metadataNothing')}</dd>
              </div>
            </dl>
            <Button size="s" disabled={busy} onClick={() => onResolve(item, false)}>
              {t('keepMine')}
            </Button>
            <Button size="s" disabled={busy} onClick={() => onResolve(item, true)}>
              {t('useProvider')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
