import { useState } from 'react';
import { Check, Minus, Search, Tag as TagIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton } from '../../ui/Button';
import { Popover } from '../../ui/Menu';
import type { FacetOption } from './FacetPanel';
import { normalized, withTag, type Filters } from './library';

/** VNDB brings hundreds of tags; past these they are found by typing. */
const VNDB_SHOWN = 40;

/** Tags one press away from the covers: a name takes works with it, the minus leaves them out. */
export function TagFilter({
  tags,
  filters,
  setFilters,
  onManage,
}: {
  /** Your own first, then VNDB's by how many works have them. */
  tags: FacetOption[];
  filters: Filters;
  setFilters: (change: (previous: Filters) => Filters) => void;
  onManage: () => void;
}) {
  const { t } = useTranslation();
  const [find, setFind] = useState('');
  const chosen = filters.tags || [];
  const found = tags.filter(tag =>
    [tag.label, tag.original].some(name => name && normalized(name).includes(normalized(find))),
  );
  const own = found.filter(tag => tag.value.startsWith('custom:')),
    vndb = found.filter(tag => !tag.value.startsWith('custom:'));
  const rows = (title: string, options: FacetOption[]) =>
    options.length > 0 && (
      <section>
        <h3>{title}</h3>
        <ul>
          {options.map(({ value, label, original, count }) => {
            const out = !!filters.excludedTags?.includes(value),
              taken = chosen.includes(value) && !out;
            return (
              <li key={value} data-state={out ? 'out' : taken ? 'in' : undefined}>
                <button
                  type="button"
                  aria-pressed={taken}
                  onClick={() => setFilters(old => withTag(old, value, taken ? null : 'in'))}
                >
                  <i aria-hidden="true">
                    {out ? <Minus size={12} strokeWidth={3} /> : taken && <Check size={12} strokeWidth={3} />}
                  </i>
                  <span title={original}>{label}</span>
                  <small>{count}</small>
                </button>
                <IconButton
                  size="s"
                  label={t('excludeTag', { tag: label })}
                  aria-pressed={out}
                  onClick={() => setFilters(old => withTag(old, value, out ? null : 'out'))}
                >
                  <Minus size={15} />
                </IconButton>
              </li>
            );
          })}
        </ul>
      </section>
    );
  return (
    <Popover
      label={t('tagFilter')}
      icon={<TagIcon size={17} />}
      className={chosen.length ? 'tag-filter tag-filter-on' : 'tag-filter'}
    >
      <label className="find-field">
        <Search size={15} aria-hidden="true" />
        <input
          type="search"
          data-autofocus
          aria-label={t('tagFind')}
          placeholder={t('tagFind')}
          value={find}
          onChange={e => setFind(e.target.value)}
        />
      </label>
      <div className="tag-filter-list">
        {rows(t('manageTags'), own)}
        {rows(t('smartField_source_tags'), find.trim() ? vndb : vndb.slice(0, VNDB_SHOWN))}
        {!found.length && <p className="hint">{t(tags.length ? 'facetNone' : 'tagsNoneYet')}</p>}
      </div>
      <Button variant="link" size="s" onClick={onManage}>
        {t('tagsManage')}
      </Button>
    </Popover>
  );
}
