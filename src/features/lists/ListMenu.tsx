import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Folder, FolderPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MenuItem } from '../../ui/Menu';
import { useLists } from './ListsProvider';
import type { ListSummary } from './lists';

/** The menu of a list. Choosing the folder takes the place of the menu, so it needs no sheet of its own. */
export function ListMenu({
  list,
  close,
  children,
}: {
  /** Missing until the lists were read. */
  list: ListSummary | undefined;
  close: () => void;
  children: (folder: ReactNode) => ReactNode;
}) {
  const { t } = useTranslation(),
    { folders } = useLists();
  const [filing, setFiling] = useState(false);
  if (filing && list) return <FolderChoice list={list} close={close} />;
  return children(
    folders && list && (
      <MenuItem icon={<Folder size={16} />} onSelect={() => setFiling(true)}>
        {t('listFile')}
      </MenuItem>
    ),
  );
}

function FolderChoice({ list, close }: { list: ListSummary; close: () => void }) {
  const { t, i18n } = useTranslation(),
    { folders, file, open } = useLists();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector('button')?.focus(), []);
  const put = async (folder: string | null) => {
    if (folder === list.folder) return close();
    setBusy(true);
    setError('');
    try {
      await file(list, folder);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const names = new Intl.Collator(i18n.language, { numeric: true, sensitivity: 'base' });
  return (
    <div ref={box} className="folder-choice" role="group" aria-label={t('listFile')}>
      <p className="menu-heading">{t('listFile')}</p>
      <div>
        <MenuItem checked={!list.folder} disabled={busy} onSelect={() => void put(null)}>
          {t('listNoFolder')}
        </MenuItem>
        {[...(folders || [])]
          .sort((a, b) => names.compare(a.name, b.name))
          .map(folder => (
            <MenuItem
              key={folder.id}
              checked={list.folder === folder.id}
              disabled={busy}
              onSelect={() => void put(folder.id)}
            >
              {folder.name}
            </MenuItem>
          ))}
      </div>
      <hr />
      <MenuItem
        icon={<FolderPlus size={16} />}
        disabled={busy}
        onSelect={() => {
          close();
          open({ kind: 'folder', list });
        }}
      >
        {t('listFolderNewFor')}
      </MenuItem>
      {error && (
        <p className="menu-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
