import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { useOpenFiles } from '../work/useOpenFiles';
import { useQuickEdit } from '../work/useQuickEdit';
import { HomePanel } from './HomePanel';
import { InboxStrip } from './InboxStrip';

export function HomePage() {
  const { canFile, canWrite, generation, jobPage, roots, summary } = useCatalog(),
    { open } = useDialogs(),
    { go, openLibrary, openReference, openWork, setOrganizeStatus } = useNavigation(),
    { safe, titleMode } = usePreferences();
  const files = useOpenFiles(),
    edit = useQuickEdit();
  return (
    <HomePanel
      generation={generation}
      safe={safe}
      titleMode={titleMode}
      onSelect={openWork}
      onCollection={status => openLibrary(status)}
      onReference={openReference}
      onFiles={work => void files.open(work)}
      onStatus={canWrite ? (work, status) => edit(work, { status }) : undefined}
      onAddSource={canFile ? () => open({ kind: 'addSource' }) : undefined}
      inbox={
        canWrite && (
          <InboxStrip
            generation={generation}
            unmatched={summary.unassigned}
            running={jobPage.items.filter(j => ['running', 'queued', 'pausing'].includes(j.state)).length}
            offline={roots.filter(root => !root.online).map(root => root.label)}
            onMatch={() => {
              setOrganizeStatus('unmatched');
              go('organize');
            }}
            onFile={
              canFile
                ? () => {
                    setOrganizeStatus('to_file');
                    go('organize');
                  }
                : undefined
            }
            onTasks={() => go('tasks')}
            onSources={() => go('sources')}
          />
        )
      }
    />
  );
}
