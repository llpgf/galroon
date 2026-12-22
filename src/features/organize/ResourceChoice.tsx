import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import type { Resource } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice, Skeleton } from '../../ui/Feedback';
import { Pager } from './Pager';
import { useResourcePage } from './useResourcePage';
/** Where the chosen files go: a group of their own, or one that exists in the same source. */
export function ResourceChoice({
  source,
  value,
  onChange,
  disabled,
}: {
  source: Resource;
  value: Resource | null;
  onChange: (resource: Resource | null) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation(),
    [query, setQuery] = useState(''),
    [joining, setJoining] = useState(!!value);
  const page = useResourcePage(query, 'all', 0, source.root_id, source.id),
    rows = page.data?.items || [];
  return (
    <fieldset className="resource-choice" disabled={disabled}>
      <legend>{t('groupDestination')}</legend>
      <label className="choice-row">
        <input
          type="radio"
          name="group-kind"
          checked={!joining}
          onChange={() => {
            setJoining(false);
            onChange(null);
          }}
        />
        {t('newResourceGroup')}
      </label>
      <label className="choice-row">
        <input type="radio" name="group-kind" checked={joining} onChange={() => setJoining(true)} />
        {t('existingResourceGroup')}
      </label>
      {joining && (
        <div className="group-pick">
          {value && !rows.some(r => r.id === value.id) && (
            <label className="choice-row">
              <input type="radio" name="group-destination" checked readOnly />
              <span className="choose-text">
                <strong>{value.title}</strong>
              </span>
            </label>
          )}
          {(rows.length > 6 || !!query || page.pageIndex > 0) && (
            <span className="finder-field">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                aria-label={t('resourceChoiceSearch')}
                placeholder={t('resourceChoiceSearch')}
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </span>
          )}
          <div className="choice-list">
            {rows.map(r => (
              <label className="choice-row" key={r.id}>
                <input
                  type="radio"
                  name="group-destination"
                  checked={value?.id === r.id}
                  onChange={() => onChange(r)}
                />
                <span className="choose-text" title={r.path}>
                  <strong>{r.title}</strong>
                  <small>{t('filesCount', { count: r.files })}</small>
                </span>
              </label>
            ))}
          </div>
          {page.loading && !page.data && <Skeleton className="skeleton-line" count={3} />}
          {page.error && (
            <Notice
              tone="danger"
              action={
                <Button size="s" onClick={page.reload}>
                  {t('retry')}
                </Button>
              }
            >
              {page.error}
            </Notice>
          )}
          <Pager page={page} label={t('groupDestination')} disabled={disabled} />
        </div>
      )}
    </fieldset>
  );
}
