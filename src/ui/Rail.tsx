import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconButton } from './Button';

/**
 * A row that scrolls sideways. Touch and trackpads just scroll it; the arrows are there for a plain mouse wheel
 * and appear only while there is more to see in their direction.
 */
export function Rail({
  label,
  className = '',
  startAt,
  children,
}: {
  label: string;
  className?: string;
  /** Selector of the item to bring to the left edge when the row first fills or this value changes. */
  startAt?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const track = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const node = track.current;
    if (!node) return;
    const left = node.scrollLeft > 4,
      right = node.scrollLeft + node.clientWidth < node.scrollWidth - 4;
    setMore(old => (old.left === left && old.right === right ? old : { left, right }));
  }, []);
  useEffect(() => {
    const node = track.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [measure]);
  // Before the row is painted, or it would show its beginning first and then jump.
  useLayoutEffect(() => {
    const node = track.current;
    if (!node) return;
    const first = startAt ? node.querySelector<HTMLElement>(startAt) : null;
    node.scrollLeft = first ? first.offsetLeft - node.offsetLeft : 0;
    measure();
  }, [startAt, measure]);
  useEffect(measure);
  const page = (direction: 1 | -1) =>
    track.current?.scrollBy({
      left: direction * track.current.clientWidth * 0.85,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  return (
    <div className={'rail ' + className}>
      <div ref={track} className="rail-track" role="group" aria-label={label} onScroll={measure}>
        {children}
      </div>
      {more.left && (
        <IconButton className="rail-arrow left" label={t('railBack')} tabIndex={-1} onClick={() => page(-1)}>
          <ChevronLeft size={20} />
        </IconButton>
      )}
      {more.right && (
        <IconButton
          className="rail-arrow right"
          label={t('railForward')}
          tabIndex={-1}
          onClick={() => page(1)}
        >
          <ChevronRight size={20} />
        </IconButton>
      )}
    </div>
  );
}
