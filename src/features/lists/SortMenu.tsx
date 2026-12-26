import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MenuItem } from '../../ui/Menu';
import type { Sorting } from './lists';

/** Which way an order runs, as an arrow and in words. */
export function Direction({ descending }: { descending: boolean }) {
  const { t } = useTranslation();
  const Icon = descending ? ArrowDown : ArrowUp;
  return (
    <>
      <Icon className="sort-arrow" size={14} aria-hidden="true" />
      <span className="visually-hidden">{t(descending ? 'sortDescending' : 'sortAscending')}</span>
    </>
  );
}

/** What to sort by. Choosing the current one again turns it around. */
export function SortMenu<K extends string>({
  options,
  sort,
  onSort,
  down = [],
}: {
  options: { key: K; label: ReactNode }[];
  sort: Sorting<K> | null;
  onSort: (sort: Sorting<K>) => void;
  /** Keys that start with the most. */
  down?: K[];
}) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t('sortBy')}>
      <p className="menu-heading">{t('sortBy')}</p>
      {options.map(({ key, label }) => (
        <MenuItem
          key={key}
          checked={sort?.key === key}
          onSelect={() =>
            onSort({ key, descending: sort?.key === key ? !sort.descending : down.includes(key) })
          }
        >
          {label}
          {sort?.key === key && <Direction descending={sort.descending} />}
        </MenuItem>
      ))}
    </div>
  );
}
