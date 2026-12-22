import { useTranslation } from 'react-i18next';
import { Cover, titleLang } from '../../ui/Cover';

/** A work that is on a list but not in the collection. It opens its VNDB entry, when there is one. */
export function ReferenceCard({
  id,
  title,
  gone,
  onOpen,
}: {
  id: string;
  title: string;
  /** The work it pointed to was removed; only its title is left. */
  gone?: boolean;
  onOpen?: () => void;
}) {
  const { t } = useTranslation();
  const face = <Cover id={id} title={title} />;
  return (
    <article className="work-card reference-card">
      <div className="work-card-art">
        {onOpen ? (
          <button
            type="button"
            className="work-card-open"
            aria-label={t('openWorkNamed', { name: title })}
            onClick={onOpen}
          >
            {face}
          </button>
        ) : (
          face
        )}
      </div>
      <div className="work-card-text">
        <h3 lang={titleLang(title)}>{title}</h3>
        <p className="work-card-facts">{t(gone ? 'listState_missing' : 'listState_external')}</p>
      </div>
    </article>
  );
}
