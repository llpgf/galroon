import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../core/api';
import { resolveLanguage } from '../i18n/languages';

/** Translated tag names for the collection and ID-based names for source records. */
type Table = {
  lang: string;
  tags: Record<string, string>;
  tag_ids?: Record<string, string>;
  traits: Record<string, string>;
};
/** The headings traits stand under are traits of VNDB themselves. */
const GROUPS: Record<string, string> = {
  Hair: 'i1',
  Eyes: 'i35',
  Body: 'i36',
  Clothes: 'i37',
  Items: 'i38',
  Personality: 'i39',
  Role: 'i40',
  'Engages in': 'i41',
  'Subject of': 'i42',
  'Engages in (Sexual)': 'i43',
  'Subject of (Sexual)': 'i1625',
};
const own = (names: Record<string, string> | undefined, key: string | undefined) =>
  names && key && Object.hasOwn(names, key) ? names[key] : undefined;
const namesOf = (table?: Table) => ({
  tag: (name: string) => own(table?.tags, name) ?? name,
  sourceTag: (id: string, name: string) => own(table?.tag_ids, id) ?? own(table?.tags, name) ?? name,
  trait: (id: string | undefined, name: string) => own(table?.traits, id) ?? name,
  group: (name: string) => own(table?.traits, own(GROUPS, name)) ?? name,
});
const TermsContext = createContext({ ...namesOf(), reload: () => {} });

/** What tags and traits are called in the language of the interface. A name that has no translation stays as it is. */
export const useTerms = () => useContext(TermsContext);
/** Original name, for the tooltip of a translated one. */
export const originalName = (shown: string, name: string) => (shown === name ? undefined : name);

export function TermsProvider({ available, children }: { available: boolean; children: ReactNode }) {
  const { i18n } = useTranslation();
  const lang = resolveLanguage(i18n.language);
  const [table, setTable] = useState<Table>();
  const [asked, setAsked] = useState(0);
  const reload = useCallback(() => setAsked(times => times + 1), []);
  useEffect(() => {
    if (!available || lang === 'en') return;
    let live = true;
    // Without an answer the original names stay visible.
    api<Table>('/term-names?lang=' + lang)
      .then(next => live && setTable(next))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [available, lang, asked]);
  const value = useMemo(
    () => ({ ...namesOf(table?.lang === lang ? table : undefined), reload }),
    [table, lang, reload],
  );
  return <TermsContext.Provider value={value}>{children}</TermsContext.Provider>;
}
