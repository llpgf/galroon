import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api, type Work } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Notice, Skeleton } from '../../ui/Feedback';
import { Rail } from '../../ui/Rail';
import type { DiscoveryWork } from '../work/discovery';

export type Release = {
  release_id: string;
  vn_id: string;
  released: string;
  title: string;
  original_title: string;
  producers: string[];
  image: { url: string } | null;
  work_id?: string;
  status?: string;
};
/** The reference page's first paint for a release outside the collection; it then loads the full VNDB entry. */
export function releaseReference(release: Release): DiscoveryWork {
  const title = release.title || release.original_title;
  return {
    id: release.vn_id,
    title,
    alttitle: release.original_title && release.original_title !== title ? release.original_title : undefined,
    released: release.released,
    image: release.image ? { url: release.image.url } : undefined,
  };
}
type Calendar = {
  month: string;
  current_month: string;
  window: number;
  fetched_at: number;
  expires_at: number;
  releases: Release[];
};

/** Months as `year * 12 + month - 1`, the same arithmetic Core uses for its window. */
const index = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return y * 12 + m - 1;
};
const label = (value: number) => `${Math.floor(value / 12)}-${String((value % 12) + 1).padStart(2, '0')}`;
function localMonth() {
  const now = new Date();
  return label(now.getFullYear() * 12 + now.getMonth());
}

/**
 * Release calendar on the home page: VNDB releases for this month and six months either side.
 * Core caches each month for a week in a separate file; nothing here is added to the collection.
 */
export function ReleaseCalendar({
  safe,
  titleMode,
  onSelect,
  onReference,
}: {
  safe: boolean;
  titleMode: 'display' | 'original';
  onSelect: (w: Work) => void;
  onReference: (work: DiscoveryWork) => void;
}) {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState(localMonth);
  const [data, setData] = useState<Calendar | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  const seen = useRef(new Map<string, Calendar>());
  useEffect(() => {
    let live = true;
    const hit = seen.current.get(month);
    if (hit) {
      setData(hit);
      setError('');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    api<Calendar>('/release-calendar?' + new URLSearchParams({ month }))
      .then(result => {
        if (!live) return;
        seen.current.set(month, result);
        setData(result);
      })
      .catch(e => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [month]);

  // Core decides which month is "now" and how far the window reaches.
  const current = data?.current_month || localMonth(),
    reach = data?.window ?? 6;
  const offset = index(month) - index(current);
  const go = (step: number) => setMonth(label(index(month) + step));
  const releases = data?.month === month ? data.releases : [];
  const owned = releases.filter(r => r.work_id).length;
  const [year, monthNumber] = month.split('-').map(Number);
  const heading = new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'long' }).format(
    new Date(year, monthNumber - 1, 1),
  );
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: 'short' });
  const open = async (id: string) => {
    try {
      onSelect(await api<Work>(`/works/${encodeURIComponent(id)}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // Releases share a column per day, so the row reads as a timeline. Undated ones wait at the end.
  const days: { key: string; date: Date | null; releases: Release[] }[] = [];
  for (const release of [...releases].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))) {
    const exact = /^\d{4}-\d{2}-\d{2}$/.test(release.released),
      key = exact ? release.released : 'undated';
    const last = days.at(-1);
    if (last?.key === key) last.releases.push(release);
    else
      days.push({
        key,
        date: exact ? new Date(release.released + 'T00:00:00') : null,
        releases: [release],
      });
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const next = offset === 0 ? days.find(day => day.date && day.date >= today)?.key : undefined;

  return (
    <section className="home-section" aria-labelledby="home-calendar-title" aria-busy={loading}>
      <header>
        <h2 id="home-calendar-title">{t('homeCalendar')}</h2>
        <span className="home-section-fact" aria-live="polite" title={t('homeCalendarNote')}>
          {heading}
          {!loading &&
            !error &&
            ' · ' +
              (owned
                ? t('homeCalendarSummaryOwned', { count: releases.length, owned })
                : t('homeCalendarSummary', { count: releases.length }))}
        </span>
        <div className="home-section-tools">
          {offset !== 0 && (
            <Button variant="link" onClick={() => setMonth(current)}>
              {t('homeCalendarToday')}
            </Button>
          )}
          <IconButton label={t('homeCalendarPrevious')} disabled={offset <= -reach} onClick={() => go(-1)}>
            <ChevronLeft size={18} />
          </IconButton>
          <IconButton label={t('homeCalendarNext')} disabled={offset >= reach} onClick={() => go(1)}>
            <ChevronRight size={18} />
          </IconButton>
        </div>
      </header>
      {error ? (
        <Notice tone="warn">{t('homeCalendarError', { message: error })}</Notice>
      ) : loading ? (
        <div className="release-loading">
          <Skeleton className="skeleton-cover" count={8} />
        </div>
      ) : releases.length === 0 ? (
        <p className="hint">{t('homeCalendarNone')}</p>
      ) : (
        <Rail
          key={month}
          label={heading}
          className="release-rail"
          startAt={next ? `[data-day="${next}"]` : undefined}
        >
          {days.map(day => (
            <section
              key={day.key}
              className="release-day"
              data-day={day.key}
              data-past={(day.date && day.date < today) || undefined}
              data-next={day.key === next || undefined}
            >
              <h3>
                {day.date ? (
                  <>
                    <strong>{day.date.getDate()}</strong>
                    {weekday.format(day.date)}
                  </>
                ) : (
                  t('homeCalendarUndated')
                )}
              </h3>
              <ul>
                {day.releases.map(release => {
                  const title =
                    titleMode === 'original'
                      ? release.original_title || release.title
                      : release.title || release.original_title;
                  return (
                    <li key={release.vn_id}>
                      <button
                        type="button"
                        className="release"
                        data-owned={!!release.work_id || undefined}
                        onClick={() =>
                          release.work_id
                            ? void open(release.work_id)
                            : onReference(releaseReference(release))
                        }
                      >
                        <Cover
                          id={release.vn_id}
                          title={release.original_title || release.title}
                          studio={release.producers[0]}
                          source={release.image?.url}
                          hidden={safe}
                        />
                        <strong lang={titleLang(title)}>{title}</strong>
                        <small>
                          {release.work_id && (
                            <span className="release-owned">
                              {t(release.status === 'backlog' ? 'homeCalendarWanted' : 'homeCalendarOwned')}
                            </span>
                          )}
                          {release.producers.join('、')}
                        </small>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </Rail>
      )}
    </section>
  );
}
const sortKey = (release: Release) => (/^\d{4}-\d{2}-\d{2}$/.test(release.released) ? release.released : '~');
