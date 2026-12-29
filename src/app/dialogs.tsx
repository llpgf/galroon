import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  folder,
  isLocalDesktop,
  type Job,
  type Plan,
  type Resource,
  type Root,
  type Work,
} from '../core/api';
import { AcquireDrawer } from '../features/organize/AcquireDrawer';
import { whenIdle } from '../features/organize/organizeBatch';
import { OrganizeDrawer } from '../features/organize/OrganizeDrawer';
import { PlanDrawer } from '../features/organize/PlanDrawer';
import { MatchDrawer } from '../features/organize/MatchDrawer';
import { ResumeDrawer } from '../features/activity/ResumeDrawer';
import { AddSourceDrawer } from '../features/sources/AddSourceDrawer';
import { ScanDrawer } from '../features/sources/ScanDrawer';
import { useCatalog } from './catalog';
import { lazyPanel } from './lazyPanel';

const MatchHistory = lazyPanel(() => import('../features/organize/MatchHistory').then(m => m.MatchHistory));
const ResourceGrouping = lazyPanel(() =>
  import('../features/organize/ResourceGrouping').then(m => m.ResourceGrouping),
);
const ResourceReferences = lazyPanel(() =>
  import('../features/organize/ResourceReferences').then(m => m.ResourceReferences),
);
const SourceRemap = lazyPanel(() => import('../features/sources/SourceRemap').then(m => m.SourceRemap));
const SourceRemove = lazyPanel(() => import('../features/sources/SourceRemove').then(m => m.SourceRemove));
const GroupingEditor = lazyPanel(() => import('../features/work/GroupingEditor').then(m => m.GroupingEditor));
const MetadataEditor = lazyPanel(() => import('../features/work/MetadataEditor').then(m => m.MetadataEditor));

export type Dialog =
  | { kind: 'addSource' }
  | { kind: 'scan'; root: Root; exclude?: string[] }
  | { kind: 'remap'; root: Root }
  | { kind: 'removeSource'; root: Root }
  /** Without a resource this adds a work by hand. */
  | { kind: 'match'; resource?: Resource }
  | { kind: 'matchHistory'; resource: Pick<Resource, 'id' | 'title' | 'path'> }
  | { kind: 'organize'; resource: Resource }
  | { kind: 'plan'; plan: Plan }
  | { kind: 'acquire'; resource: Resource }
  | { kind: 'regroup'; resource: Resource }
  | { kind: 'references'; resource: Resource }
  | { kind: 'resume'; job: Job; changed: () => Promise<void> }
  | { kind: 'grouping'; work: Work }
  | { kind: 'metadata'; work: Work; tab?: 'sources' };

type Dialogs = {
  open: (dialog: Dialog) => void;
  close: () => void;
  /**
   * Shows the plan for moving a resource, for review. Nothing moves before approval. Asks where to unless the
   * destination is known already.
   */
  previewMove: (resource: Resource, destination?: string | null) => void;
  lastPlan: Plan | null;
};
const DialogContext = createContext<Dialogs | null>(null);
export function useDialogs() {
  const value = useContext(DialogContext);
  if (!value) throw new Error('useDialogs outside DialogProvider');
  return value;
}

/** One task sheet at a time, opened from anywhere. */
export function DialogProvider({ children }: { children: ReactNode }) {
  const { act, refresh, touch } = useCatalog();
  const { i18n } = useTranslation();
  const [dialog, setDialog] = useState<Dialog | null>(null),
    [lastPlan, setLastPlan] = useState<Plan | null>(null);
  const open = useCallback((next: Dialog) => {
    if (next.kind === 'plan') setLastPlan(next.plan);
    setDialog(next);
  }, []);
  const close = useCallback(() => setDialog(null), []);
  const previewMove = (resource: Resource, known?: string | null) => {
    if (!known && !isLocalDesktop()) return open({ kind: 'organize', resource });
    void act(async () => {
      const destination = known || (await folder());
      if (destination)
        open({
          kind: 'plan',
          plan: await whenIdle<Plan>('/plans/organize', {
            resource_id: resource.id,
            destination,
            language: i18n.language,
          }),
        });
    });
  };
  return (
    <DialogContext.Provider value={{ open, close, previewMove, lastPlan }}>
      {children}
      {dialog?.kind === 'addSource' && <AddSourceDrawer onClose={close} />}
      {dialog?.kind === 'scan' && <ScanDrawer root={dialog.root} exclude={dialog.exclude} onClose={close} />}
      {dialog?.kind === 'match' && (
        <MatchDrawer key={dialog.resource?.id || 'manual'} resource={dialog.resource} onClose={close} />
      )}
      {dialog?.kind === 'organize' && <OrganizeDrawer resource={dialog.resource} onClose={close} />}
      {dialog?.kind === 'plan' && <PlanDrawer key={dialog.plan.id} plan={dialog.plan} onClose={close} />}
      {dialog?.kind === 'acquire' && <AcquireDrawer resource={dialog.resource} onClose={close} />}
      {dialog?.kind === 'resume' && (
        <ResumeDrawer job={dialog.job} changed={dialog.changed} onClose={close} />
      )}
      {dialog?.kind === 'matchHistory' && <MatchHistory resource={dialog.resource} onClose={close} />}
      {dialog?.kind === 'regroup' && (
        <ResourceGrouping resource={dialog.resource} onClose={close} onSaved={refresh} />
      )}
      {dialog?.kind === 'references' && (
        <ResourceReferences resource={dialog.resource} onClose={close} onSaved={refresh} />
      )}
      {dialog?.kind === 'remap' && <SourceRemap root={dialog.root} onClose={close} onSaved={refresh} />}
      {dialog?.kind === 'removeSource' && (
        <SourceRemove root={dialog.root} onClose={close} onSaved={refresh} />
      )}
      {dialog?.kind === 'grouping' && <GroupingEditor work={dialog.work} onClose={close} onSaved={refresh} />}
      {dialog?.kind === 'metadata' && (
        <MetadataEditor
          work={dialog.work}
          initialTab={dialog.tab}
          onClose={close}
          onSaved={async () => {
            touch();
            await refresh();
          }}
        />
      )}
    </DialogContext.Provider>
  );
}
