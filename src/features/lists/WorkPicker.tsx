import { useContext, useEffect, useRef, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Work } from '../../core/api';
import { coreText } from '../../core/coreText';
import { useCollectionPage } from '../../core/useCollectionPage';
import { Button } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Notice, Skeleton } from '../../ui/Feedback';
import { DisplayContext } from '../../ui/display';
import { emptyFilters, titleFor, type Filters } from '../library/library';
import { LoadMore } from './LoadMore';

/** Finds works in the collection by name and picks them one by one. */
export function WorkPicker({
  safe,
  picked,
  onPick,
  marks,
  filters = emptyFilters,
  excludeId,
  disabled,
  single,
  generation = 0,
  empty,
  onShown,
}: {
  safe: boolean;
  picked: (work: Work) => boolean;
  onPick: (work: Work) => void;
  /** A word beside works that can't be picked, such as "already in the list". */
  marks?: (work: Work) => string | undefined;
  filters?: Filters;
  excludeId?: string;
  disabled?: boolean;
  /** Only one work can be picked, so the mark is a dot rather than a tick. */
  single?: boolean;
  generation?: number;
  /** What to say when there is nothing without a search. */
  empty?: string;
  onShown?: (works: Work[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const { titles: titleMode } = useContext(DisplayContext);
  const [query, setQuery] = useState('');
  const page = useCollectionPage(
    { filters, query, status: 'all', sort: 'title', titleMode, locale: i18n.language },
    generation,
    60,
    true,
  );
  const works = (page.data?.items || []).filter(work => work.id !== excludeId);
  const shown = useRef(onShown);
  shown.current = onShown;
  const key = works.map(work => work.id).join();
  useEffect(() => shown.current?.(works), [key]);
  return (
    <div className="work-picker">
      <label className="find-field">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          aria-label={t('findWorks')}
          placeholder={t('findWorks')}
          value={query}
          disabled={disabled}
          onChange={e => setQuery(e.target.value)}
        />
      </label>
      {page.error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" onClick={page.reload}>
              {t('retry')}
            </Button>
          }
        >
          {coreText(t, page.error)}
        </Notice>
      )}
      {page.loading ? (
        <Skeleton className="skeleton-line" count={6} />
      ) : (
        !page.error && !works.length && <p className="hint">{!query && empty ? empty : t('noResults')}</p>
      )}
      <ul className="pick-list">
        {works.map(work => {
          const title = titleFor(work, titleMode),
            mark = marks?.(work);
          return (
            <li key={work.id}>
              <button
                type="button"
                className="pick-row"
                aria-pressed={picked(work)}
                disabled={disabled || mark !== undefined}
                onClick={() => onPick(work)}
              >
                <i className={single ? 'pick-mark round' : 'pick-mark'} aria-hidden="true">
                  {picked(work) && <Check size={12} strokeWidth={3} />}
                </i>
                <span className="pick-cover">
                  <Cover
                    id={work.id}
                    title={work.original_title || work.title}
                    source={work.cover}
                    hidden={safe}
                  />
                </span>
                <span className="pick-text">
                  <strong lang={titleLang(title)}>{title}</strong>
                  <small>{[work.developer, work.released?.slice(0, 4)].filter(Boolean).join(' · ')}</small>
                </span>
                {mark && <em>{mark}</em>}
              </button>
            </li>
          );
        })}
      </ul>
      {page.data?.next && (
        <LoadMore
          shown={page.data.items.length}
          total={page.data.filtered}
          loading={page.loadingMore}
          onMore={() => page.loadMore?.()}
        />
      )}
    </div>
  );
}
