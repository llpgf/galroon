import { useState, useEffect, useRef, type ReactNode } from 'react';
import { useArtwork } from '../../core/useArtwork';
import { BookOpen } from 'lucide-react';
import { initials, imageAllowed, type Artwork } from './exploration';

function useAllowedArtwork(image: Artwork | undefined, hidden: boolean) {
  const target = useRef<HTMLSpanElement>(null),
    url = useArtwork(imageAllowed(image, hidden) ? image?.url : undefined, target);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return { target, url: url && !failed ? url : undefined, fail: () => setFailed(true) };
}
/** A character in the same 5:7 frame as a cover; without a picture, the initials stand in. */
export function Portrait({ name, image, hidden }: { name: string; image?: Artwork; hidden: boolean }) {
  const { target, url, fail } = useAllowedArtwork(image, hidden);
  return (
    <span ref={target} className="portrait" aria-hidden="true">
      {url ? <img src={url} alt="" loading="lazy" onError={fail} /> : <b>{initials(name)}</b>}
    </span>
  );
}
export function Avatar({ name, image, hidden = false }: { name: string; image?: Artwork; hidden?: boolean }) {
  const { target, url, fail } = useAllowedArtwork(image, hidden);
  return (
    <span ref={target} className="person-avatar" aria-hidden="true">
      {url ? <img src={url} alt="" onError={fail} /> : initials(name)}
    </span>
  );
}
export function Picture({
  image,
  hidden,
  name,
  className = '',
  fallback,
}: {
  image?: Artwork;
  hidden: boolean;
  name: string;
  className?: string;
  fallback?: ReactNode;
}) {
  const { target, url, fail } = useAllowedArtwork(image, hidden);
  return (
    <span ref={target} className={'explore-art ' + className}>
      {url ? (
        <img src={url} alt="" loading="lazy" onError={fail} />
      ) : (
        (fallback ?? (
          <span aria-hidden="true" title={name}>
            <BookOpen size={40} strokeWidth={1} />
          </span>
        ))
      )}
    </span>
  );
}
