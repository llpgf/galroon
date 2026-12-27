import { useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Segmented } from '../../ui/Segmented';
import { StatusLabel } from '../../ui/Status';
import { useBoard } from './board';
import { Section, Tip } from './parts';
import { peakMonth, yearColumns, type Statistics } from './statistics';

/** In this order neighbours stay apart for people who see fewer colours as well. */
export const STACK = ['completed', 'playing', 'on_hold', 'backlog', 'dropped', 'none'] as const;
const MONTHS = Array.from({ length: 12 }, (_, month) => month);
/** How dark a cell is. A single work has to be seen, and one crowded month must not wash out the others. */
const shade = (part: number) => (part ? 0.16 + 0.84 * Math.sqrt(part) : 0);

/** When the works came out: a column for each year, and under it the months of that year. */
export function Timeline({ data }: { data: Statistics }) {
  const { t } = useTranslation();
  const board = useBoard(),
    { view, change, amount, of, show, month, at } = board;
  const columns = useMemo(() => yearColumns(data.years), [data.years]);
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{
    year: number;
    month?: number;
    x: number;
    y: number;
    width: number;
  } | null>(null);
  const picked = board.chosen('year');
  const top = Math.max(1, ...columns.map(({ row }) => of(row)));
  const detailed = data.years.rows.some(row => row.months.length);
  const peak = useMemo(() => peakMonth(data.years.rows, at), [data.years.rows, at]);
  const most = Math.max(1, ...data.years.rows.flatMap(row => row.months.map(pair => pair[at])));
  const stacked = view.stacked && detailed;

  const point = (column: HTMLElement, year: number, month?: number) => {
    const outer = box.current?.getBoundingClientRect(),
      bar = (
        month === undefined ? column.querySelector('.stats-column-bar') : column
      )?.getBoundingClientRect();
    if (!outer || !bar) return;
    setTip({
      year,
      month,
      x: bar.left + bar.width / 2 - outer.left,
      y: bar.top - outer.top - (month === undefined ? 24 : 8),
      width: outer.width,
    });
  };
  const over = (event: PointerEvent<HTMLElement>, year: number) => {
    const cell = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-month]') : null;
    if (cell) point(cell, year, Number(cell.dataset.month));
    else point(event.currentTarget, year);
  };
  if (!columns.length) return null;
  const told = tip && columns.find(({ year }) => year === tip.year);
  return (
    <Section
      id="stats-years"
      title={t('statsYears')}
      tools={
        <>
          {peak && (
            <p className="stats-note">
              {t('statsPeak', { month: month(peak.month), amount: show(peak.amount) })}
            </p>
          )}
          {detailed && (
            <Segmented
              label={t('statsColour')}
              value={view.stacked ? 'status' : 'total'}
              options={[
                { value: 'total', label: t('statsTotal') },
                { value: 'status', label: t('statsByStatus') },
              ]}
              onChange={value => change({ stacked: value === 'status' })}
            />
          )}
        </>
      }
    >
      <div ref={box} className="stats-timeline" data-detailed={detailed || undefined}>
        {detailed && (
          <ol className="stats-months" aria-hidden="true">
            {MONTHS.map(at => (
              <li key={at}>{at % 3 === 0 && month(at)}</li>
            ))}
          </ol>
        )}
        <ol
          className="stats-columns"
          data-many={columns.length > 24 || undefined}
          data-picked={picked ? '' : undefined}
          onPointerLeave={() => setTip(null)}
        >
          {columns.map(({ year, row }, index) => {
            const value = of(row);
            const body = (
              <>
                <span className="stats-plot">
                  <span className="stats-value" aria-hidden="true">
                    {value ? show(value) : ''}
                  </span>
                  <span
                    className="stats-column-bar"
                    data-empty={!value || undefined}
                    data-stacked={stacked || undefined}
                    style={{ '--share': value / top } as CSSProperties}
                  >
                    {stacked &&
                      STACK.map(status => {
                        const part = amount(row?.statuses[status]);
                        return part ? (
                          <span key={status} data-status={status} style={{ flexGrow: part }} />
                        ) : null;
                      })}
                  </span>
                </span>
                <span
                  className="stats-tick"
                  data-named={columns.length <= 14 || year % 5 === 0 || undefined}
                  data-end={index === 0 || index === columns.length - 1 || undefined}
                  aria-hidden="true"
                >
                  {year}
                </span>
                {detailed && (
                  <span className="stats-heat" aria-hidden="true">
                    {MONTHS.map(month => (
                      <i
                        key={month}
                        data-month={month}
                        style={{ '--shade': shade(amount(row?.months[month]) / most) } as CSSProperties}
                      />
                    ))}
                  </span>
                )}
              </>
            );
            const label = t('statsYearBar', { year, count: row?.count || 0 });
            return (
              <li key={year} style={{ '--at': index } as CSSProperties}>
                {row ? (
                  <button
                    type="button"
                    aria-label={label}
                    aria-pressed={board.countsOnly ? undefined : picked === row.value}
                    onPointerMove={event => over(event, year)}
                    onFocus={event =>
                      event.currentTarget.matches(':focus-visible') && point(event.currentTarget, year)
                    }
                    onBlur={() => setTip(null)}
                    onClick={() => board.pick({ facet: 'year', value: row.value, label: String(year) })}
                  >
                    {body}
                  </button>
                ) : (
                  <span className="stats-column" onPointerMove={() => setTip(null)}>
                    <span className="visually-hidden">{label}</span>
                    {body}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        {tip && told?.row && (
          <Tip {...tip}>
            <strong>
              {tip.month === undefined
                ? tip.year
                : t('statsMonthOf', { year: tip.year, month: month(tip.month) })}
              <span>{show(tip.month === undefined ? of(told.row) : amount(told.row.months[tip.month]))}</span>
            </strong>
            {tip.month === undefined &&
              STACK.filter(status => amount(told.row!.statuses[status])).map(status => (
                <span key={status}>
                  <StatusLabel status={status} />
                  <span>{show(amount(told.row!.statuses[status]))}</span>
                </span>
              ))}
          </Tip>
        )}
      </div>
      {data.years.undated.count > 0 && (
        <p className="hint stats-undated">{t('statsUndated', { count: data.years.undated.count })}</p>
      )}
    </Section>
  );
}
