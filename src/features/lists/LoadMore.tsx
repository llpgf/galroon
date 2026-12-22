import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';

/** Reads on when the end of a list comes near; the button is there for when it does not. */
export function LoadMore({
  shown,
  total,
  loading,
  onMore,
}: {
  shown: number;
  total: number;
  loading: boolean;
  onMore: () => void;
}) {
  const { t } = useTranslation();
  const end = useRef<HTMLDivElement>(null),
    latest = useRef(onMore);
  latest.current = onMore;
  useEffect(() => {
    if (loading || !end.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) latest.current();
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [loading, shown]);
  return (
    <div ref={end} className="list-more">
      <Button variant="quiet" loading={loading} onClick={onMore}>
        {t('loadMoreWorks', { shown, total })}
      </Button>
    </div>
  );
}
