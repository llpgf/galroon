import { useRef, useState, useEffect, type ReactNode } from 'react';
import { useArtworkState } from '../core/useArtwork';
export function CachedImage({ source, fallback }: { source: string; fallback?: ReactNode }) {
  const target = useRef<HTMLImageElement>(null),
    { url, broken } = useArtworkState(source, target);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  // An object URL released before this <img> read it fails here; load the cover again once before giving up.
  return (
    <>
      <img
        ref={target}
        src={failed ? undefined : url}
        alt=""
        style={{ opacity: url && !failed ? 1 : 0 }}
        onError={() => {
          if (!broken()) setFailed(true);
        }}
      />
      {(!url || failed) && fallback}
    </>
  );
}
