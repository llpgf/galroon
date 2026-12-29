import { useMemo, useState } from 'react';
import { Check, Minus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { ROLES } from '../organize/resourceKinds';
import { monthName } from './groups';
import { withKind, type Filters } from './library';

export type FacetOption = {
  value: string;
  label: string;
  count?: number;
  /** VNDB's own name for a translated tag. It is found by either. */
  original?: string;
};
const AVAILABILITY = [
  'available',
  'has_resources',
  'no_resources',
  'offline',
  'missing',
  'unverified',
  'unknown',
] as const;
const SEARCH_FROM = 9;

/** One facet as a list with counts, most common first. Long ones get their own find box. */
function Facet({
  title,
  options,
  selected,
  onToggle,
  excluded,
  action,
}: {
  title: string;
  options: FacetOption[];
  selected: (value: string) => boolean;
  excluded?: (value: string) => boolean;
  onToggle: (value: string) => void;
  action?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [find, setFind] = useState('');
  const needle = find.trim().toLowerCase();
  const shown = options.filter(
    option =>
      selected(option.value) ||
      !needle ||
      [option.label, option.original].some(name => name?.toLowerCase().includes(needle)),
  );
  return (
    <section className="facet">
      <header>
        <h3>{title}</h3>
        {action}
      </header>
      {options.length >= SEARCH_FROM && (
        <label className="facet-find">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            aria-label={t('facetFind', { facet: title })}
            placeholder={t('facetFindShort')}
            value={find}
            onChange={e => setFind(e.target.value)}
          />
        </label>
      )}
      <ul>
        {shown.map(option => {
          const on = selected(option.value),
            out = excluded?.(option.value);
          return (
            <li key={option.value}>
              <button
                type="button"
                aria-pressed={on}
                data-excluded={out || undefined}
                onClick={() => onToggle(option.value)}
              >
                <i aria-hidden="true">
                  {out ? (
                    <Minus size={12} strokeWidth={3} />
                  ) : on ? (
                    <Check size={12} strokeWidth={3} />
                  ) : null}
                </i>
                <span title={option.original}>{option.label}</span>
                {option.count !== undefined && <small>{option.count}</small>}
              </button>
            </li>
          );
        })}
        {!shown.length && <li className="hint">{t('facetNone')}</li>}
      </ul>
    </section>
  );
}

const byCount = (options: { value: string; label: string }[], counts: Record<string, number> = {}) =>
  options
    .map(option => ({ ...option, count: counts[option.value] || 0 }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

/** Every way to narrow the collection, side by side, so the shape of the collection is visible while filtering. */
export function FacetPanel({
  filters,
  setFilters,
  options,
  tags,
  counts,
  onManageTags,
}: {
  filters: Filters;
  setFilters: (change: (previous: Filters) => Filters) => void;
  options: Record<'studio' | 'year' | 'language', { value: string; label: string }[]>;
  tags: FacetOption[];
  counts: Record<
    'studio' | 'year' | 'language' | 'availability' | 'kind' | 'added',
    Record<string, number> | undefined
  >;
  onManageTags?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const languages = useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([i18n.language], { type: 'language' });
    } catch {
      /* codes are shown as they are */
    }
    return byCount(options.language, counts.language).map(option => {
      try {
        return { ...option, label: names?.of(option.label) || option.label };
      } catch {
        return option;
      }
    });
  }, [options.language, counts.language, i18n.language]);
  const years = [...options.year]
    .sort((a, b) => b.label.localeCompare(a.label))
    .map(option => ({ ...option, count: counts.year?.[option.value] || 0 }));
  const one = (key: 'studio' | 'year' | 'language' | 'availability') => ({
    selected: (value: string) => filters[key] === value,
    onToggle: (value: string) =>
      setFilters(previous => ({ ...previous, [key]: previous[key] === value ? '' : value })),
  });
  const months = Object.entries(counts.added || {})
    .sort(([a], [b]) => Number(a === 'unknown') - Number(b === 'unknown') || b.localeCompare(a))
    .map(([value, count]) => ({
      value,
      label: value === 'unknown' ? t('addedUnknown') : monthName(value, i18n.language),
      count,
    }));
  const unknown = { value: 'unknown', label: t('unknown') };
  // Tags go around: off → include → exclude → off.
  const toggleTag = (value: string) =>
    setFilters(previous => {
      const chosen = previous.tags || [],
        out = previous.excludedTags || [];
      if (!chosen.includes(value)) return { ...previous, tags: [...chosen, value] };
      if (!out.includes(value)) return { ...previous, excludedTags: [...out, value] };
      return {
        ...previous,
        tags: chosen.filter(tag => tag !== value),
        excludedTags: out.filter(tag => tag !== value),
      };
    });
  return (
    <div className="facet-panel" id="library-facets" role="region" aria-label={t('focus')}>
      <Facet
        title={t('facet_tag')}
        options={tags}
        selected={value => !!filters.tags?.includes(value)}
        excluded={value => !!filters.excludedTags?.includes(value)}
        onToggle={toggleTag}
        action={
          onManageTags && (
            <Button variant="link" size="s" onClick={onManageTags}>
              {t('manageTags')}
            </Button>
          )
        }
      />
      <Facet
        title={t('facet_studio')}
        options={[...byCount(options.studio, counts.studio), unknown]}
        {...one('studio')}
      />
      <Facet title={t('facet_year')} options={[...years, unknown]} {...one('year')} />
      {months.length > 0 && (
        <Facet
          title={t('facet_added')}
          options={months}
          selected={value => filters.added === value}
          onToggle={value =>
            setFilters(previous => ({ ...previous, added: previous.added === value ? '' : value }))
          }
        />
      )}
      <Facet title={t('facet_language')} options={[...languages, unknown]} {...one('language')} />
      <div className="facet-pair">
        {counts.kind && (
          <Facet
            title={t('facet_kind')}
            options={ROLES.map(value => ({
              value,
              label: t('role_' + value),
              count: counts.kind?.[value] || 0,
            })).filter(option => option.count || filters.kinds?.includes(option.value))}
            selected={value =>
              !!filters.kinds?.some(kind => kind === value) ||
              !!filters.withoutKinds?.some(kind => kind === value)
            }
            excluded={value => !!filters.withoutKinds?.some(kind => kind === value)}
            onToggle={value => {
              const kind = value as (typeof ROLES)[number];
              setFilters(previous =>
                withKind(
                  previous,
                  kind,
                  previous.kinds?.includes(kind)
                    ? 'out'
                    : previous.withoutKinds?.includes(kind)
                      ? null
                      : 'in',
                ),
              );
            }}
          />
        )}
        <Facet
          title={t('facet_availability')}
          options={AVAILABILITY.map(value => ({
            value,
            label: t('availability_' + value),
            count: counts.availability?.[value] || 0,
          })).filter(option => option.count || filters.availability === option.value)}
          {...one('availability')}
        />
      </div>
    </div>
  );
}
