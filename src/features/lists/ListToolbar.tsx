import { ArrowDownWideNarrow, Columns3, LayoutGrid, List, ListChecks, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../../ui/Button';
import { MenuItem, Popover } from '../../ui/Menu';
import { Segmented } from '../../ui/Segmented';
import { COLUMNS, ROW_KEYS, type Column } from './listView';
import { Direction, SortMenu } from './SortMenu';
import type { ListLook } from './useListView';

/** Search, order and look of one list. */
export function ListToolbar({
  look,
  dated,
  onSelect,
}: {
  look: ListLook;
  /** The list knows when each work was put on it. */
  dated: boolean;
  /** Starts choosing several works. */
  onSelect?: () => void;
}) {
  const { t } = useTranslation();
  const { columns, sort, view } = look;
  const usable = (key: string) => dated || key !== 'added';
  const flip = (column: Column) =>
    look.setColumns(
      COLUMNS.filter(other => (other === column ? !columns.includes(other) : columns.includes(other))),
    );
  return (
    <div className="list-toolbar" role="group" aria-label={t('listView')}>
      <label className="find-field">
        <Search size={15} aria-hidden="true" />
        <input
          type="search"
          aria-label={t('listSearch')}
          placeholder={t('listSearch')}
          value={look.query}
          onChange={e => look.setQuery(e.target.value)}
        />
      </label>
      <p role="status">
        {look.waiting
          ? t('listLoadingAll')
          : look.searched
            ? t('listFound', { count: look.shown.length })
            : ''}
      </p>
      <Popover
        className="quiet"
        label={t('sortBy') + ': ' + t(sort ? 'listColumn_' + sort.key : 'listOwnOrder')}
        icon={<ArrowDownWideNarrow size={16} />}
        text={
          <span>
            {t(sort ? 'listColumn_' + sort.key : 'listOwnOrder')}
            {sort && <Direction descending={sort.descending} />}
          </span>
        }
      >
        <SortMenu
          options={ROW_KEYS.filter(usable).map(key => ({ key, label: t('listColumn_' + key) }))}
          sort={sort}
          onSort={look.setSort}
        />
        <hr />
        <MenuItem checked={!sort} onSelect={() => look.setSort(null)}>
          {t('listOwnOrder')}
        </MenuItem>
      </Popover>
      {view === 'rows' && (
        <Popover className="list-columns-menu" label={t('listColumns')} icon={<Columns3 size={17} />}>
          {COLUMNS.filter(usable).map(column => (
            <MenuItem key={column} checked={columns.includes(column)} onSelect={() => flip(column)}>
              {t('listColumn_' + column)}
            </MenuItem>
          ))}
          <hr />
          <MenuItem disabled={columns.length === COLUMNS.length} onSelect={() => look.setColumns(COLUMNS)}>
            {t('listColumnsReset')}
          </MenuItem>
        </Popover>
      )}
      {onSelect && (
        <IconButton className="list-select" label={t('listSelectWorks')} onClick={onSelect}>
          <ListChecks size={17} />
        </IconButton>
      )}
      <Segmented
        label={t('listView')}
        value={view}
        onChange={look.setView}
        options={[
          { value: 'rows', label: <List size={16} />, title: t('listView_rows') },
          { value: 'covers', label: <LayoutGrid size={16} />, title: t('listView_covers') },
        ]}
      />
    </div>
  );
}
