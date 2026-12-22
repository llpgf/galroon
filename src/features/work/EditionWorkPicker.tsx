import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { readApi } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { emptyFilters } from '../library/library';
import { useCollectionPage } from '../../core/useCollectionPage';
export type MembershipDelta = Record<string, { title: string; selected: boolean }>;
export type EditionMembershipBase = {
  id: string;
  revision: number;
  collection_revision: number;
  library_id: string;
  work_count: number;
};
type MembershipPage = {
  ids: string[];
  members: string[];
  revision: number;
  collection_revision: number;
  library_id: string;
};
export function validateMembershipPage(data: MembershipPage, ids: string[], base: EditionMembershipBase) {
  const requested = new Set(ids),
    members = new Set(data.members);
  if (
    data.revision !== base.revision ||
    data.collection_revision !== base.collection_revision ||
    data.library_id !== base.library_id ||
    data.ids.length !== ids.length ||
    new Set(data.ids).size !== ids.length ||
    data.ids.some(id => !requested.has(id)) ||
    members.size !== data.members.length ||
    data.members.some(id => !requested.has(id))
  )
    throw new Error('Edition membership could not be verified. Close and reopen the editor.');
  return members;
}
export function membershipCount(base: EditionMembershipBase | null, delta: MembershipDelta) {
  return (base?.work_count || 0) + Object.values(delta).reduce((n, item) => n + (item.selected ? 1 : -1), 0);
}
export function EditionWorkPicker({
  base,
  delta,
  onChange,
  onReady,
  disabled,
}: {
  base: EditionMembershipBase | null;
  delta: MembershipDelta;
  onChange: (next: MembershipDelta) => void;
  onReady: (ready: boolean) => void;
  disabled: boolean;
}) {
  const { t, i18n } = useTranslation(),
    [query, setQuery] = useState('');
  const page = useCollectionPage(
    {
      filters: emptyFilters,
      query,
      status: 'all',
      sort: 'title',
      titleMode: 'display',
      locale: i18n.language,
    },
    0,
  );
  const ids = JSON.stringify(page.data?.items.map(w => w.id) || []),
    key = JSON.stringify([base, ids, page.data?.revision, page.data?.library_id]);
  const [state, setState] = useState<{ key: string; members: Set<string>; error: string } | null>(null),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!page.data) return;
    const controller = new AbortController();
    if (!base) {
      setState({ key, members: new Set(), error: '' });
      return;
    }
    const params = new URLSearchParams({
      ids,
      revision: String(base.revision),
      collection_revision: String(base.collection_revision),
      library_id: base.library_id,
    });
    void readApi<MembershipPage>(
      `/releases/${encodeURIComponent(base.id)}/membership?${params}`,
      controller.signal,
    )
      .then(data => {
        const members = validateMembershipPage(data, JSON.parse(ids), base);
        if (!controller.signal.aborted) setState({ key, members, error: '' });
      })
      .catch(e => {
        if (!controller.signal.aborted)
          setState({ key, members: new Set(), error: e instanceof Error ? e.message : String(e) });
      });
    return () => controller.abort();
  }, [key, attempt]);
  const current = state?.key === key,
    ready = !page.loading && !page.error && current && !state.error,
    error = page.error || (current ? state.error : '');
  useEffect(() => onReady(!!ready), [ready, onReady]);
  const changes = Object.entries(delta);
  // The previous page of works stays while the next one is read, so the list never collapses under the pointer.
  const shown = useRef<{ works: { id: string; title: string }[]; members: Set<string> }>({
    works: [],
    members: new Set(),
  });
  if (ready && page.data) shown.current = { works: page.data.items, members: state.members };
  const { works, members } = shown.current;
  const undo = (id: string) => {
    const next = { ...delta };
    delete next[id];
    onChange(next);
  };
  return (
    <div className="edition-work-picker">
      <input
        type="search"
        aria-label={t('editionFindWorks')}
        placeholder={t('editionFindWorks')}
        value={query}
        disabled={disabled}
        onChange={e => setQuery(e.target.value)}
      />
      {error && (
        <Notice
          tone="danger"
          action={
            <Button
              size="s"
              disabled={disabled}
              onClick={() => {
                setAttempt(n => n + 1);
                page.reload();
              }}
            >
              {t('retry')}
            </Button>
          }
        >
          {error}
        </Notice>
      )}
      <ul className="check-rows" aria-busy={!ready}>
        {works.map(w => {
          const was = members.has(w.id),
            selected = delta[w.id]?.selected ?? was;
          return (
            <li key={w.id}>
              <label className="checkbox-label">
                <input
                  disabled={disabled || !ready}
                  type="checkbox"
                  checked={selected}
                  onChange={e => {
                    if (e.target.checked === was) undo(w.id);
                    else onChange({ ...delta, [w.id]: { title: w.title, selected: e.target.checked } });
                  }}
                />
                {w.title}
              </label>
            </li>
          );
        })}
      </ul>
      {ready && !works.length && <p className="hint">{t('noResults')}</p>}
      <div className="picker-foot">
        <span>{t('editionSelectedCount', { count: membershipCount(base, delta) })}</span>
        <IconButton
          label={t('editionPickerPrevious')}
          disabled={disabled || page.loading || page.pageIndex === 0}
          onClick={page.previous}
        >
          <ChevronLeft size={17} />
        </IconButton>
        <span>{page.pageIndex + 1}</span>
        <IconButton
          label={t('editionPickerNext')}
          disabled={disabled || !ready || !page.data?.next}
          onClick={page.next}
        >
          <ChevronRight size={17} />
        </IconButton>
      </div>
      {base && changes.length > 0 && (
        <section aria-label={t('editionMembershipChanges')}>
          <ul className="change-rows">
            {changes.map(([id, value]) => (
              <li key={id}>
                <span>
                  <b>{t(value.selected ? 'editionMemberAdded' : 'editionMemberRemoved')}</b> {value.title}
                </span>
                <Button size="s" variant="quiet" disabled={disabled} onClick={() => undo(id)}>
                  {t('editionUndoChange')}
                </Button>
              </li>
            ))}
          </ul>
          <p className="hint">{t('editionOffPagePreserved')}</p>
        </section>
      )}
    </div>
  );
}
