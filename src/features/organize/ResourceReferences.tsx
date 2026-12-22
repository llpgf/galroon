import { useEditionLabels } from '../work/useEditionLabels';
import { useCollectionPage } from '../../core/useCollectionPage';
import { emptyFilters } from '../library/library';
import { useOwnedWorks, OwnedWorksNotice } from '../../core/useOwnedWorks';
import { EditionChoice } from '../work/EditionChoice';
import { useCallback, useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { api, type Resource, type Binding } from '../../core/api';
export function ResourceReferences({
  resource,
  onClose,
  onSaved,
}: {
  resource: Resource;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const [bindings, setBindings] = useState<Binding[]>(resource.bindings),
    [primary, setPrimary] = useState(resource.work_id || ''),
    [labels, setLabels] = useState<Record<string, string>>({}),
    [review, setReview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [query, setQuery] = useState('');
  const dialog = useRef<HTMLDialogElement>(null),
    heading = useRef<HTMLHeadingElement>(null),
    search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = dialog.current;
    node?.showModal();
    return () => {
      node?.close();
      if (origin?.isConnected) origin.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (review) heading.current?.focus();
    else search.current?.focus();
  }, [review]);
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
  const works = page.data?.items || [];
  const selectedWorks = useOwnedWorks(
    bindings.map(b => b.work_id),
    true,
    true,
  );
  const selectedLabels = useEditionLabels(bindings.flatMap(b => (b.release_id ? [b.release_id] : [])));
  const receiveLabels = useCallback(
    (rows: { id: string; label: string }[]) =>
      setLabels(old => ({ ...old, ...Object.fromEntries(rows.map(r => [r.id, r.label])) })),
    [],
  );
  const change = (wid: string, patch: Partial<Binding>) =>
    setBindings(bindings.map(b => (b.work_id === wid ? { ...b, ...patch } : b)));
  const toggle = (wid: string, on: boolean) => {
    if (on) {
      setBindings([...bindings, { work_id: wid, release_id: null, role: 'unknown' }]);
      if (!primary) setPrimary(wid);
    } else {
      const next = bindings.filter(b => b.work_id !== wid);
      setBindings(next);
      if (primary === wid) setPrimary(next[0]?.work_id || '');
    }
  };
  const name = (id: string) =>
    selectedWorks.works.find(w => w.id === id)?.title || works.find(w => w.id === id)?.title || id;
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await api(`/resources/${encodeURIComponent(resource.id)}/references`, {
        revision: resource.revision,
        primary_work_id: primary || null,
        bindings,
      });
      await onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="resource-references-modal"
      aria-labelledby="references-title"
      onKeyDown={e => {
        if (e.key !== 'Tab') return;
        const controls = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])',
          ),
        ).filter(el => el.getClientRects().length > 0);
        const first = controls[0],
          last = controls.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }}
      onCancel={e => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <aside className="drawer">
        <button className="drawer-close" disabled={busy} aria-label={t('close')} onClick={onClose}>
          <X size={18} />
        </button>
        <h2 ref={heading} tabIndex={-1} id="references-title">
          {t('resourceReferences')}
        </h2>
        <p>{t('referencesHint')}</p>
        <p className="path">{resource.path}</p>
        {!review ? (
          <>
            <label>
              {t('findWorks')}
              <input ref={search} type="search" value={query} onChange={e => setQuery(e.target.value)} />
            </label>
            {page.loading && <p role="status">{t('loading')}</p>}
            {page.error && (
              <div role="alert">
                <p>{page.error}</p>
                <button onClick={page.reload}>{t('retry')}</button>
              </div>
            )}
            {works.map(w => {
              const binding = bindings.find(b => b.work_id === w.id);
              return (
                <section className="reference-choice" key={w.id}>
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={!!binding}
                      onChange={e => toggle(w.id, e.target.checked)}
                    />
                    {w.title}
                  </label>
                  {binding && (
                    <>
                      <EditionChoice
                        workId={w.id}
                        value={binding.release_id}
                        selectedLabel={
                          binding.release_id ? selectedLabels.labels[binding.release_id] : undefined
                        }
                        onChange={id => change(w.id, { release_id: id })}
                        onLabels={receiveLabels}
                      />
                      <label>
                        {t('resourceRole')}
                        <select
                          value={binding.role}
                          onChange={e => change(w.id, { role: e.target.value as Binding['role'] })}
                        >
                          {(
                            ['main', 'patch', 'extra', 'soundtrack', 'drama', 'save', 'unknown'] as const
                          ).map(role => (
                            <option key={role} value={role}>
                              {t('role_' + role)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="checkbox-label">
                        <input
                          type="radio"
                          name="primaryWork"
                          checked={primary === w.id}
                          onChange={() => setPrimary(w.id)}
                        />
                        {t('physicalPrimary')}
                      </label>
                    </>
                  )}
                </section>
              );
            })}
            <div className="inline">
              <button disabled={page.loading || page.pageIndex === 0} onClick={page.previous}>
                {t('previousPage')}
              </button>
              <span>{page.pageIndex + 1}</span>
              <button disabled={page.loading || !page.data?.next} onClick={page.next}>
                {t('nextPage')}
              </button>
            </div>
            <OwnedWorksNotice state={selectedWorks} />
            {selectedLabels.loading && <p role="status">{t('loading')}</p>}
            {selectedLabels.error && (
              <div role="alert">
                <p>{selectedLabels.error}</p>
                <button onClick={selectedLabels.retry}>{t('retry')}</button>
              </div>
            )}
            <footer>
              <button
                className="primary"
                disabled={
                  busy ||
                  selectedWorks.loading ||
                  !!selectedWorks.error ||
                  selectedLabels.loading ||
                  !!selectedLabels.error
                }
                onClick={() => setReview(true)}
              >
                {t('reviewReferences')}
              </button>
            </footer>
          </>
        ) : (
          <>
            <p>{t('primaryReview', { work: primary ? name(primary) : t('unmatched') })}</p>
            {bindings.length === 0 ? (
              <p>{t('removeReferencesHint')}</p>
            ) : (
              bindings.map(b => (
                <div className="plan-item" key={b.work_id}>
                  <h3>{name(b.work_id)}</h3>
                  <p>
                    {b.release_id
                      ? selectedLabels.labels[b.release_id] || labels[b.release_id] || b.release_id
                      : t('noEdition')}{' '}
                    · {t('role_' + b.role)}
                  </p>
                </div>
              ))
            )}
            <p>{t('referencesNoMoves')}</p>
            <footer>
              <button disabled={busy} onClick={() => setReview(false)}>
                {t('back')}
              </button>
              <button className="primary" disabled={busy} onClick={() => void submit()}>
                {t('confirmReferences')}
              </button>
            </footer>
          </>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </aside>
    </dialog>
  );
}
