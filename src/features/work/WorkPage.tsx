import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { usePreferences } from '../../app/preferences';
import { api, isDesktop, type Resource, type Work } from '../../core/api';
import { editWork } from '../../core/editWork';
import { Button } from '../../ui/Button';
import { useToast } from '../../ui/Feedback';
import { CopiesHere } from '../copies/CopiesHere';
import { dayName } from '../library/groups';
import { RemoveWorks } from '../library/RemoveWorks';
import { titleFor } from '../library/library';
import type { DiscoveryQuery } from './discovery';
import { FactPanel } from './Detail';
import { EditionsPanel, languageNames } from './EditionsPanel';
import { FolderMapping } from './FolderMapping';
import { LocalCopyPanel } from './LocalCopyPanel';
import { transferRunning } from './localCopy';
import { revealInFolder } from './localFolder';
import { NotesSection } from './NotesSection';
import { QuickFiles } from './QuickFiles';
import { RefreshConflicts, type Conflict } from './RefreshConflicts';
import { SyncSection } from './SyncRows';
import { transferPercent, useLocalTransfer } from './useLocalTransfer';
import { useWorkAssets, type WorkEditionSummary } from './useWorkAssets';
import { VndbPairing } from './VndbPairing';
import { WorkActions } from './WorkActions';
import { WorkTags } from './WorkTags';
import { WorkExperience } from './WorkExperience';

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
  const { t, i18n } = useTranslation(),
    toast = useToast();
  const {
      act: change,
      busy,
      canFile,
      canWrite,
      context,
      refresh: refreshCatalog,
      roots,
      reportError,
    } = useCatalog(),
    { open, previewMove } = useDialogs(),
    { safe, titleMode } = usePreferences();
  const assets = useWorkAssets(work);
  const files = (assets.data?.resources || []).filter(r => r.bindings.some(b => b.work_id === work.id));
  /** What the editions here have between them, each named once. */
  const allOf = (values: (edition: WorkEditionSummary) => string[] | undefined) => [
    ...new Set(
      (assets.data?.editions || []).filter(e => e.work_id === work.id).flatMap(e => values(e) || []),
    ),
  ];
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
  // Refresh keeps manual values; where VNDB now says something else, the person chooses per field.
  const [conflicts, setConflicts] = useState<{ revision: number; items: Conflict[] } | null>(null);
  const [mapVersion, setMapVersion] = useState(0),
    [mapping, setMapping] = useState<Resource | null>(null),
    [copying, setCopying] = useState(false),
    [removing, setRemoving] = useState(false),
    [unfold, setUnfold] = useState(0);
  const path = `/works/${encodeURIComponent(work.id)}`;
  const showFiles = () => {
    setUnfold(n => n + 1);
    document.getElementById('work-files')?.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  };

  const transfer = useLocalTransfer(),
    copyRunning = transferRunning(transfer.progress);
  const wasRunning = useRef(copyRunning);
  useEffect(() => {
    if (wasRunning.current && transfer.progress?.state === 'done' && !copying)
      toast(t('localCopyDone', { path: transfer.progress.output }));
    wasRunning.current = copyRunning;
  }, [copyRunning]);

  const ours = !transfer.work || transfer.work.id === work.id;
  const copyState = !ours
    ? undefined
    : copyRunning
      ? { text: `${t('localCopyState_' + transfer.progress!.state)} ${transferPercent(transfer.progress)}%` }
      : transfer.progress?.state === 'failed'
        ? { text: t('localCopyFailedShort'), failed: true }
        : undefined;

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
    void act(() => editWork(work, patch));
  };
  const rate = (rating: number | null) => {
    onPatched({ ...work, personal_rating: rating });
    void act(() => editWork(work, { personal_rating: rating }));
  };
  const refreshMetadata = () =>
    void act(async () => {
      const result = await api<{ revision: number; conflicts?: Conflict[] }>(`${path}/refresh`, {
        revision: work.revision,
      });
      setConflicts(result.conflicts?.length ? { revision: result.revision, items: result.conflicts } : null);
      if (!result.conflicts?.length) toast(t('metadataRefreshed'));
    });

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
      extraAnchors={[
        { id: 'work-files', label: t('editionsFiles') },
        ...(canWrite || work.notes ? [{ id: 'work-notes', label: t('notes') }] : []),
      ]}
      identify={
        canWrite &&
        (work.resources === 0 ? (
          <VndbPairing key={work.id + ':' + work.revision} work={work} onChanged={refresh} />
        ) : (
          <Button onClick={() => open({ kind: 'metadata', work, tab: 'sources' })}>
            {t('vndbPairFind')}
          </Button>
        ))
      }
      notices={
        <>
          {!!work.same_work?.length && (
            <section className="same-work">
              <h2>{t('sameWorkCards')}</h2>
              {work.same_work.map(other => (
                <Button
                  key={other.id}
                  size="s"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => onWork(await api<Work>(`/works/${encodeURIComponent(other.id)}`)))
                  }
                >
                  {[
                    other.original_title || other.title,
                    other.released,
                    other.vndb_release ? t('remakeCard') : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Button>
              ))}
            </section>
          )}
          {conflicts && <RefreshConflicts items={conflicts.items} busy={busy} onResolve={resolve} />}
        </>
      }
      files={
        <QuickFiles
          key={mapVersion}
          work={work}
          resources={assets.data?.resources || null}
          roots={roots}
          onNeedsMapping={setMapping}
          onCopyToPc={isDesktop ? () => setCopying(true) : undefined}
          copyState={copyState}
          here={isDesktop && context && <CopiesHere library={context.library.id} work={work} />}
          onAll={showFiles}
        />
      }
      facts={
        <>
          <FactPanel
            title={t('detailsTitle')}
            facts={[
              [t('knownNames'), work.aliases?.filter(Boolean).join('、')],
              [
                t('editionLanguages'),
                languageNames(
                  allOf(e => e.languages),
                  i18n.language,
                ),
              ],
              [t('editionPlatforms'), allOf(e => e.platforms).join('、')],
              [t('addedOn'), work.added_at ? dayName(work.added_at, i18n.language) : ''],
            ]}
          />
          {canWrite && <SyncSection work={work} onChanged={refresh} onHidden={onBack} />}
        </>
      }
      tags={
        <WorkTags
          work={work}
          title={titleFor(work, titleMode)}
          canEdit={canWrite && !!context?.capabilities.tag_batches}
          onChanged={refresh}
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
          onRemove={context?.capabilities.remove_works ? () => setRemoving(true) : undefined}
        />
      )}
    >
      <EditionsPanel
        readOnly={!canWrite}
        work={work}
        roots={roots}
        assets={assets}
        unfold={unfold}
        onChanged={refresh}
        onCopy={isDesktop ? () => setCopying(true) : undefined}
        onMap={setMapping}
        onReferences={resource => open({ kind: 'references', resource })}
        onAcquire={canFile ? resource => open({ kind: 'acquire', resource }) : undefined}
        onOrganize={canFile ? previewMove : undefined}
      />
      <NotesSection key={'notes:' + work.id} work={work} canWrite={canWrite} busy={busy} act={act} />
      {copying && (
        <LocalCopyPanel
          work={work}
          resources={files}
          roots={roots}
          library={context?.library.id || ''}
          onClose={() => setCopying(false)}
          onMap={setMapping}
        />
      )}
      {removing && (
        <RemoveWorks
          ids={[work.id]}
          title={titleFor(work, titleMode)}
          files={work.resources}
          onClose={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false);
            onBack();
          }}
        />
      )}
      {mapping && (
        <FolderMapping
          resource={mapping}
          roots={roots}
          onClose={() => setMapping(null)}
          onSaved={next => {
            setMapping(null);
            setMapVersion(v => v + 1);
            // From the copy sheet the next step is there; otherwise the folder was what they came for.
            if (next && !copying) void revealInFolder(next).catch(reportError);
          }}
        />
      )}
    </WorkExperience>
  );
}
