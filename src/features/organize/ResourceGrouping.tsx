import { useResourceMembers } from './useResourceMembers';
import { memberPagePath, collectMatchingMemberIds, type MemberPage } from './resourceMemberSelection';
import { ResourceChoice } from './ResourceChoice';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { api, readApi, previewGrouping, bytes, type Resource, type Binding } from '../../core/api';
type Member = { id: string; relative: string; size: number; availability: string };
type Snapshot = {
  revision: number;
  id: string;
  title: string;
  file_count: number;
  bindings: (Binding & { work_title?: string | null; edition_label?: string | null })[];
};
type Preview = {
  digest: string;
  target_title: string;
  target_relative: string;
  source: Snapshot;
  target: Snapshot | null;
  items: Member[];
  selected_count: number;
  selected_bytes: number;
  offset: number;
  next_offset: number | null;
  library_id: string;
  retired_plans_count: number;
  retired_jobs_count: number;
};
export function ResourceGrouping({
  resource,
  onClose,
  onSaved,
}: {
  resource: Resource;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  return (
    <ResourceGroupingLoader
      key={resource.id + ':' + resource.revision}
      resource={resource}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}
function ResourceGroupingLoader({
  resource,
  onClose,
  onSaved,
}: {
  resource: Resource;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation(),
    [attempt, setAttempt] = useState(0),
    [state, setState] = useState<{ attempt: number; data: MemberPage | null; error: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void readApi<MemberPage>(memberPagePath(resource.id, ''), controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setState({ attempt, data, error: '' });
      })
      .catch(e => {
        if (!controller.signal.aborted)
          setState({ attempt, data: null, error: e instanceof Error ? e.message : String(e) });
      });
    return () => controller.abort();
  }, [resource.id, attempt]);
  const current = state?.attempt === attempt ? state : null;
  if (current?.data)
    return (
      <ResourceGroupingForm
        resource={{ ...resource, ...current.data.source }}
        data={current.data}
        onReload={() => setAttempt(n => n + 1)}
        onClose={onClose}
        onSaved={onSaved}
      />
    );
  return (
    <div className="scrim">
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={t('resourceGrouping')}>
        <button className="drawer-close icon-button" onClick={onClose} aria-label={t('close')}>
          <X />
        </button>
        <h2>{t('resourceGrouping')}</h2>
        <h3>{resource.title}</h3>
        {current ? (
          <div role="alert">
            <p className="error-text">{current.error}</p>
            <button onClick={() => setAttempt(n => n + 1)}>{t('retry')}</button>
          </div>
        ) : (
          <p role="status">{t('loading')}</p>
        )}
      </aside>
    </div>
  );
}
function ResourceGroupingForm({
  resource,
  data,
  onReload,
  onClose,
  onSaved,
}: {
  resource: Resource;
  data: MemberPage;
  onReload: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[]>([]),
    [destination, setDestination] = useState<Resource | null>(null),
    [title, setTitle] = useState(resource.title),
    [query, setQuery] = useState(''),
    [preview, setPreview] = useState<Preview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const target = destination?.id || '';
  const selection = {
    revision: data.source.revision,
    file_ids: selected,
    target_id: target || null,
    target_revision: destination?.revision ?? null,
    title,
  };
  const members = useResourceMembers(data, query),
    matching = members.data?.items || [],
    pages = Math.max(1, Math.ceil((members.data?.total || 0) / 60)),
    currentPage = members.pageIndex;
  const previewRequest = useRef<AbortController | null>(null),
    [previewing, setPreviewing] = useState(false);
  const collector = useRef<AbortController | null>(null),
    [collecting, setCollecting] = useState(false),
    [progress, setProgress] = useState('');
  useEffect(
    () => () => {
      collector.current?.abort();
      previewRequest.current?.abort();
    },
    [],
  );
  const cancelPreview = () => {
    previewRequest.current?.abort();
    previewRequest.current = null;
    setPreviewing(false);
    setBusy(false);
  };
  const review = async (offset = 0, pin: Preview | null = null) => {
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreviewing(true);
    setBusy(true);
    setError('');
    try {
      const result = await previewGrouping<Preview>(
        resource.id,
        { selection, offset, ...(pin ? { digest: pin.digest, library_id: pin.library_id } : {}) },
        controller.signal,
      );
      if (!controller.signal.aborted && previewRequest.current === controller) {
        if (
          result.source.id !== resource.id ||
          result.offset !== offset ||
          result.selected_count !== selected.length ||
          !Array.isArray(result.items) ||
          result.items.length !== Math.min(60, result.selected_count - offset) ||
          new Set(result.items.map(f => f.id)).size !== result.items.length ||
          result.items.some(f => !selected.includes(f.id)) ||
          result.next_offset !== (offset + 60 < result.selected_count ? offset + 60 : null) ||
          !result.digest ||
          !result.library_id ||
          (pin && (result.digest !== pin.digest || result.library_id !== pin.library_id))
        )
          throw new Error('The grouping preview changed. Review it again.');
        setPreview(result);
      }
    } catch (e) {
      if (!controller.signal.aborted && previewRequest.current === controller)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (previewRequest.current === controller) {
        previewRequest.current = null;
        setPreviewing(false);
        setBusy(false);
      }
    }
  };
  const selectMatching = async () => {
    const controller = new AbortController();
    collector.current = controller;
    setBusy(true);
    setCollecting(true);
    setError('');
    try {
      const ids = await collectMatchingMemberIds(
        resource.id,
        query,
        data,
        controller.signal,
        (count, total) => setProgress(`${count} / ${total}`),
      );
      if (!controller.signal.aborted) setSelected(old => [...new Set([...old, ...ids])]);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (collector.current === controller) {
        collector.current = null;
        setBusy(false);
        setCollecting(false);
        setProgress('');
      }
    }
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="scrim">
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={t('resourceGrouping')}>
        <button
          className="drawer-close icon-button"
          disabled={busy && !collecting && !previewing}
          onClick={() => {
            collector.current?.abort();
            previewRequest.current?.abort();
            onClose();
          }}
          aria-label={t('close')}
        >
          <X />
        </button>
        <h2>{t('resourceGrouping')}</h2>
        <p>{t('resourceGroupingHint')}</p>
        <h3>{resource.title}</h3>
        {previewing && (
          <p role="status">
            {t('loading')} <button onClick={cancelPreview}>{t('cancel')}</button>
          </p>
        )}
        {!preview ? (
          <>
            <ResourceChoice source={resource} value={destination} onChange={setDestination} disabled={busy} />
            {!target && (
              <label>
                {t('resourceGroupTitle')}
                <input
                  value={title}
                  maxLength={200}
                  disabled={busy}
                  onChange={e => setTitle(e.target.value)}
                />
              </label>
            )}
            <label>
              {t('filterMemberFiles')}
              <input disabled={busy} value={query} onChange={e => setQuery(e.target.value)} />
            </label>
            <div className="inline">
              <button
                disabled={busy || members.loading || !!members.error || !matching.length}
                onClick={() => void selectMatching()}
              >
                {t('selectMatchingFiles')}
              </button>
              <button disabled={busy || !selected.length} onClick={() => setSelected([])}>
                {t('clearSelection')}
              </button>
              <span>
                {selected.length} / {data.file_count} {t('files')}
              </span>
            </div>
            {collecting && (
              <p role="status">
                {t('loading')} {progress}{' '}
                <button onClick={() => collector.current?.abort()}>{t('cancel')}</button>
              </p>
            )}
            {members.loading && <p role="status">{t('loading')}</p>}
            {members.error && (
              <div role="alert">
                <p>{members.error}</p>
                <button disabled={busy} onClick={onReload}>
                  {t('retry')}
                </button>
              </div>
            )}
            <div className="group-member-list">
              {matching.map(f => (
                <label className="checkbox-label" key={f.id}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={selected.includes(f.id)}
                    onChange={e =>
                      setSelected(e.target.checked ? [...selected, f.id] : selected.filter(id => id !== f.id))
                    }
                  />
                  <span className="path">
                    {f.relative}
                    <small>
                      {bytes(f.size)} · {t(f.availability)}
                    </small>
                  </span>
                </label>
              ))}
            </div>
            {pages > 1 && (
              <div className="inline source-member-pages">
                <button disabled={busy || members.loading || currentPage === 0} onClick={members.previous}>
                  {t('previousPage')}
                </button>
                <span>
                  {currentPage + 1} / {pages}
                </span>
                <button disabled={busy || members.loading || !members.data?.next} onClick={members.next}>
                  {t('nextPage')}
                </button>
              </div>
            )}
            <footer>
              <button
                className="primary"
                disabled={
                  busy || members.loading || !!members.error || !selected.length || (!target && !title.trim())
                }
                onClick={() => void review()}
              >
                {t('reviewGrouping')}
              </button>
            </footer>
          </>
        ) : (
          <>
            <p>
              <strong>{preview.source.title}</strong> → <strong>{preview.target_title}</strong>
            </p>
            <p>
              {preview.selected_count} {t('files')} · {bytes(preview.selected_bytes)}
            </p>
            <p className="path">{preview.target_relative || '.'}</p>
            <p>{t(preview.target ? 'existingGroupBindings' : 'newGroupBindings')}</p>
            <h4>{t('resourceReferences')}</h4>
            {(preview.target || preview.source).bindings.length ? (
              (preview.target || preview.source).bindings.map(b => (
                <p key={b.work_id}>
                  {b.work_title || b.work_id} · {b.edition_label || b.release_id || t('noEdition')} ·{' '}
                  {t('role_' + b.role)}
                </p>
              ))
            ) : (
              <p>{t('unmatched')}</p>
            )}
            <p>{t('groupRemaining', { count: preview.source.file_count - preview.selected_count })}</p>
            <p>
              {t('groupRetired', { plans: preview.retired_plans_count, jobs: preview.retired_jobs_count })}
            </p>
            <PreviewMembers
              preview={preview}
              disabled={busy || !!error}
              onPage={offset => void review(offset, preview)}
            />
            <footer>
              <button
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setError('');
                }}
              >
                {t('back')}
              </button>
              <button
                className="primary"
                disabled={busy || !!error}
                onClick={() =>
                  void run(async () => {
                    await api(`/resources/${encodeURIComponent(resource.id)}/regroup`, {
                      ...selection,
                      digest: preview.digest,
                    });
                    await onSaved();
                    onClose();
                  })
                }
              >
                {t('confirmGrouping')}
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
    </div>
  );
}

function PreviewMembers({
  preview,
  disabled,
  onPage,
}: {
  preview: Preview;
  disabled: boolean;
  onPage: (offset: number) => void;
}) {
  const { t } = useTranslation(),
    current = preview.offset / 60,
    pages = Math.max(1, Math.ceil(preview.selected_count / 60));
  return (
    <section className="group-preview-members">
      <div className="group-member-list">
        {preview.items.map(f => (
          <p className="path" key={f.id}>
            {f.relative}
          </p>
        ))}
      </div>
      {pages > 1 && (
        <div className="inline">
          <button disabled={disabled || current === 0} onClick={() => onPage(preview.offset - 60)}>
            {t('previousPage')}
          </button>
          <span aria-live="polite">
            {current + 1} / {pages}
          </span>
          <button
            disabled={disabled || preview.next_offset === null}
            onClick={() => onPage(preview.next_offset!)}
          >
            {t('nextPage')}
          </button>
        </div>
      )}
    </section>
  );
}
