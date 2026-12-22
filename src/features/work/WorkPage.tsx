import { VndbWork } from './VndbWork';
import { BangumiWork } from './BangumiWork';
import { VndbPairing } from './VndbPairing';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { usePreferences } from '../../app/preferences';
import { api, isDesktop, type Resource, type Work } from '../../core/api';
import type { DiscoveryQuery } from './discovery';
import { WorkActions } from './WorkActions';
import { WorkExperience } from './WorkExperience';
import { EditionsPanel } from './EditionsPanel';
import { QuickFiles } from './QuickFiles';
import { useWorkAssets } from './useWorkAssets';

type Conflict = { field: string; mine: unknown; provider: unknown };
const shown = (v: unknown) => (Array.isArray(v) ? v.join(', ') : String(v ?? ''));

/** One work: what it is, your own record of it, its files, and everything VNDB knows around it. */
export function WorkPage({
  work,
  crumb,
  initialSearch,
  onBack,
  onWork,
  onReload,
  onPatched,
}: {
  work: Work;
  crumb?: string;
  initialSearch?: DiscoveryQuery | null;
  onBack: () => void;
  onWork: (work: Work) => void;
  onReload: () => Promise<void>;
  /** Shows a change at once; the reload that follows confirms or corrects it. */
  onPatched: (work: Work) => void;
}) {
  const { t } = useTranslation();
  const { act: change, busy, canWrite, refresh: refreshCatalog, roots } = useCatalog(),
    { open, previewMove } = useDialogs(),
    { safe, titleMode } = usePreferences();
  const assets = useWorkAssets(work);
  const refresh = async () => {
    await Promise.all([refreshCatalog(), onReload()]);
  };
  const act = (fn: () => Promise<unknown>) =>
    change(async () => {
      try {
        await fn();
      } finally {
        await onReload();
      }
    });
  // Keep unsaved text and its original revision across background refreshes.
  const [draft, setDraft] = useState<{ notes: string; revision: number } | null>(null);
  // Refresh keeps manual values; where VNDB now says something else, the person chooses per field.
  const [conflicts, setConflicts] = useState<{ revision: number; items: Conflict[] } | null>(null);
  const [mapVersion, setMapVersion] = useState(0),
    [request, setRequest] = useState<{ kind: 'map'; resource: Resource } | { kind: 'copy' } | null>(null);
  const path = `/works/${encodeURIComponent(work.id)}`;
  const showFiles = () =>
    document.getElementById('work-files')?.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });

  const resolve = (item: Conflict, useProvider: boolean) =>
    void act(async () => {
      let revision = conflicts!.revision;
      if (useProvider)
        revision = (await api<{ revision: number }>(`${path}/metadata`, { revision, reset: [item.field] }))
          .revision;
      const items = conflicts!.items.filter(c => c.field !== item.field);
      setConflicts(items.length ? { revision, items } : null);
    });
  const update = (patch: Partial<Pick<Work, 'status' | 'favorite'>>) => {
    onPatched({ ...work, ...patch });
    void act(() => api(path, { revision: work.revision, ...patch }));
  };
  const rate = (rating: number | null) => {
    onPatched({ ...work, personal_rating: rating });
    void act(() => api('/vndb_sync/rating', { work_id: work.id, revision: work.revision, rating }));
  };
  const refreshMetadata = () =>
    void act(async () => {
      const result = await api<{ revision: number; conflicts?: Conflict[] }>(`${path}/refresh`, {
        revision: work.revision,
      });
      setConflicts(result.conflicts?.length ? { revision: result.revision, items: result.conflicts } : null);
    });
  const notesDirty = draft !== null && draft.notes !== work.notes;
  const extraAnchors = [
    { id: 'work-files', label: t('editionsFiles') },
    { id: 'work-notes', label: t('notes') },
  ];

  // A new VNDB pairing changes what the exploration sections load.
  return (
    <WorkExperience
      key={work.vndb_id || ''}
      work={work}
      crumb={crumb}
      canWrite={canWrite}
      safe={safe}
      titleMode={titleMode}
      initialSearch={initialSearch}
      onBack={onBack}
      onWork={onWork}
      extraAnchors={extraAnchors}
      aside={
        <QuickFiles
          key={mapVersion}
          work={work}
          resources={assets.data?.resources || null}
          roots={roots}
          onNeedsMapping={resource => {
            setRequest({ kind: 'map', resource });
            showFiles();
          }}
          onCopyToPc={
            isDesktop
              ? () => {
                  setRequest({ kind: 'copy' });
                  showFiles();
                }
              : undefined
          }
          onAll={showFiles}
        />
      }
      actions={({ spoilers, toggleSpoilers }) => (
        <WorkActions
          work={work}
          busy={busy}
          canWrite={canWrite}
          spoilers={spoilers}
          onSpoilers={toggleSpoilers}
          onUpdate={update}
          onRate={rate}
          onEdit={() => open({ kind: 'metadata', work })}
          onGroup={() => open({ kind: 'grouping', work })}
          onRefresh={work.vndb_id ? refreshMetadata : undefined}
        />
      )}
    >
      {!!work.same_work?.length && (
        <section className="section same-work">
          <h2>{t('sameWorkCards')}</h2>
          <p>{t('sameWorkHint')}</p>
          <div className="inline">
            {work.same_work.map(other => (
              <button
                key={other.id}
                disabled={busy}
                onClick={() =>
                  void act(async () => onWork(await api<Work>(`/works/${encodeURIComponent(other.id)}`)))
                }
              >
                {other.original_title || other.title}
                {other.released ? ` · ${other.released}` : ''}
                {other.vndb_release ? ` · ${t('remakeCard')}` : ''}
              </button>
            ))}
          </div>
        </section>
      )}
      {conflicts && (
        <section className="section refresh-conflicts" role="region" aria-label={t('refreshConflicts')}>
          <h2>{t('refreshConflicts')}</h2>
          <p>{t('refreshConflictsHint')}</p>
          {conflicts.items.map(item => (
            <div className="plan-item" key={item.field}>
              <strong>{t('field_' + item.field)}</strong>
              <p>
                {t('conflictMine')}: {shown(item.mine)}
              </p>
              <p>
                {t('conflictProvider')}: {shown(item.provider)}
              </p>
              <div className="inline">
                <button disabled={busy} onClick={() => resolve(item, false)}>
                  {t('keepMine')}
                </button>
                <button className="primary" disabled={busy} onClick={() => resolve(item, true)}>
                  {t('useProvider')}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}
      <EditionsPanel
        readOnly={!canWrite}
        work={work}
        roots={roots}
        assets={assets}
        mapVersion={mapVersion}
        onMapChanged={() => setMapVersion(v => v + 1)}
        onPreferenceChanged={refresh}
        onChanged={refresh}
        request={request}
        onRequestDone={() => setRequest(null)}
        onReferences={resource => open({ kind: 'references', resource })}
        onAcquire={resource => open({ kind: 'acquire', resource })}
        onOrganize={previewMove}
      />
      <section id="work-notes" className="section notes-section">
        <div className="section-title">
          <h2>{t('notes')}</h2>
          {notesDirty && <span className="pill notes-dirty">{t('unsavedChanges')}</span>}
        </div>
        <div className="notes-card">
          <textarea
            aria-label={t('notes')}
            readOnly={!canWrite}
            placeholder={t('notesPlaceholder')}
            value={draft?.notes ?? work.notes}
            onChange={e => setDraft({ notes: e.target.value, revision: draft?.revision ?? work.revision })}
          />
          {canWrite && (
            <div className="inline notes-actions">
              <button
                className={notesDirty ? 'primary' : undefined}
                disabled={busy || !notesDirty}
                onClick={() =>
                  void act(async () => {
                    await api(`/works/${encodeURIComponent(work.id)}`, {
                      revision: draft?.revision ?? work.revision,
                      notes: draft?.notes ?? work.notes,
                    });
                    setDraft(null);
                  })
                }
              >
                {t('save')}
              </button>
              {notesDirty && (
                <button disabled={busy} onClick={() => setDraft(null)}>
                  {t('cancel')}
                </button>
              )}
            </div>
          )}
        </div>
      </section>
      {canWrite && !work.vndb_id && work.resources === 0 && (
        <VndbPairing key={work.id + ':pair:' + work.revision} work={work} onChanged={refresh} />
      )}
      {canWrite && (
        <div className="sync-grid">
          <VndbWork
            key={work.id + ':vndb:' + work.revision}
            work={work}
            onChanged={refresh}
            onHidden={onBack}
          />
          <BangumiWork
            key={work.id + ':' + work.bangumi_id}
            work={work}
            onChanged={refresh}
            onHidden={onBack}
          />
        </div>
      )}
    </WorkExperience>
  );
}
