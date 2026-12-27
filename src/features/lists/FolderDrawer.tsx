import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import type { ListFolder } from './lists';

/** The name of a folder: a new one, or one being renamed. */
export function FolderDrawer({
  folder,
  onClose,
  onSaved,
}: {
  folder?: ListFolder;
  onClose: () => void;
  onSaved: (folder: ListFolder) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(folder?.name || ''),
    // Kept, so trying again after a failure does not make a second folder.
    [id] = useState(() => folder?.id || crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api(`/list-folders/${encodeURIComponent(id)}`, { action: 'save', name: name.trim() });
      await onSaved({ id, name: name.trim() });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t(folder ? 'listFolderRename' : 'listFolderNew')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" form="list-folder" loading={busy} disabled={!name.trim()}>
            {t(folder ? 'save' : 'listFolderCreate')}
          </Button>
        </>
      }
    >
      <form
        id="list-folder"
        className="list-form"
        onSubmit={e => {
          e.preventDefault();
          if (name.trim()) void save();
        }}
      >
        <label>
          {t('listFolderName')}
          <input
            data-autofocus
            required
            maxLength={80}
            disabled={busy}
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </label>
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
