import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { useToast } from '../../ui/Feedback';
import { useOpenFiles } from '../work/useOpenFiles';
import { useQuickEdit } from '../work/useQuickEdit';
import { useProgressBatch } from './useProgressBatch';
import { LibraryBrowser } from './LibraryBrowser';

export function LibraryPage({ active }: { active: boolean }) {
  const { canFile, canWrite, context, generation } = useCatalog(),
    { open } = useDialogs(),
    { go, library, setLibrary, openList, openWork } = useNavigation(),
    { safe, titleMode, setTitleMode } = usePreferences();
  const { t } = useTranslation(),
    toast = useToast();
  const files = useOpenFiles(),
    edit = useQuickEdit(),
    several = useProgressBatch();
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
      canTag={canWrite && !!context?.capabilities.tag_batches}
      onProgress={
        canWrite && context?.capabilities.progress_batches
          ? (ids, patch) => void several(ids, patch)
          : undefined
      }
      canRemove={canWrite && !!context?.capabilities.remove_works}
      canMatchAll={!!context?.capabilities.tag_match_all}
      byFiles={!!context?.capabilities.browse_by_files}
      onAdd={() => open({ kind: 'match' })}
      onSource={canFile ? () => open({ kind: 'addSource' }) : undefined}
      onManageTags={() => go('tags')}
      onListed={id => {
        toast(t('listCreated'));
        openList({ id, smart: true });
      }}
      onSelect={openWork}
      onFiles={work => void files.open(work)}
      onStatus={canWrite ? (work, status) => edit(work, { status }) : undefined}
      titleMode={titleMode}
      setTitleMode={setTitleMode}
    />
  );
}
