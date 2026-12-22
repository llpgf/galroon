import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Cover, titleLang } from '../../ui/Cover';
import type { Artwork } from './exploration';
import { imageAllowed } from './exploration';
import type { Work } from '../../core/api';

/** A work met while exploring: its cover, its title, and whether it is already in the collection. */
export function WorkTile({
  id,
  title,
  studio,
  image,
  owned,
  hidden,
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
  facts?: ReactNode;
  onOpen: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <li className="work-tile" data-owned={!!owned || undefined}>
      <button type="button" className="work-tile-open" onClick={onOpen}>
        <Cover
          id={owned?.id || id}
          title={owned?.original_title || title}
          studio={studio}
          source={owned ? owned.cover : imageAllowed(image, hidden) ? image?.url : undefined}
          hidden={hidden}
        />
        <strong lang={titleLang(title)}>{title}</strong>
      </button>
      <p className="work-tile-facts">
        {owned && (
          <span className="work-tile-owned">
            <Check size={13} aria-hidden="true" />
            {t('tileOwned')}
          </span>
        )}
        {facts}
      </p>
      {children}
    </li>
  );
}
