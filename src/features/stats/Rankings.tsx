import { normalized } from '../library/library';
import { useMemo, useState, type CSSProperties } from 'react';
import { ArrowDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes } from '../../core/api';
import { Button } from '../../ui/Button';
import { useNames } from '../../ui/display';
import { useTerms } from '../../ui/terms';
import { useSettle } from '../../ui/motion';
import { useBoard } from './board';
import { Section } from './parts';
import {
  BOARDS,
  CRAFTS,
  SORTS,
  sorted,
  type Board,
  type Craft,
  type Sort,
  type Statistics,
  type Tally,
} from './statistics';

const FIRST = 12;
type Row = Tally & { original?: string; key: string; name: string; open: () => void; chosen?: boolean };
const isCraft = (board: Board): board is Craft => (CRAFTS as readonly string[]).includes(board);

/** Studios, tags, people and languages, in whatever order the person cares about. */
export function Rankings({ data }: { data: Statistics }) {
  const { t } = useTranslation();
  const board = useBoard(),
    { view, change, language, pick, onPerson } = board;
  const names = useNames();
  const terms = useTerms();
  const boards = BOARDS.filter(kind => !isCraft(kind) || data.people);
  const kind = boards.includes(view.board) ? view.board : 'studio';
  const sort = board.countsOnly ? 'count' : view.sort;
  const source = isCraft(kind)
    ? data.people![kind]
    : { studio: data.studios, tag: data.tags, language: data.languages }[kind];
  const chosen = isCraft(kind) ? undefined : board.chosen(kind);
  const [find, setFind] = useState('');
  const wanted = normalized(find);
  const rows = useMemo(() => {
    const list: Row[] = isCraft(kind)
      ? data.people![kind].rows.map(person => ({
          ...person,
          key: person.id,
          name: names.name(person),
          original: names.altName(person),
          open: () => onPerson(person),
        }))
      : { studio: data.studios, tag: data.tags, language: data.languages }[kind].rows.map(row => {
          const label =
            kind === 'language' ? language(row.label) : kind === 'tag' ? terms.tag(row.label) : row.label;
          return {
            ...row,
            key: row.value,
            name: label,
            original: row.label,
            open: () => pick({ facet: kind, value: row.value, label }),
            chosen: chosen === row.value,
          };
        });
    return sorted(
      wanted
        ? list.filter(
            row => normalized(row.name).includes(wanted) || normalized(row.original || '').includes(wanted),
          )
        : list,
      sort,
    );
  }, [data, kind, sort, names, terms, language, onPerson, pick, chosen, wanted]);
  const shown = view.all || wanted ? rows : rows.slice(0, FIRST);
  const body = useSettle<HTMLTableSectionElement>(kind + '|' + shown.map(row => row.key).join('|'));
  const columns = board.countsOnly ? (['count'] as Sort[]) : SORTS;
  return (
    <Section
      id="stats-rankings"
      title={t('statsRankings')}
      tools={
        // Where the table has no room for every column, this is the way to the others.
        !board.countsOnly && (
          <select
            className="stats-sort"
            aria-label={t('sortWorks')}
            value={sort}
            onChange={event => change({ sort: event.target.value as Sort })}
          >
            {SORTS.map(option => (
              <option key={option} value={option}>
                {t('statsSort_' + option)}
              </option>
            ))}
          </select>
        )
      }
    >
      <div className="stats-tabs" role="group" aria-labelledby="stats-rankings">
        {boards.map(option => (
          <button
            key={option}
            type="button"
            aria-pressed={option === kind}
            onClick={() => {
              setFind('');
              change({ board: option, all: false });
            }}
          >
            {t(isCraft(option) ? 'staff_' + option : 'statsBoard_' + option)}
          </button>
        ))}
      </div>
      <label className="find-field">
        <input
          type="search"
          aria-label={t('rankSearch')}
          placeholder={t('rankSearch')}
          value={find}
          onChange={e => setFind(e.target.value)}
        />
      </label>
      {isCraft(kind) && data.people!.pending && <p className="hint">{t('statsPeoplePending')}</p>}
      {!rows.length ? (
        !(isCraft(kind) && data.people!.pending) && (
          <p className="hint">{t(kind === 'language' ? 'statsNoLanguages' : 'statsNoRows')}</p>
        )
      ) : (
        <>
          <table className="stats-table" data-counts={board.countsOnly || undefined}>
            <thead>
              <tr>
                <th scope="col">{t('statsName')}</th>
                {columns.map(column => (
                  <th
                    key={column}
                    scope="col"
                    data-column={column}
                    data-sorted={column === sort || undefined}
                    aria-sort={column === sort ? 'descending' : undefined}
                  >
                    {board.countsOnly ? (
                      t('statsWorks')
                    ) : (
                      <button type="button" onClick={() => change({ sort: column })}>
                        <ArrowDown size={12} aria-hidden="true" />
                        {t('statsSort_' + column)}
                      </button>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody ref={body}>
              {shown.map((row, at) => (
                <Line key={kind + row.key} row={row} at={at} sort={sort} columns={columns} top={shown[0]} />
              ))}
            </tbody>
          </table>
          {!wanted && (rows.length > FIRST || source.total > rows.length) && (
            <div className="stats-more">
              {rows.length > FIRST && (
                <Button variant="link" size="s" onClick={() => change({ all: !view.all })}>
                  {view.all ? t('statsFewer') : t('statsMore', { count: rows.length })}
                </Button>
              )}
              {source.total > rows.length && (
                <span className="hint">{t('statsOf', { count: source.total })}</span>
              )}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function Line({
  row,
  at,
  sort,
  columns,
  top,
}: {
  row: Row;
  at: number;
  sort: Sort;
  columns: readonly Sort[];
  top: Row;
}) {
  const { number, score, hours, percent } = useBoard();
  const text: Record<Sort, string> = {
    count: number(row.count),
    completed: row.completed ? `${number(row.completed)} · ${percent(row.completed, row.count)}` : '—',
    bytes: row.bytes ? bytes(row.bytes) : '—',
    minutes: row.minutes ? hours(row.minutes) : '—',
    average: score(row.average),
    vndb: score(row.vndb),
    bangumi: score(row.bangumi),
  };
  const whole = sort === 'average' || sort === 'vndb' || sort === 'bangumi' ? 10 : top[sort];
  const share = whole ? (row[sort] || 0) / whole : 0;
  return (
    <tr data-chosen={row.chosen || undefined} style={{ '--at': at } as CSSProperties}>
      <th scope="row">
        <button type="button" aria-pressed={row.chosen} onClick={row.open}>
          <span className="stats-rank" aria-hidden="true">
            {at + 1}
          </span>
          <span className="stats-name" title={row.name}>
            {row.name}
          </span>
          <span className="stats-meter" aria-hidden="true">
            <span style={{ '--share': share } as CSSProperties} />
          </span>
        </button>
      </th>
      {columns.map(column => (
        <td key={column} data-column={column} data-sorted={column === sort || undefined}>
          {text[column]}
        </td>
      ))}
    </tr>
  );
}
