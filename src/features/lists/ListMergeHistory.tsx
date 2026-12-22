import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';

export type ListVariant = {
  title: string;
  notes: string;
  preferred_release_id?: string | null;
  added?: number;
};
/** What each entry said before its works were merged, so nothing written there is lost. */
export function ListMergeHistory({
  variants = [],
  editionName,
  busy = false,
  onNotes,
  onEdition,
}: {
  variants?: (ListVariant | null)[];
  editionName: (id: string) => string;
  busy?: boolean;
  onNotes?: (s: string) => void;
  onEdition?: (s: string) => void;
}) {
  const { t } = useTranslation();
  const kept = variants.filter(variant => variant !== null);
  if (!kept.length) return null;
  return (
    <details className="merge-history" open>
      <summary>{t('listMergeHistory', { count: kept.length })}</summary>
      <ul>
        {kept.map((variant, index) => (
          <li key={index}>
            <strong>{variant.title}</strong>
            <p>{variant.notes || t('listNoNotes')}</p>
            {variant.preferred_release_id && (
              <small>{t('listEditionNamed', { name: editionName(variant.preferred_release_id) })}</small>
            )}
            {onNotes && onEdition && (
              <div className="row">
                <Button size="s" disabled={busy || !variant.notes} onClick={() => onNotes(variant.notes)}>
                  {t('listUseNotes')}
                </Button>
                <Button
                  size="s"
                  variant="quiet"
                  disabled={busy}
                  onClick={() => onEdition(variant.preferred_release_id || '')}
                >
                  {t(variant.preferred_release_id ? 'listUseEdition' : 'listUseNoEdition')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
