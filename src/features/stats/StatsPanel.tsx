import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ChartColumn } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { coreText } from '../../core/coreText';
import { useCollectionPage, type CollectionQuery } from '../../core/useCollectionPage';
import { Button } from '../../ui/Button';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { PLAY_STATUSES, StatusLabel } from '../../ui/Status';
import { emptyFilters, type Filters } from '../library/library';

type TitleMode = 'display' | 'original';
type Open = (status?: string, filters?: Partial<Filters>) => void;
const STATUSES = [...PLAY_STATUSES, 'none'] as const;
const AVAILABILITY = ['available', 'offline', 'missing', 'unverified', 'no_resources', 'unknown'] as const;
type Row = { key: string; label: string; count: number; open: () => void };
type Column = { key: string; label: string; short: string; count: number; open?: () => void };

/** Facet options by their whole-collection counts, largest first. */
function ranked(
  options: { value: string; label: string }[] | undefined,
  counts: Record<string, number> | undefined,
  open: (value: string) => Row['open'],
  label = (s: string) => s,
): Row[] {
  return (options || [])
    .map(option => ({
      key: option.value,
      label: label(option.label),
      count: counts?.[option.value] || 0,
      open: open(option.value),
    }))
    .filter(row => row.count)
    .sort((a, b) => b.count - a.count);
}

/**
 * Statistics: the composition of the whole collection. Every number comes from the collection page's metadata,
 * so it matches what the collection shows, and everything that can be filtered opens the collection filtered.
 */
export function StatsPanel({
  generation,
  titleMode,
  onCollection,
}: {
  generation: number;
  titleMode: TitleMode;
  onCollection: Open;
}) {
  const { t, i18n } = useTranslation();
  const request: CollectionQuery = {
    filters: emptyFilters,
    query: '',
    status: 'all',
    sort: 'added',
    titleMode,
    locale: i18n.language,
  };
  const page = useCollectionPage(request, generation, 60, false, true);
  const { data } = page;
  const total = data?.total ?? 0;
  const pct = (count: number) =>
    new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(total ? count / total : 0);
  const languageName = useMemo(() => {
    const names = new Intl.DisplayNames([i18n.language], { type: 'language' });
    return (code: string) => {
      try {
        return names.of(code) || code;
      } catch {
        return code;
      }
    };
  }, [i18n.language]);

  const view = useMemo(() => {
    if (!data) return null;
    const byYear = new Map(
      (data.options.year || [])
        .map(option => ({ value: option.value, year: Number(option.label) }))
        .filter(({ value, year }) => Number.isFinite(year) && data.year_counts?.[value])
        .map(({ value, year }) => [year, { value, count: data.year_counts![value] }]),
    );
    const years: Column[] = [];
    if (byYear.size)
      for (let year = Math.min(...byYear.keys()); year <= Math.max(...byYear.keys()); year++) {
        const entry = byYear.get(year);
        years.push({
          key: String(year),
          label: t('statsYearBar', { year, count: entry?.count || 0 }),
          short: String(year),
          count: entry?.count || 0,
          open: entry && (() => onCollection(undefined, { year: entry.value })),
        });
      }
    const scores = Array.from({ length: 10 }, (_, i) => ({
      score: i + 1,
      count: data.rating_counts?.[String(i + 1)] || 0,
    }));
    const rated = scores.reduce((sum, r) => sum + r.count, 0);
    return {
      statuses: STATUSES.map(key => ({ key, count: data.status_counts[key] || 0 })),
      availability: AVAILABILITY.map(key => ({
        key,
        label: t('availability_' + key),
        count: data.availability_counts?.[key] || 0,
        open: () => onCollection(undefined, { availability: key }),
      })).filter(row => row.count),
      years,
      ratings: scores.map(({ score, count }) => ({
        key: String(score),
        label: t('statsRatingBar', { score, count }),
        short: String(score),
        count,
      })) as Column[],
      rated,
      average: rated ? scores.reduce((sum, r) => sum + r.score * r.count, 0) / rated : 0,
      studios: ranked(
        data.options.studio,
        data.studio_counts,
        value => () => onCollection(undefined, { studio: value }),
      ),
      tags: ranked(
        data.options.tag,
        data.tag_counts,
        value => () => onCollection(undefined, { tags: [value] }),
      ),
      languages: ranked(
        data.options.language,
        data.language_counts,
        value => () => onCollection(undefined, { language: value }),
        languageName,
      ),
    };
  }, [data, t, onCollection, languageName]);

  if (page.error && !data)
    return (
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
    );
  if (!view || !data) return <Skeleton className="skeleton-panel stats-loading" count={4} />;
  if (!total)
    return (
      <EmptyState icon={<ChartColumn size={28} />} title={t('statsEmptyTitle')}>
        {t('statsEmpty')}
      </EmptyState>
    );
  const available = data.availability_counts?.available || 0,
    completed = data.status_counts.completed || 0,
    favorites = data.favorite_count || 0;
  return (
    <div className="stats">
      <ul className="stats-figures">
        <Figure label={t('statsWorks')} value={total} note={t('statsAllWorks')} open={() => onCollection()} />
        <Figure
          label={t('statsReady')}
          value={available}
          note={t('statsShare', { pct: pct(available) })}
          open={() => onCollection(undefined, { availability: 'available' })}
        />
        <Figure
          label={t('completed')}
          value={completed}
          note={t('statsShare', { pct: pct(completed) })}
          open={() => onCollection('completed')}
        />
        <Figure
          label={t('favorite')}
          value={favorites}
          note={t('statsShare', { pct: pct(favorites) })}
          open={() => onCollection('favorite')}
        />
        <Figure
          label={t('statsAverage')}
          value={view.rated ? view.average.toFixed(1) : '—'}
          note={view.rated ? t('statsRated', { count: view.rated }) : t('statsUnrated')}
        />
      </ul>

      <Section id="stats-status" title={t('statsStatus')}>
        <div className="stats-split" aria-hidden="true">
          {view.statuses
            .filter(row => row.count)
            .map(row => (
              <span key={row.key} data-status={row.key} style={{ flexGrow: row.count }} />
            ))}
        </div>
        <ul className="stats-legend">
          {view.statuses.map(row => (
            <li key={row.key}>
              <button type="button" onClick={() => onCollection(row.key)}>
                <StatusLabel status={row.key} />
                <strong>{row.count}</strong>
                <small>{pct(row.count)}</small>
              </button>
            </li>
          ))}
        </ul>
      </Section>

      <div className="stats-wide">
        {view.years.length > 0 && (
          <Section id="stats-years" title={t('statsYears')}>
            <Columns columns={view.years} every={view.years.length > 14 ? 5 : 1} />
          </Section>
        )}
        <Section id="stats-ratings" title={t('statsRatings')}>
          {view.rated ? (
            <Columns columns={view.ratings} every={1} />
          ) : (
            <p className="hint">{t('statsNoRatings')}</p>
          )}
        </Section>
      </div>

      <div className="stats-ranks">
        <Section id="stats-studios" title={t('statsStudios')}>
          <Bars rows={view.studios} numbered />
        </Section>
        <Section id="stats-tags" title={t('statsTags')}>
          <Bars rows={view.tags} numbered />
        </Section>
        <div className="stats-stack">
          <Section id="stats-availability" title={t('statsAvailability')} hint={t('statsAvailabilityHint')}>
            <Bars rows={view.availability} of={total} />
          </Section>
          <Section id="stats-languages" title={t('statsLanguages')} hint={t('statsLanguagesHint')}>
            {view.languages.length ? (
              <Bars rows={view.languages} of={total} />
            ) : (
              <p className="hint">{t('statsNoLanguages')}</p>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

function Figure({
  label,
  value,
  note,
  open,
}: {
  label: string;
  value: number | string;
  note: string;
  open?: () => void;
}) {
  const { i18n } = useTranslation();
  const body = (
    <>
      <span>{label}</span>
      <strong>{typeof value === 'number' ? value.toLocaleString(i18n.language) : value}</strong>
      <small>{note}</small>
    </>
  );
  return (
    <li>
      {open ? (
        <button type="button" className="stats-figure" onClick={open}>
          {body}
        </button>
      ) : (
        <div className="stats-figure">{body}</div>
      )}
    </li>
  );
}

function Section({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="stats-section" aria-labelledby={id}>
      <h2 id={id} title={hint}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A histogram: every bar carries its value, and the axis names as many steps as fit. */
function Columns({ columns, every }: { columns: Column[]; every: number }) {
  const top = Math.max(1, ...columns.map(column => column.count));
  return (
    <ol className="stats-columns" data-many={columns.length > 24 || undefined}>
      {columns.map((column, index) => {
        const named = every === 1 || Number(column.short) % every === 0;
        const body = (
          <>
            <span className="stats-value" aria-hidden="true">
              {column.count || ''}
            </span>
            <span
              className="stats-column-bar"
              data-empty={!column.count || undefined}
              style={{ '--share': column.count / top } as CSSProperties}
            />
            <span
              className="stats-tick"
              data-named={named || undefined}
              data-end={index === 0 || index === columns.length - 1 || undefined}
              aria-hidden="true"
            >
              {column.short}
            </span>
          </>
        );
        return (
          <li key={column.key}>
            {column.open ? (
              <button type="button" title={column.label} aria-label={column.label} onClick={column.open}>
                {body}
              </button>
            ) : (
              <span className="stats-column" title={column.label}>
                <span className="visually-hidden">{column.label}</span>
                {body}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const FIRST = 10,
  MOST = 40;
function Bars({ rows, of, numbered }: { rows: Row[]; of?: number; numbered?: boolean }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const top = of || rows[0]?.count || 1,
    shown = rows.slice(0, all ? MOST : FIRST);
  return (
    <>
      <ol className="stats-bars" data-numbered={numbered || undefined}>
        {shown.map((row, index) => (
          <li key={row.key}>
            <button type="button" onClick={row.open}>
              {numbered && <span className="stats-rank">{index + 1}</span>}
              <span className="stats-label" title={row.label}>
                {row.label}
              </span>
              <span className="stats-meter" aria-hidden="true">
                <span style={{ width: Math.min(100, (row.count / top) * 100) + '%' }} />
              </span>
              <span className="stats-count">{row.count.toLocaleString(i18n.language)}</span>
            </button>
          </li>
        ))}
      </ol>
      {rows.length > FIRST && (
        <Button variant="link" size="s" className="stats-more" onClick={() => setAll(!all)}>
          {all ? t('statsFewer') : t('statsMore', { count: Math.min(rows.length, MOST) })}
        </Button>
      )}
    </>
  );
}
