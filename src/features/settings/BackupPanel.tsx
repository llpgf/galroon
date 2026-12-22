import { useEffect, useState } from 'react';
import { ArchiveRestore, MoreHorizontal, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { plainPath } from '../../ui/PathText';
import { api, deleteApi, isLocalDesktop } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Notice, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import {
  backupSize,
  type BackupMode,
  type BackupOrigin,
  type BackupRecord,
  type BackupScheduleState,
} from './backup';
import { BackupSchedule } from './BackupSchedule';
import { ExportDrawer } from './ExportDrawer';
import { RestoreDrawer } from './RestoreDrawer';
import { Confirm, SettingsGroup, SettingsRow, messageOf, when } from './parts';

const SHOWN = 5;
export function BackupPanel({
  onRestored,
  allowRestore = true,
  isOwner,
  initialHistory,
  initialSchedule = null,
}: {
  onRestored: () => Promise<void>;
  allowRestore?: boolean;
  isOwner?: boolean;
  initialHistory?: BackupRecord[];
  initialSchedule?: BackupScheduleState | null;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const owner = isOwner ?? allowRestore;
  const restorable = isLocalDesktop() && allowRestore;
  const [history, setHistory] = useState<BackupRecord[]>(initialHistory ?? []),
    [historyError, setHistoryError] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [all, setAll] = useState(false),
    [deleting, setDeleting] = useState<string | null>(null),
    [refresh, setRefresh] = useState(0),
    [sheet, setSheet] = useState<{ kind: 'export' } | { kind: 'restore'; path: string } | null>(null);
  const loadHistory = async () => {
    try {
      setHistory(await api<BackupRecord[]>('/backups'));
      setHistoryError('');
    } catch (e) {
      setHistoryError(messageOf(e));
    }
  };
  useEffect(() => {
    void loadHistory();
  }, []);
  const remove = async (item: BackupRecord) => {
    setBusy(true);
    setError('');
    try {
      await deleteApi<{ deleted: boolean }>(`/backups/${encodeURIComponent(item.id)}`);
      setDeleting(null);
      toast(t('backupDeletedDone'));
      await loadHistory();
      setRefresh(n => n + 1);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const shown = all ? history : history.slice(0, SHOWN);
  return (
    <>
      <BackupSchedule
        isOwner={owner}
        refreshToken={refresh}
        initialSchedule={initialSchedule}
        onChanged={loadHistory}
      />
      <SettingsGroup
        title={t('recentBackups')}
        hint={t('backupHint')}
        actions={
          <>
            <IconButton
              size="s"
              label={t('refreshBackupHistory')}
              disabled={busy}
              onClick={() => {
                setRefresh(n => n + 1);
                void loadHistory();
              }}
            >
              <RefreshCw size={15} />
            </IconButton>
            <Button size="s" onClick={() => setSheet({ kind: 'export' })}>
              {t('exportBackup')}
            </Button>
          </>
        }
      >
        {historyError && <Notice tone="danger">{historyError}</Notice>}
        {error && <Notice tone="danger">{error}</Notice>}
        {!history.length && !historyError && <p className="set-none">{t('backupNone')}</p>}
        {shown.map(item => {
          const origin: BackupOrigin = item.origin ?? item.manifest.origin ?? 'manual';
          const mode: BackupMode = item.mode ?? item.manifest.mode ?? 'portable';
          const deleted = item.deleted === true;
          const removable = origin === 'manual' && !deleted;
          return (
            <SettingsRow
              key={item.id}
              className={deleted ? 'set-gone' : ''}
              title={
                <>
                  {when(item.created)}
                  <span className="set-tag">{t(`backupOrigin_${origin}`)}</span>
                  {mode === 'full' && <span className="set-tag">{t('backupMode_full')}</span>}
                  {deleted && <span className="set-tag">{t('backupDeleted')}</span>}
                </>
              }
              hint={
                <span className="set-path" title={plainPath(item.path)}>
                  {backupSize(item.manifest)} · <bdi>{plainPath(item.path)}</bdi>
                </span>
              }
              below={
                deleting === item.id && (
                  <Confirm
                    question={t('backupDeleteConfirm')}
                    action={t('backupDelete')}
                    busy={busy}
                    onConfirm={() => void remove(item)}
                    onCancel={() => setDeleting(null)}
                  />
                )
              }
            >
              {!deleted && (restorable || removable) && (
                <Popover
                  label={t('moreOptionsFor', { name: when(item.created) })}
                  icon={<MoreHorizontal size={18} />}
                >
                  {close => (
                    <>
                      {restorable && (
                        <MenuItem
                          icon={<ArchiveRestore size={16} />}
                          disabled={busy}
                          onSelect={() => {
                            close();
                            setSheet({ kind: 'restore', path: item.path });
                          }}
                        >
                          {t('chooseBackup')}
                        </MenuItem>
                      )}
                      {removable && (
                        <MenuItem
                          danger
                          icon={<Trash2 size={16} />}
                          disabled={busy}
                          onSelect={() => {
                            close();
                            setDeleting(item.id);
                          }}
                        >
                          {t('backupDelete')}
                        </MenuItem>
                      )}
                    </>
                  )}
                </Popover>
              )}
            </SettingsRow>
          );
        })}
        {history.length > SHOWN && (
          <div className="set-foot">
            <Button variant="link" onClick={() => setAll(!all)}>
              {all ? t('showLess') : t('backupShowAll', { count: history.length })}
            </Button>
          </div>
        )}
      </SettingsGroup>
      {restorable && (
        <SettingsGroup title={t('restoreBackup')}>
          <SettingsRow id="restore" title={t('restoreFromBackup')} hint={t('restoreShort')}>
            <Button onClick={() => setSheet({ kind: 'restore', path: '' })}>
              {t('chooseBackupEllipsis')}
            </Button>
          </SettingsRow>
        </SettingsGroup>
      )}
      {sheet?.kind === 'export' && (
        <ExportDrawer
          isOwner={owner}
          onClose={() => setSheet(null)}
          onSaved={async path => {
            setSheet(null);
            toast(t('backupSaved', { path }));
            await loadHistory();
            setRefresh(n => n + 1);
          }}
        />
      )}
      {sheet?.kind === 'restore' && (
        <RestoreDrawer
          initialPath={sheet.path}
          history={history.filter(item => !item.deleted)}
          onClose={() => setSheet(null)}
          onRestored={async () => {
            await onRestored();
            await loadHistory();
            setSheet(null);
            toast(t('restoreComplete'));
          }}
        />
      )}
    </>
  );
}
