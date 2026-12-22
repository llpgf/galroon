import { useState } from 'react';
import { ArrowLeft, ArrowRight, Link2, Minus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { EmptyState, Notice } from '../../ui/Feedback';

/** One difference between Galroon and an account, ready to show. */
export type SyncRow = {
  key: string;
  title: string;
  href: string;
  /** What differs, when a work can differ in more than one way. */
  field?: string;
  kind: string;
  reason: string;
  local: string;
  remote: string;
  /** The chosen action; empty while nothing is chosen. */
  value: string;
  options: { value: string; label: string }[];
  label: string;
};
type Prefix = 'vns' | 'bgm';
const SETTLED = ['same', 'ignored', 'hidden', 'skipped'];
const GROUPS = ['decide', 'here', 'there', 'other'] as const;
export const isSettled = (kind: string) => SETTLED.includes(kind);
/** Rows are grouped by what the change means, not by the current choice, so choosing never moves a row. */
function groupOf(kind: string): (typeof GROUPS)[number] {
  if (kind === 'push') return 'there';
  if (kind === 'pull' || kind === 'import') return 'here';
  return SETTLED.includes(kind) ? 'other' : 'decide';
}

export function SyncRows({
  prefix,
  service,
  rows,
  limit = Infinity,
  busy,
  onChoice,
  onRestore,
}: {
  prefix: Prefix;
  service: string;
  rows: SyncRow[];
  limit?: number;
  busy: boolean;
  onChoice: (row: SyncRow, value: string) => void;
  onRestore: (row: SyncRow) => void;
}) {
  const { t } = useTranslation();
  let left = limit;
  return (
    <div className="sync-rows">
      {GROUPS.map(group => {
        const members = rows.filter(row => groupOf(row.kind) === group);
        const shown = members.slice(0, Math.max(0, left));
        left -= shown.length;
        if (!shown.length) return null;
        const pick = (value: string) =>
          members
            .filter(row => row.options.some(option => option.value === value))
            .forEach(row => onChoice(row, value));
        return (
          <section key={group} aria-label={t('syncGroup_' + group, { name: service })}>
            <header>
              <h3>
                {t('syncGroup_' + group, { name: service })} <small>{members.length}</small>
              </h3>
              {group === 'decide' && members.filter(row => row.options.length > 2).length > 1 && (
                <div className="sync-all">
                  <span>{t('syncKeepAll')}</span>
                  <Button variant="secondary" size="s" disabled={busy} onClick={() => pick('local')}>
                    Galroon
                  </Button>
                  <Button variant="secondary" size="s" disabled={busy} onClick={() => pick('remote')}>
                    {service}
                  </Button>
                </div>
              )}
            </header>
            <ul>
              {shown.map(row => {
                const there = row.value === 'local',
                  here = row.value === 'remote' || row.value === 'import';
                return (
                  <li
                    key={row.key}
                    className="sync-row"
                    data-direction={there ? 'there' : here ? 'here' : ''}
                  >
                    <div className="sync-title">
                      <a href={row.href} target="_blank" rel="noreferrer" title={row.title}>
                        {row.title}
                      </a>
                      <small>
                        {row.field}
                        {row.field && (group === 'decide' || group === 'other') && ' · '}
                        {(group === 'decide' || group === 'other') && row.reason}
                      </small>
                    </div>
                    <span className="sync-value local">
                      <small>Galroon</small>
                      {row.local}
                    </span>
                    <span className="sync-arrow" aria-hidden="true">
                      {there ? (
                        <ArrowRight size={16} />
                      ) : here ? (
                        <ArrowLeft size={16} />
                      ) : row.value.startsWith('match:') ? (
                        <Link2 size={16} />
                      ) : (
                        <Minus size={16} />
                      )}
                    </span>
                    <span className="sync-value remote">
                      <small>{service}</small>
                      {row.remote}
                    </span>
                    {row.kind === 'hidden' ? (
                      <Button size="s" disabled={busy} onClick={() => onRestore(row)}>
                        {t(prefix + 'Restore')}
                      </Button>
                    ) : row.kind === 'same' ? (
                      <span />
                    ) : (
                      <select
                        disabled={busy}
                        aria-label={row.label}
                        data-open={!row.value || undefined}
                        value={row.value}
                        onChange={e => onChoice(row, e.target.value)}
                      >
                        {row.options.map(option => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

const PAGE = 50;
/** Every difference with its direction, reviewed before anything is written on either side. */
export function SyncReview({
  prefix,
  service,
  rows,
  ready,
  busy,
  error,
  results,
  onChoice,
  onRestore,
  onPreview,
  onApply,
  onClose,
}: {
  prefix: Prefix;
  service: string;
  rows: SyncRow[];
  /** False when the shown rows are from an earlier check and can't be applied. */
  ready: boolean;
  busy: boolean;
  error: string;
  results?: { ok: boolean; name: string; error?: string }[];
  onChoice: (row: SyncRow, value: string) => void;
  onRestore: (row: SyncRow) => void;
  onPreview: () => void;
  onApply: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false),
    [limit, setLimit] = useState(PAGE);
  const visible = all ? rows : rows.filter(row => !isSettled(row.kind));
  const chosen = rows.filter(row => row.value).length,
    open = rows.filter(row => groupOf(row.kind) === 'decide' && !row.value).length;
  const settled = all ? 0 : rows.filter(row => isSettled(row.kind) && row.value).length;
  const failed = results?.filter(result => !result.ok) || [];
  return (
    <Drawer
      wide
      title={t('syncReviewTitle', { name: service })}
      subtitle={
        visible.length > 0
          ? t('syncReviewCount', { count: visible.length }) +
            (open ? ' · ' + t('syncReviewOpen', { count: open }) : '')
          : undefined
      }
      onClose={onClose}
      footer={
        <>
          <label className="checkbox-label sync-show-all">
            <input
              type="checkbox"
              checked={all}
              onChange={e => {
                setAll(e.target.checked);
                setLimit(PAGE);
              }}
            />
            {t(prefix + 'ShowAll')}
          </label>
          {ready ? (
            <Button variant="primary" loading={busy} disabled={!chosen} onClick={onApply}>
              {busy ? t(prefix + 'Working') : t(prefix + 'Apply', { count: chosen })}
            </Button>
          ) : (
            <Button variant="primary" loading={busy} onClick={onPreview}>
              {t(prefix + 'Preview')}
            </Button>
          )}
        </>
      }
    >
      {error && <Notice tone="danger">{error}</Notice>}
      {results && results.length > 0 && (
        <Notice tone={failed.length ? 'warn' : 'info'}>
          {t(prefix + 'Results', { count: results.length - failed.length })}
          {failed.map((result, index) => (
            <div key={index}>
              {result.name}: {result.error}
            </div>
          ))}
        </Notice>
      )}
      {visible.length > 0 ? (
        <p className="hint">{t(prefix + 'PreviewHint')}</p>
      ) : (
        <EmptyState compact title={t(prefix + 'NoChanges')} />
      )}
      {ready && settled > 0 && <p className="hint">{t('syncSettledNote', { count: settled })}</p>}
      <SyncRows
        prefix={prefix}
        service={service}
        rows={visible}
        limit={limit}
        busy={busy || !ready}
        onChoice={onChoice}
        onRestore={onRestore}
      />
      {visible.length > limit && (
        <Button onClick={() => setLimit(limit + PAGE)}>{t(prefix + 'ShowMore')}</Button>
      )}
    </Drawer>
  );
}
