import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isLocalDesktop } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { FolderField } from './FolderField';
import type { BackupMode } from './backup';
import { BackupModeField } from './BackupModeField';
import { messageOf } from './parts';

export function ExportDrawer({
  isOwner,
  onSaved,
  onClose,
}: {
  isOwner: boolean;
  onSaved: (path: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [destination, setDestination] = useState(''),
    [mode, setMode] = useState<BackupMode>('portable'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ path: string }>('/backups', { destination: destination.trim(), mode });
      await onSaved(result.path);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t('exportBackup')}
      locked={busy}
      onClose={onClose}
      footer={
        <Button
          type="submit"
          form="export-backup"
          variant="primary"
          loading={busy}
          disabled={!destination.trim() || (!isOwner && mode === 'full')}
        >
          {t('exportBackup')}
        </Button>
      }
    >
      <form
        id="export-backup"
        className="set-form"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
      >
        <FolderField
          label={t('backupDestination')}
          hint={t(isLocalDesktop() ? 'backupDestinationHint' : 'backupDestinationCoreHint')}
          value={destination}
          disabled={busy}
          onChange={setDestination}
          onError={setError}
        />
        <BackupModeField value={mode} isOwner={isOwner} disabled={busy} onChange={setMode} />
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
