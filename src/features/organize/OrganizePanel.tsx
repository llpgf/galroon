import { useEffect, useState } from 'react';
import {
  Combine,
  FolderInput,
  History,
  Layers,
  Link2,
  MoreHorizontal,
  RefreshCw,
  Search,
  Sparkles,
  Tags,
  Wand2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes, type Resource, type Root } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button, IconButton } from '../../ui/Button';
import { titleLang } from '../../ui/Cover';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { Pager } from './Pager';
import { ROLES } from './resourceKinds';
import { fileName, KindIcon } from './resourceText';
import { useResourcePage } from './useResourcePage';

/** Every folder and archive Galroon knows, matched or not, filed or not. */
export function OrganizePanel({
  generation,
  busy,
  canWrite,
  roots,
  filed,
  byRole,
  onHistory,
  onMatch,
  onReferences,
  onGroup,
  onPreview,
  onKinds,
}: {
  canWrite: boolean;
  generation: number;
  busy: boolean;
  roots: Root[];
  /** Sources that are the managed folder: what sits there is filed. */
  filed: Set<string>;
  /** This Core can narrow the list by type. */
  byRole: boolean;
  onHistory: (r: Resource) => void;
  onMatch: (r: Resource) => void;
  onReferences: (r: Resource) => void;
  onGroup: (r: Resource) => void;
  onPreview?: (r: Resource) => void;
  onKinds: () => void;
}) {
  const { t } = useTranslation(),
    [query, setQuery] = useState(''),
    [status, setStatus] = useState('all'),
    [source, setSource] = useState(''),
    [role, setRole] = useState('');
  const page = useResourcePage(query, status, generation, source, '', role),
    rows = page.data?.items || [];
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [query, status, source, role, page.pageIndex, page.restarted]);
  const narrowed = !!query || status !== 'all' || !!source || !!role;
  const clear = () => {
    setQuery('');
    setStatus('all');
    setSource('');
    setRole('');
  };
  return (
    <section className="all-files" aria-label={t('stageAll')}>
      <div className="all-tools">
        <span className="finder-field">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label={t('resourceSearch')}
            placeholder={t('resourceSearch')}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </span>
        <select
          aria-label={t('filterStatus')}
          data-set={status !== 'all'}
          value={status}
          onChange={e => setStatus(e.target.value)}
        >
          <option value="all">{t('filterAnyStatus')}</option>
          <option value="unmatched">{t('unmatched')}</option>
          <option value="matched">{t('matched')}</option>
        </select>
        <select
          aria-label={t('filterSource')}
          data-set={!!source}
          value={source}
          onChange={e => setSource(e.target.value)}
        >
          <option value="">{t('filterAnySource')}</option>
          {roots.map(root => (
            <option key={root.id} value={root.id}>
              {root.label}
            </option>
          ))}
        </select>
        {byRole && (
          <select
            aria-label={t('resourceRole')}
            data-set={!!role}
            value={role}
            onChange={e => setRole(e.target.value)}
          >
            <option value="">{t('filterAnyRole')}</option>
            {ROLES.map(value => (
              <option key={value} value={value}>
                {t('role_' + value)}
              </option>
            ))}
          </select>
        )}
        {page.data && (
          <span className="all-count" role="status">
            {t('resourceResultCount', { count: page.data.total })}
          </span>
        )}
        <span className="all-end">
          {canWrite && (
            <Button variant="quiet" icon={<Tags size={16} />} onClick={onKinds}>
              {t('resourceKindsTitle')}
            </Button>
          )}
          <IconButton label={t('refreshView')} disabled={page.loading} onClick={page.reload}>
            <RefreshCw size={16} />
          </IconButton>
        </span>
      </div>
      {page.restarted && <Notice>{coreText(t, 'Resources changed. Restart from the first page.')}</Notice>}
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
      {page.loading && !page.data && <Skeleton className="skeleton-row" count={10} />}
      <ul className="all-list">
        {rows.map(r => {
          const name = fileName(r.path);
          const roles = [...new Set(r.bindings.map(b => b.role))];
          return (
            <li
              key={r.id}
              data-state={r.work_id ? (filed.has(r.root_id) ? 'filed' : 'matched') : 'unmatched'}
            >
              <KindIcon kind={r.kind} />
              <span className="all-name">
                <strong title={r.path} lang={titleLang(name)}>
                  {name}
                </strong>
                <small>
                  {[
                    roots.find(root => root.id === r.root_id)?.label,
                    t('filesCount', { count: r.files }),
                    t('resourceKind_' + r.kind, { defaultValue: r.kind }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
              <span className="all-work">
                {r.work_id ? (
                  <>
                    <span lang={titleLang(r.primary_work_title || '')}>
                      {r.primary_work_title || r.work_id}
                    </span>
                    <small>
                      {roles.map(value => t('role_' + value)).join('、')}
                      {filed.has(r.root_id) && <> · {t('filed')}</>}
                    </small>
                  </>
                ) : (
                  <>
                    <span className="all-unmatched">
                      {t('unmatched')}
                      {r.suggestion?.state === 'open' && (
                        <>
                          <Sparkles size={13} aria-hidden="true" />
                          {t('suggestionBadge')}
                        </>
                      )}
                    </span>
                    {r.auto_match_reason && (
                      <small title={coreText(t, r.auto_match_reason)}>
                        {coreText(t, r.auto_match_reason)}
                      </small>
                    )}
                  </>
                )}
              </span>
              <span className="file-size">{bytes(r.bytes)}</span>
              {canWrite && (
                <span className="all-actions">
                  {!r.work_id && (
                    <Button size="s" icon={<Wand2 size={15} />} onClick={() => onMatch(r)}>
                      {t('match')}
                    </Button>
                  )}
                  <Popover label={t('moreActionsFor', { name })} icon={<MoreHorizontal size={17} />}>
                    {close => {
                      const run = (fn: (r: Resource) => void) => () => {
                        close();
                        fn(r);
                      };
                      return (
                        <>
                          {r.work_id && (
                            <>
                              {onPreview && (
                                <MenuItem
                                  icon={<FolderInput size={16} />}
                                  disabled={busy}
                                  onSelect={run(onPreview)}
                                >
                                  {t('preview')}
                                </MenuItem>
                              )}
                              <MenuItem icon={<Wand2 size={16} />} onSelect={run(onMatch)}>
                                {t('changeWork')}
                              </MenuItem>
                            </>
                          )}
                          <MenuItem icon={<Link2 size={16} />} onSelect={run(onReferences)}>
                            {t('editReferences')}
                          </MenuItem>
                          <MenuItem icon={<Combine size={16} />} onSelect={run(onGroup)}>
                            {t('resourceGrouping')}
                          </MenuItem>
                          <MenuItem icon={<History size={16} />} onSelect={run(onHistory)}>
                            {t('matchingHistory')}
                          </MenuItem>
                        </>
                      );
                    }}
                  </Popover>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {page.data && !rows.length && (
        <EmptyState
          compact
          icon={<Layers size={24} />}
          title={t(narrowed ? 'noResults' : 'allFilesEmpty')}
          action={narrowed && <Button onClick={clear}>{t('clearFilters')}</Button>}
        >
          {!narrowed && t('allFilesEmptyHint')}
        </EmptyState>
      )}
      <Pager
        page={page}
        label={t('stageAll')}
        pages={page.data ? Math.max(1, Math.ceil(page.data.total / 60)) : undefined}
      />
    </section>
  );
}
