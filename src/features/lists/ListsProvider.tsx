import { createContext, useContext, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { lazyPanel } from '../../app/lazyPanel';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { api, type Work } from '../../core/api';
import { useStored } from '../../core/storage';
import { useToast } from '../../ui/Feedback';
import { useMedia } from '../../ui/useMedia';
import { DeleteListDrawer } from './DeleteListDrawer';
import { FolderDrawer } from './FolderDrawer';
import {
  faceKeys,
  LISTS_BY_NAME,
  useListIndex,
  useReceipts,
  useWorksByKey,
  type ListFolder,
  type ListSortKey,
  type ListSummary,
  type Sorting,
} from './lists';
import { ListsReload } from './listsReload';
import { ListDetailsDrawer } from './ListDetailsDrawer';
import { formatSort, parseSort } from './listView';
import type { SmartList } from './smartLists';

const loadRules = () => import('./SmartListDrawer').then(m => m.SmartListDrawer);
/** The rule editor is large, so it is fetched once someone looks at the menu that leads to it. */
export const prepareRules = () => void loadRules().catch(() => {});
const SmartListDrawer = lazyPanel(loadRules);

type Task =
  | { kind: 'manual' | 'smart' }
  | { kind: 'edit' | 'copy' | 'delete'; list: ListSummary }
  | { kind: 'rules'; list: SmartList }
  /** A folder to rename; without one a new folder, for this list if there is one. */
  | { kind: 'folder'; folder?: ListFolder; list?: ListSummary };
type SideView = 'compact' | 'thumbs';
type Lists = {
  /** Every list, the deleted ones included; null until they were read once. */
  lists: ListSummary[] | null;
  /** Null while Core can't keep folders, dates and pictures of lists. */
  folders: ListFolder[] | null;
  works: ReadonlyMap<string, Work>;
  error: string;
  reload: () => void;
  /** Whether the sidebar has room for the lists themselves. */
  beside: boolean;
  side: {
    view: SideView;
    setView: (view: SideView) => void;
    sort: Sorting<ListSortKey>;
    setSort: (sort: Sorting<ListSortKey>) => void;
    /** Folders that are shut in the sidebar. */
    shut: string[];
    toggle: (folder: string) => void;
  };
  /** Starts a list, or opens the sheet to edit, copy or delete one. */
  open: (task: Exclude<Task, { kind: 'rules' }>) => void;
  pin: (list: ListSummary, pinned: boolean) => void;
  /** These three fail to whoever called them, who shows it where it was asked for. */
  file: (list: ListSummary, folder: string | null) => Promise<void>;
  setCover: (list: ListSummary, cover: string | null) => Promise<void>;
  removeFolder: (folder: ListFolder) => Promise<void>;
};
const ListsContext = createContext<Lists | null>(null);
export function useLists() {
  const value = useContext(ListsContext);
  if (!value) throw new Error('useLists outside ListsProvider');
  return value;
}
export const LIST_SORTS: ListSortKey[] = ['name', 'count', 'modified'];
export const parseListSort = (saved: string | null) => parseSort(saved, LIST_SORTS) || LISTS_BY_NAME;
const smartPath = (id: string) => `/smart-lists/${encodeURIComponent(id)}`;

/** The lists the sidebar and the overview share, and what can be done to one from either. */
export function ListsProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation(),
    toast = useToast();
  const { canWrite, generation } = useCatalog(),
    { route, reference, profile, openList } = useNavigation(),
    { safe, sidebarOpen } = usePreferences();
  const post = useReceipts();
  const beside = useMedia('(min-width: 761px)') && sidebarOpen;
  const [view, setView] = useStored<SideView>('galroon.sideLists.view', s =>
    s === 'thumbs' ? 'thumbs' : 'compact',
  );
  const [savedSort, setSavedSort] = useStored<string>('galroon.sideLists.sort', s =>
    formatSort(parseListSort(s)),
  );
  const sort = parseListSort(savedSort);
  const [savedShut, setSavedShut] = useStored<string>('galroon.sideLists.shut', s => s || '');
  const shut = savedShut.split(',').filter(Boolean);
  const overview = route.view === 'lists' && !route.list && !route.work && !reference && !profile;
  const pictures = overview || (beside && view === 'thumbs' && !safe);
  const { lists, folders, error, reload } = useListIndex(
    canWrite,
    generation,
    beside || route.view === 'lists',
    overview || (beside && (view === 'thumbs' || sort.key === 'count')),
  );
  const { works } = useWorksByKey(
    (lists || []).flatMap(list => (list.deleted ? [] : faceKeys(list))),
    generation,
    pictures,
  );
  const [task, setTask] = useState<Task | null>(null),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('');
  const attempt = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setFailure('');
    try {
      await work();
      return true;
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
      reload();
    }
  };
  const close = () => {
    setTask(null);
    setFailure('');
  };
  const open: Lists['open'] = next => {
    setFailure('');
    if (next.kind !== 'edit' || !next.list.smart) return setTask(next);
    // The overview knows a smart list by name only; its rules are read when they are needed.
    void attempt(async () => setTask({ kind: 'rules', list: await api<SmartList>(smartPath(next.list.id)) }));
  };
  const pin: Lists['pin'] = (list, pinned) =>
    void attempt(async () => {
      if (!list.smart) {
        const { name, description, revision } = list;
        return post(`/lists/${encodeURIComponent(list.id)}`, {
          revision,
          edit: { action: 'update', name, description, pinned },
        });
      }
      const { name, description, definition, revision } = await api<SmartList>(smartPath(list.id));
      return post(smartPath(list.id), {
        revision,
        edit: { action: 'save', name, description, pinned, definition },
      });
    });
  const arrange = async (list: ListSummary, change: object) => {
    await api(`/list-shelf/${encodeURIComponent(list.id)}`, { ...change, smart: list.smart });
    reload();
  };
  const file: Lists['file'] = async (list, folder) => {
    await arrange(list, { action: 'file', folder_id: folder });
    const name = folders?.find(({ id }) => id === folder)?.name;
    toast(name ? t('listFiled', { name }) : t('listUnfiled'));
  };
  const remove = async (list: ListSummary) => {
    const path = list.smart ? smartPath(list.id) : `/lists/${encodeURIComponent(list.id)}`;
    if (!(await attempt(() => post(path, { revision: list.revision, edit: { action: 'delete' } })))) return;
    close();
    toast(t('listDeletedToast', { name: list.name }));
  };
  const saved = (id: string, smart: boolean) => {
    const made = task?.kind === 'manual' || task?.kind === 'smart' || task?.kind === 'copy';
    if (made) toast(t(task.kind === 'copy' ? 'listCopied' : 'listCreated'));
    close();
    reload();
    if (made) openList({ id, smart });
  };
  const value: Lists = {
    lists,
    folders,
    works,
    // While a sheet is open it shows its own failure.
    error: error || (task ? '' : failure),
    reload: () => {
      setFailure('');
      reload();
    },
    beside,
    side: {
      view,
      setView,
      sort,
      setSort: next => setSavedSort(formatSort(next)),
      shut,
      toggle: folder =>
        setSavedShut((shut.includes(folder) ? shut.filter(id => id !== folder) : [...shut, folder]).join()),
    },
    open,
    pin,
    file,
    setCover: (list, cover) => arrange(list, { action: 'cover', cover }),
    removeFolder: async folder => {
      await api(`/list-folders/${encodeURIComponent(folder.id)}`, { action: 'delete' });
      reload();
      toast(t('listFolderDeleted', { name: folder.name }));
    },
  };
  return (
    <ListsContext.Provider value={value}>
      <ListsReload.Provider value={reload}>
        {children}
        {task?.kind === 'manual' && <ListDetailsDrawer onClose={close} onSaved={id => saved(id, false)} />}
        {(task?.kind === 'edit' || task?.kind === 'copy') && (
          <ListDetailsDrawer
            list={{ ...task.list, total: task.list.count ?? 0 }}
            copy={task.kind === 'copy'}
            onClose={close}
            onSaved={id => saved(id, false)}
          />
        )}
        {(task?.kind === 'smart' || task?.kind === 'rules') && (
          <SmartListDrawer
            list={task.kind === 'rules' ? task.list : undefined}
            onClose={close}
            onSaved={id => saved(id, true)}
          />
        )}
        {task?.kind === 'folder' && (
          <FolderDrawer
            folder={task.folder}
            onClose={close}
            onSaved={async folder => {
              if (task.list) await arrange(task.list, { action: 'file', folder_id: folder.id });
              else reload();
              toast(t(task.folder ? 'listFolderRenamed' : 'listFolderMade', { name: folder.name }));
              close();
            }}
          />
        )}
        {task?.kind === 'delete' && (
          <DeleteListDrawer
            name={task.list.name}
            count={task.list.smart ? undefined : (task.list.count ?? 0)}
            busy={busy}
            error={failure}
            onClose={close}
            onDelete={() => void remove(task.list)}
          />
        )}
      </ListsReload.Provider>
    </ListsContext.Provider>
  );
}
