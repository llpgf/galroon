import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatRoute } from '../../app/route';

export type SettingsSection = {
  id: string;
  /** Settings that search can find: the row's id and the texts that name it. */
  entries: { row: string; keys: string[] }[];
  content: ReactNode;
};
const link = (section?: string) => formatRoute({ view: 'settings', work: null, section });

/**
 * Sections at the side, one column of settings beside them. Each section has its own address. On a phone the
 * bare address is the list of sections and a section fills the page.
 */
export function SettingsLayout({
  sections,
  section,
  onOpen,
}: {
  sections: SettingsSection[];
  section?: string;
  onOpen: (section: string) => void;
}) {
  const { t } = useTranslation();
  /** A section opens at its top. Followed as a mere link it would count as Back and return to where it was left. */
  const follow = (e: MouseEvent, id: string) => {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onOpen(id);
  };
  const chosen = sections.find(s => s.id === section);
  const active = (chosen || sections[0])?.id;
  const [query, setQuery] = useState(''),
    [target, setTarget] = useState<string | null>(null);
  // A section keeps what was typed in it while the user looks at another one.
  const seen = useRef(new Set<string>()).current;
  if (active) seen.add(active);

  useEffect(() => {
    if (!target) return;
    let tries = 0;
    // The section may still be loading its code or its data.
    const timer = setInterval(() => {
      const row = document.getElementById('setting-' + target);
      if (row?.getClientRects().length) {
        row.scrollIntoView({ block: 'center' });
        row.dataset.found = 'true';
        row.querySelector<HTMLElement>('.set-control :is(button, input, select, a)')?.focus({
          preventScroll: true,
        });
        setTimeout(() => delete row.dataset.found, 1800);
      } else if (++tries < 40) return;
      clearInterval(timer);
      setTarget(null);
    }, 50);
    return () => clearInterval(timer);
  }, [target]);

  const wanted = query.trim().toLocaleLowerCase();
  const found = wanted
    ? sections.flatMap(s =>
        s.entries
          .filter(entry =>
            [...entry.keys, 'settings_' + s.id].some(key => t(key).toLocaleLowerCase().includes(wanted)),
          )
          .map(entry => ({ section: s.id, row: entry.row, title: t(entry.keys[0]) })),
      )
    : [];
  return (
    <div className="settings" data-chosen={chosen ? 'true' : undefined}>
      <div className="settings-side">
        <label className="settings-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label={t('settingsSearch')}
            placeholder={t('settingsSearch')}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') setQuery('');
            }}
          />
        </label>
        {wanted ? (
          <ul className="settings-found" aria-label={t('settingsSearch')}>
            {found.map(entry => (
              <li key={entry.section + entry.row}>
                <a
                  href={link(entry.section)}
                  onClick={e => {
                    follow(e, entry.section);
                    setTarget(entry.row);
                    setQuery('');
                  }}
                >
                  {entry.title}
                  <small>{t('settings_' + entry.section)}</small>
                </a>
              </li>
            ))}
            {!found.length && <li className="hint">{t('settingsNotFound')}</li>}
          </ul>
        ) : (
          <nav aria-label={t('settingsCategories')}>
            {sections.map(s => (
              <a
                key={s.id}
                href={link(s.id)}
                aria-current={s.id === active ? 'page' : undefined}
                onClick={e => follow(e, s.id)}
              >
                {t('settings_' + s.id)}
                <ChevronRight size={16} aria-hidden="true" />
              </a>
            ))}
          </nav>
        )}
      </div>
      <div className="settings-main">
        {sections
          .filter(s => seen.has(s.id))
          .map(s => (
            <div key={s.id} className="settings-section" data-section={s.id} hidden={s.id !== active}>
              <a className="settings-up" href={link()} aria-label={t('settingsBack')}>
                <ChevronLeft size={18} aria-hidden="true" />
                {t('settings_' + s.id)}
              </a>
              {s.content}
            </div>
          ))}
      </div>
    </div>
  );
}
