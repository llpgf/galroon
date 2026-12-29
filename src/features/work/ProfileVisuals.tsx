import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useVisibility } from '../../ui/display';
import { useArtworkState } from '../../core/useArtwork';
import { UserRound } from 'lucide-react';
import { fitPicture } from '../../ui/picture';
import { initials, imageAllowed, type Artwork } from './exploration';

function useAllowedArtwork(image: Artwork | undefined, hidden: boolean) {
  const target = useRef<HTMLSpanElement>(null);
  const { t } = useTranslation();
  const { hideRated } = useVisibility();
  const source = imageAllowed(image, hidden, hideRated) ? image?.url : undefined;
  const { url, failed, broken } = useArtworkState(source, target);
  const title = hidden
    ? t('safeMode')
    : failed
      ? t('artFailed')
      : source
        ? undefined
        : image?.url
          ? t('artRated')
          : t('artAbsent');
  return { target, url, fail: broken, title };
}
/** A character in the same 5:7 frame as a cover; without a picture, an outline stands in. */
export function Portrait({ image, hidden }: { image?: Artwork; hidden: boolean }) {
  const { target, url, fail, title } = useAllowedArtwork(image, hidden);
  return (
    <span ref={target} title={title} className="portrait" aria-hidden="true">
      {url ? (
        <img src={url} alt="" loading="lazy" onLoad={fitPicture} onError={fail} />
      ) : (
        <UserRound strokeWidth={1.25} />
      )}
    </span>
  );
}
export function Avatar({ name, image, hidden = false }: { name: string; image?: Artwork; hidden?: boolean }) {
  const { target, url, fail, title } = useAllowedArtwork(image, hidden);
  return (
    <span ref={target} title={title} className="person-avatar" aria-hidden="true">
      {url ? <img src={url} alt="" onLoad={fitPicture} onError={fail} /> : initials(name)}
    </span>
  );
}
