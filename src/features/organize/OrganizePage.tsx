import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { useNavigation, type OrganizeStage } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import type { Resource } from '../../core/api';
import { PageBar } from '../../ui/PageBar';
import { useBatchRun } from './batchRun';
import { FileTree } from './FileTree';
import { FileStage } from './FileStage';
import { MatchStage } from './MatchStage';
import { OrganizePanel } from './OrganizePanel';
import { ResourceKindsDrawer } from './ResourceKindsDrawer';
import { StageBar } from './StageBar';
import { useBatch } from './useBatch';

/** The inbox of the collection: what arrived is matched to a work, then filed under it. */
export function OrganizePage() {
  const { t } = useTranslation();
  const { busy, canFile, canWrite, context, generation, jobPage, refresh, roots, summary } = useCatalog(),
    { open, previewMove } = useDialogs(),
    { openWork, organizeStatus, setOrganizeStatus, waiting } = useNavigation(),
    { safe } = usePreferences();
  const { run } = useBatchRun();
  const batch = useBatch(canFile, generation, !!run);
  const [kinds, setKinds] = useState(false);
  // Opened from the sidebar it starts where there is something to do, and then stays where it was left.
  const wanted: OrganizeStage = !canWrite
    ? 'all'
    : organizeStatus || (summary.unassigned ? 'unmatched' : 'to_file');
  const tree = canFile && context?.capabilities.file_tree;
  const stage = (wanted === 'to_file' && !canFile) || (wanted === 'tree' && !tree) ? 'all' : wanted;
  useEffect(() => {
    if (canWrite && !organizeStatus) setOrganizeStatus(stage);
  }, []);
  const go = (next: OrganizeStage) => {
    setOrganizeStatus(next);
    window.scrollTo(0, 0);
  };
  const toFile = batch.found?.items.length ?? 0;
  const filed = new Set(
    roots
      .filter(root => root.role === 'managed' || (!!root.path && root.path === batch.found?.managed_root))
      .map(root => root.id),
  );
  const dialogs = {
    onHistory: (resource: Resource) => open({ kind: 'matchHistory', resource }),
    onReferences: (resource: Resource) => open({ kind: 'references', resource }),
    onGroup: (resource: Resource) => open({ kind: 'regroup', resource }),
    onMatch: (resource: Resource) => open({ kind: 'match', resource }),
  };
  const onPreview = (resource: Resource) => previewMove(resource, batch.found?.managed_root);
  return (
    <>
      <PageBar title={t('organizeTitle')} />
      {canWrite && (
        <StageBar
          value={stage}
          onChange={go}
          stages={[
            {
              value: 'unmatched',
              label: t('stageMatch'),
              count: summary.unassigned,
              waiting: summary.unassigned > 0,
            },
            ...(canFile
              ? [
                  {
                    value: 'to_file' as const,
                    label: t('stageFile'),
                    count: batch.found ? (batch.found.more ? `${toFile}+` : toFile) : undefined,
                    waiting: toFile > 0,
                  },
                ]
              : []),
            { value: 'all', label: t('stageAll'), count: summary.resources },
            ...(tree ? [{ value: 'tree' as const, label: t('stageTree') }] : []),
          ]}
        />
      )}
      <div
        className="page organize-page"
        id="organize-stage"
        role={canWrite ? 'tabpanel' : undefined}
        aria-labelledby={canWrite ? 'stage-' + stage : undefined}
      >
        {stage === 'unmatched' ? (
          <MatchStage
            find={waiting}
            generation={generation}
            hideArt={safe}
            jobs={jobPage.items}
            roots={roots}
            toFile={toFile}
            onChanged={refresh}
            onNext={() => go(canFile ? 'to_file' : 'all')}
            {...dialogs}
          />
        ) : stage === 'to_file' ? (
          <FileStage
            found={batch.found}
            loadError={batch.error}
            hideArt={safe}
            unmatched={summary.unassigned}
            onReload={batch.reload}
            onChanged={refresh}
            onWork={openWork}
            onKinds={() => setKinds(true)}
            onUnmatched={() => go('unmatched')}
            onPreview={onPreview}
            {...dialogs}
          />
        ) : stage === 'tree' ? (
          <FileTree roots={roots} generation={generation} />
        ) : (
          <OrganizePanel
            canWrite={canWrite}
            generation={generation}
            busy={busy}
            roots={roots}
            filed={filed}
            byRole={context?.capabilities.resource_role_filter === true}
            onKinds={() => setKinds(true)}
            onPreview={canFile ? onPreview : undefined}
            {...dialogs}
          />
        )}
      </div>
      {kinds && (
        <ResourceKindsDrawer
          onClose={() => setKinds(false)}
          onChanged={async () => {
            await refresh();
            await batch.reload();
          }}
        />
      )}
    </>
  );
}
