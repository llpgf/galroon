import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { useOpenFiles } from '../work/useOpenFiles';
import { useQuickEdit } from '../work/useQuickEdit';
import { LibraryBrowser } from './LibraryBrowser';

export function LibraryPage({ active }: { active: boolean }) {
  const { canFile, canWrite, generation } = useCatalog(),
    { open } = useDialogs(),
    { library, setLibrary, openWork } = useNavigation(),
    { safe, titleMode, setTitleMode } = usePreferences();
  const files = useOpenFiles(),
    edit = useQuickEdit();
  return (
    <LibraryBrowser
      active={active}
      seed={library.seed}
      generation={generation}
      query={library.query}
      setQuery={query => setLibrary({ query })}
      status={library.status}
      setStatus={status => setLibrary({ status })}
      safe={safe}
      canWrite={canWrite}
      onAdd={() => open({ kind: 'match' })}
      onSource={canFile ? () => open({ kind: 'addSource' }) : undefined}
      onSelect={openWork}
      onFiles={work => void files.open(work)}
      onStatus={canWrite ? (work, status) => edit(work, { status }) : undefined}
      titleMode={titleMode}
      setTitleMode={setTitleMode}
    />
  );
}
