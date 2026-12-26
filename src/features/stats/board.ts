import { createContext, useContext, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { bytes, type Work } from '../../core/api';
import { chosen, type Choice, type Facet, type Measure, type Pair, type View } from './statistics';

/** What every chart of the page needs: how to write an amount, and what a click means. */
export type Board = {
  view: View;
  change: (change: Partial<View>) => void;
  /** A click on a chart: narrows the page, or on an older Core opens the works right away. */
  pick: (choice: Choice) => void;
  /** An older Core knows how many works there are, and nothing more. */
  countsOnly: boolean;
  titleMode: 'display' | 'original';
  safe: boolean;
  canWrite: boolean;
  onWork: (work: Work) => void;
  onWorkId: (id: string) => void;
  onPerson: (person: { id: string; name: string; original: string | null }) => void;
};
export const BoardContext = createContext<Board | null>(null);
export function useBoard() {
  const board = useContext(BoardContext);
  if (!board) throw new Error('useBoard outside BoardContext');
  const { measure, scope } = board.view;
  const write = useWriting();
  const at = measure === 'bytes' ? 1 : 0;
  return {
    ...board,
    ...write,
    /** Which half of a pair is shown: how many works, or how much space. */
    at: at as 0 | 1,
    amount: (pair: Pair | undefined) => pair?.[at] || 0,
    of: (row: { count: number; bytes: number } | undefined) => row?.[measure] || 0,
    show: (amount: number, as: Measure = measure) => (as === 'bytes' ? bytes(amount) : write.number(amount)),
    chosen: (facet: Facet) => chosen(scope, facet),
  };
}
/** Numbers in the way the language of the interface writes them. */
export function useWriting() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  return useMemo(() => {
    const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
      percent = new Intl.NumberFormat(locale, { style: 'percent' }),
      month = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }),
      languages = new Intl.DisplayNames([locale], { type: 'language' });
    return {
      number: (n: number) => plain.format(n),
      percent: (part: number, whole: number) => percent.format(whole ? part / whole : 0),
      score: (score: number | null | undefined) => (score ? score.toFixed(1) : '—'),
      /** From VNDB's minutes. Below ten hours a half matters, above it does not. */
      hours: (minutes: number) => {
        const hours = minutes / 60;
        return t('statsHours', { hours: hours && hours < 10 ? hours.toFixed(1) : plain.format(hours) });
      },
      month: (at: number) => month.format(Date.UTC(2000, at, 1)),
      language: (code: string) => {
        try {
          return languages.of(code) || code;
        } catch {
          return code;
        }
      },
    };
  }, [locale, t]);
}
