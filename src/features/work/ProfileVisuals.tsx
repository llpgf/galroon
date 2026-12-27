import { useState, useEffect, useRef } from 'react';
import { useArtwork } from '../../core/useArtwork';
import { UserRound } from 'lucide-react';
import { fitPicture } from '../../ui/picture';
import { initials, imageAllowed, type Artwork } from './exploration';

function useAllowedArtwork(image: Artwork | undefined, hidden: boolean) {
  const target = useRef<HTMLSpanElement>(null),
    url = useArtwork(imageAllowed(image, hidden) ? image?.url : undefined, target);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return { target, url: url && !failed ? url : undefined, fail: () => setFailed(true) };
}
/** A character in the same 5:7 frame as a cover; without a picture, an outline stands in. */
export function Portrait({ image, hidden }: { image?: Artwork; hidden: boolean }) {
  const { target, url, fail } = useAllowedArtwork(image, hidden);
  return (
    <span ref={target} className="portrait" aria-hidden="true">
      {url ? (
        <img src={url} alt="" loading="lazy" onLoad={fitPicture} onError={fail} />
      ) : (
        <UserRound strokeWidth={1.25} />
      )}
    </span>
  );
}
export function Avatar({ name, image, hidden = false }: { name: string; image?: Artwork; hidden?: boolean }) {
  const { target, url, fail } = useAllowedArtwork(image, hidden);
  return (
    <span ref={target} className="person-avatar" aria-hidden="true">
      {url ? <img src={url} alt="" onLoad={fitPicture} onError={fail} /> : initials(name)}
    </span>
  );
}
