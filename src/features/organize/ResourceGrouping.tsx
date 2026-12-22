import { useResourceMembers } from './useResourceMembers';
import { memberPagePath, collectMatchingMemberIds, type MemberPage } from './resourceMemberSelection';
import { ResourceChoice } from './ResourceChoice';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, Search } from 'lucide-react';
import { api, readApi, previewGrouping, bytes, type Resource, type Binding } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton } from '../../ui/Feedback';
import { Pager } from './Pager';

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
/** Splits files out of a group or joins them to another one in the collection. No file moves. */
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
    <Drawer wide title={t('resourceGrouping')} subtitle={resource.title} onClose={onClose}>
      {current ? (
        <Notice
          tone="danger"
          action={
            <Button size="s" onClick={() => setAttempt(n => n + 1)}>
              {t('retry')}
            </Button>
          }
        >
          {current.error}
        </Notice>
      ) : (
        <Skeleton className="skeleton-row" count={5} />
      )}
    </Drawer>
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
    pages = Math.max(1, Math.ceil((members.data?.total || 0) / 60));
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
  const shut = () => {
    collector.current?.abort();
    previewRequest.current?.abort();
    onClose();
  };
  const all = pages === 1 && matching.length > 0 && matching.every(f => selected.includes(f.id));
  const footer = preview ? (
    <>
      <Button
        disabled={busy}
        onClick={() => {
          setPreview(null);
          setError('');
        }}
      >
        {t('back')}
      </Button>
      <Button
        variant="primary"
        loading={busy && !previewing}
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
      </Button>
    </>
  ) : (
    <>
      <span className="sheet-count">
        {t('groupSelected', { count: selected.length, total: data.file_count })}
      </span>
      {(collecting || previewing) && (
        <Button variant="quiet" onClick={() => (collecting ? collector.current?.abort() : cancelPreview())}>
          {t('cancel')} {progress}
        </Button>
      )}
      <Button
        variant="primary"
        loading={previewing}
        disabled={
          busy || members.loading || !!members.error || !selected.length || (!target && !title.trim())
        }
        onClick={() => void review()}
      >
        {t('reviewGrouping')}
      </Button>
    </>
  );
  const kept = preview ? (preview.target || preview.source).bindings : [];
  return (
    <Drawer
      wide
      title={t('resourceGrouping')}
      subtitle={resource.title}
      locked={busy && !collecting && !previewing}
      onClose={shut}
      footer={footer}
    >
      {error && <Notice tone="danger">{coreText(t, error)}</Notice>}
      {!preview ? (
        <>
          <p className="hint">{t('resourceGroupingHint')}</p>
          <section className="group-files">
            <h3>{t('groupStepFiles')}</h3>
            <div className="group-tools">
              <span className="finder-field">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  aria-label={t('filterMemberFiles')}
                  placeholder={t('filterMemberFiles')}
                  disabled={busy}
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
              </span>
              <Button
                size="s"
                variant="quiet"
                disabled={busy || members.loading || !!members.error || !matching.length || all}
                onClick={() => void selectMatching()}
              >
                {t('selectMatchingFiles')}
              </Button>
              <Button
                size="s"
                variant="quiet"
                disabled={busy || !selected.length}
                onClick={() => setSelected([])}
              >
                {t('clearSelection')}
              </Button>
            </div>
            {members.error && (
              <Notice
                tone="danger"
                action={
                  <Button size="s" disabled={busy} onClick={onReload}>
                    {t('retry')}
                  </Button>
                }
              >
                {members.error}
              </Notice>
            )}
            <div className="choice-list" aria-busy={members.loading}>
              {matching.map(f => (
                <label className="choice-row" key={f.id}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={selected.includes(f.id)}
                    onChange={e =>
                      setSelected(e.target.checked ? [...selected, f.id] : selected.filter(id => id !== f.id))
                    }
                  />
                  <span className="choose-text mono" title={f.relative}>
                    {f.relative}
                  </span>
                  {f.availability !== 'present' && <small>{t(f.availability)}</small>}
                  <span className="file-size">{bytes(f.size)}</span>
                </label>
              ))}
            </div>
            <Pager page={members} label={t('groupStepFiles')} pages={pages} disabled={busy} />
          </section>
          <ResourceChoice source={resource} value={destination} onChange={setDestination} disabled={busy} />
          {!target && (
            <label>
              {t('resourceGroupTitle')}
              <input value={title} maxLength={200} disabled={busy} onChange={e => setTitle(e.target.value)} />
            </label>
          )}
        </>
      ) : (
        <>
          <dl className="plan-route">
            <div>
              <dt>{t('from')}</dt>
              <dd>{preview.source.title}</dd>
            </div>
            <ArrowDown size={16} aria-hidden="true" />
            <div>
              <dt>{t('to')}</dt>
              <dd>
                {preview.target_title}
                <small>{preview.target_relative || '.'}</small>
              </dd>
            </div>
          </dl>
          <PreviewMembers
            preview={preview}
            disabled={busy || !!error}
            onPage={offset => void review(offset, preview)}
          />
          <section className="group-result">
            <h3>{t('resourceReferences')}</h3>
            {kept.length ? (
              <ul>
                {kept.map(b => (
                  <li key={b.work_id}>
                    <strong>{b.work_title || b.work_id}</strong>
                    <small>
                      {b.edition_label || b.release_id || t('noEdition')} · {t('role_' + b.role)}
                    </small>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t('unmatched')}</p>
            )}
            <p className="hint">{t(preview.target ? 'existingGroupBindings' : 'newGroupBindings')}</p>
            <p className="hint">
              {t('groupRemaining', { count: preview.source.file_count - preview.selected_count })}
            </p>
            {preview.retired_plans_count + preview.retired_jobs_count > 0 && (
              <Notice tone="warn">
                {t('groupRetired', {
                  plans: preview.retired_plans_count,
                  jobs: preview.retired_jobs_count,
                })}
              </Notice>
            )}
          </section>
        </>
      )}
    </Drawer>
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
  const { t } = useTranslation();
  return (
    <section className="plan-files">
      <header>
        <h3>{t('filesCount', { count: preview.selected_count })}</h3>
        <span className="file-size">{bytes(preview.selected_bytes)}</span>
      </header>
      <ul>
        {preview.items.map(f => (
          <li key={f.id}>
            <span title={f.relative}>{f.relative}</span>
            <span className="file-size">{bytes(f.size)}</span>
          </li>
        ))}
      </ul>
      <Pager
        label={t('from')}
        pages={Math.max(1, Math.ceil(preview.selected_count / 60))}
        page={{
          data: { next: preview.next_offset === null ? null : 'next' },
          loading: disabled,
          pageIndex: preview.offset / 60,
          next: () => onPage(preview.next_offset!),
          previous: () => onPage(preview.offset - 60),
        }}
      />
    </section>
  );
}
