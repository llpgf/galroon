import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconButton } from './Button';
import { SearchPill } from './SearchPill';

/**
 * The one bar at the top of every page: where you are, what you can do here, and search.
 * It is part of the page (not a header above a second heading), so content starts right below it.
 */
export function PageBar({
  title,
  detail,
  onBack,
  backLabel,
  actions,
  children,
  overlay,
  crumb,
}: {
  title: ReactNode;
  /** A short fact beside the title, such as a count. */
  detail?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  actions?: ReactNode;
  /** Replaces the search pill, for pages with their own filter box. */
  children?: ReactNode;
  /** Sits on top of artwork and only gains a background once content scrolls under it. */
  overlay?: boolean;
  /** The page has its own heading; the bar only names where it belongs. */
  crumb?: boolean;
}) {
  const { t } = useTranslation();
  const sentinel = useRef<HTMLSpanElement>(null),
    [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!sentinel.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting));
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <span ref={sentinel} className="page-bar-sentinel" aria-hidden="true" />
      <header className={`page-bar${overlay ? ' overlay' : ''}`} data-stuck={stuck || undefined}>
        {onBack && (
          <IconButton label={backLabel || t('back')} onClick={onBack}>
            <ArrowLeft size={18} />
          </IconButton>
        )}
        {crumb ? <span className="page-crumb">{title}</span> : <h1 tabIndex={-1}>{title}</h1>}
        {detail !== undefined && <span className="page-detail">{detail}</span>}
        <div className="page-bar-space">{children ?? <SearchPill />}</div>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
    </>
  );
}
