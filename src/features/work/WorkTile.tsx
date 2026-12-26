import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Cover, titleLang } from '../../ui/Cover';
import type { Artwork } from './exploration';
import { imageAllowed } from './exploration';
import type { Work } from '../../core/api';

/**
 * A work met while exploring: its cover, marked when it is already in the collection, and its title. As a row, the
 * text stands beside a small cover, for the few works where how they belong here matters more than how they look.
 */
export function WorkTile({
  id,
  title,
  studio,
  image,
  owned,
  hidden,
  row,
  label,
  facts,
  onOpen,
  children,
}: {
  id: string;
  title: string;
  studio?: string;
  image?: Artwork;
  /** The work in the collection, once that is known. */
  owned?: Work;
  hidden: boolean;
  row?: boolean;
  /** What the work is to the one it was met on, above its title. */
  label?: ReactNode;
  facts?: ReactNode;
  onOpen: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <li className="work-tile" data-owned={!!owned || undefined} data-row={row || undefined}>
      <button type="button" className="work-tile-open" onClick={onOpen}>
        <span className="work-tile-cover">
          <Cover
            id={owned?.id || id}
            title={owned?.original_title || title}
            studio={studio}
            source={owned ? owned.cover : imageAllowed(image, hidden) ? image?.url : undefined}
            hidden={hidden}
          />
          {owned && !row && <Owned />}
        </span>
        <span className="work-tile-name">
          {label && <small>{label}</small>}
          <strong lang={titleLang(title)}>{title}</strong>
        </span>
      </button>
      {(facts || (owned && row)) && (
        <p className="work-tile-facts">
          {owned && row && (
            <span className="work-tile-owned">
              <Check size={13} aria-hidden="true" />
              {t('tileOwned')}
            </span>
          )}
          {facts}
        </p>
      )}
      {children}
    </li>
  );
}

/** The mark on a cover that is already in the collection. */
export function Owned() {
  const { t } = useTranslation();
  return (
    <span className="work-tile-owned owned-mark" title={t('tileOwned')}>
      <Check size={12} strokeWidth={3} aria-hidden="true" />
      <span className="visually-hidden">{t('tileOwned')}</span>
    </span>
  );
}
