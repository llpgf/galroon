import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { artworkBlob } from './api';
import {
  keptArtwork,
  keepArtwork,
  forgetArtwork,
  clientArtworkGeneration,
  subscribeClientArtwork,
} from './clientArtworkCache';
export { keptArtwork, keepArtwork } from './clientArtworkCache';
// Decoded covers outlive their card: a collection refresh remounts cards, and without this every
// remounted card waited to scroll near the viewport again before reloading its cover.
const loading = new Map<string, Promise<string>>();
function loadOnce(source: string): Promise<string> {
  const kept = keptArtwork(source);
  if (kept) return Promise.resolve(kept);
  const generation = clientArtworkGeneration(),
    key = JSON.stringify([generation, source]);
  let pending = loading.get(key);
  if (!pending) {
    pending = artworkBlob(source, new AbortController().signal)
      .then(blob => {
        if (generation !== clientArtworkGeneration()) throw new Error('Image cache cleared');
        const url = URL.createObjectURL(blob);
        keepArtwork(source, url, blob.size);
        return url;
      })
      .finally(() => loading.delete(key));
    loading.set(key, pending);
  }
  return pending;
}
/** Waits before asking Core again for a cover that failed, for example while Core was still downloading others. */
export const ARTWORK_RETRY_DELAYS = [1500, 5000, 15000];
/**
 * The cover's object URL, plus `broken()` for an <img> that could not show it. A failed download is retried a few
 * times with growing delays, and a broken object URL is dropped and loaded again once, so a cover that fails while
 * Core is busy on first open still appears without leaving the page.
 */
export function useArtworkState(source: string | undefined, target?: RefObject<Element | null>) {
  const generation = useSyncExternalStore(
    subscribeClientArtwork,
    clientArtworkGeneration,
    clientArtworkGeneration,
  );
  const [near, setNear] = useState(!target);
  useEffect(() => {
    if (!target?.current) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: '300px' },
    );
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [target]);
  const [image, setImage] = useState<{ source: string; url: string; generation: number } | null>(() => {
    const url = source ? keptArtwork(source) : undefined;
    return source && url ? { source, url, generation } : null;
  });
  // Attempts are counted per source, so a new cover starts with a full set of retries.
  const [attempt, setAttempt] = useState<{ source: string | undefined; failures: number; reloads: number }>({
    source,
    failures: 0,
    reloads: 0,
  });
  const [failed, setFailed] = useState<string>();
  const tries = attempt.source === source ? attempt : { source, failures: 0, reloads: 0 };
  useEffect(() => {
    if (!source) {
      setImage(null);
      return;
    }
    const cached = keptArtwork(source);
    if (cached) {
      setImage({ source, url: cached, generation });
      return;
    }
    setImage(null);
    if (!near && !loading.has(JSON.stringify([generation, source]))) return;
    let active = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    // A refresh can remount the card mid-download; finish into the shared cache so the remount shows it at once.
    void loadOnce(source)
      .then(url => {
        if (active) setImage({ source, url, generation });
      })
      .catch(() => {
        // Keep the placeholder meanwhile, and ask again a little later while this cover is still on screen.
        const delay = ARTWORK_RETRY_DELAYS[tries.failures];
        if (!active) return;
        if (delay === undefined) {
          setFailed(source);
          return;
        }
        timer = setTimeout(
          () => setAttempt({ source, failures: tries.failures + 1, reloads: tries.reloads }),
          delay,
        );
      });
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
    // `tries` changes only through `failures` and `reloads`, which are the dependencies.
  }, [source, near, generation, tries.failures, tries.reloads]);
  const url = image && image.source === source && image.generation === generation ? image.url : undefined;
  /** Returns true when the cover will be loaded again, false when the placeholder should stay. */
  const broken = () => {
    if (!source || !url) return false;
    if (tries.reloads >= 1) {
      setFailed(source);
      setImage(null);
      return false;
    }
    forgetArtwork(source, url);
    setImage(null);
    setAttempt({ source, failures: tries.failures, reloads: tries.reloads + 1 });
    return true;
  };
  return { url, broken, failed: !!source && !url && failed === source };
}
export function useArtwork(source: string | undefined, target?: RefObject<Element | null>) {
  return useArtworkState(source, target).url;
}
