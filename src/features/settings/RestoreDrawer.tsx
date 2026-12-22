import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, bytes, restoreCore } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { backupSize, type BackupRecord, type Manifest } from './backup';
import { FolderField } from './FolderField';
import { Facts, messageOf, when } from './parts';

type Snapshot = { path: string; created: number; library?: { name: string } };

/** Choose a backup, look at what is inside, then replace the catalog with exactly that backup. */
export function RestoreDrawer({
  initialPath,
  history,
  onRestored,
  onClose,
}: {
  initialPath: string;
  history: BackupRecord[];
  onRestored: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [path, setPath] = useState(initialPath),
    [preview, setPreview] = useState<Manifest | null>(null),
    [snapshots, setSnapshots] = useState<Snapshot[]>([]),
    [busy, setBusy] = useState<'inspect' | 'restore' | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    void invoke<Snapshot[]>('restore_history').then(setSnapshots, e => setError(messageOf(e)));
  }, []);
  const run = async (kind: 'inspect' | 'restore', work: () => Promise<void>) => {
    setBusy(kind);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  };
  const inspect = (from: string) => {
    setPath(from);
    setPreview(null);
    void run('inspect', async () => setPreview(await api<Manifest>('/backups/inspect', { path: from })));
  };
  useEffect(() => {
    if (initialPath) inspect(initialPath);
  }, []);
  return (
    <Drawer
      title={t('restoreFromBackup')}
      locked={busy === 'restore'}
      onClose={onClose}
      footer={
        preview ? (
          <>
            <Button variant="quiet" disabled={!!busy} onClick={() => setPreview(null)}>
              {t('back')}
            </Button>
            <Button
              variant="danger"
              loading={busy === 'restore'}
              disabled={!!busy}
              onClick={() =>
                void run('restore', async () => {
                  await restoreCore(path, preview.sha256);
                  await onRestored();
                })
              }
            >
              {t('confirmRestore')}
            </Button>
          </>
        ) : (
          <Button
            variant="primary"
            loading={busy === 'inspect'}
            disabled={!path.trim() || !!busy}
            onClick={() => inspect(path)}
          >
            {t('inspectBackup')}
          </Button>
        )
      }
    >
      {preview ? (
        <div className="set-form">
          <Facts
            items={[
              [t('collectionName'), preview.library?.name],
              [t('backupCreated'), when(preview.created)],
              [t('backupSize'), backupSize(preview)],
              [
                t('offlineArtworkTitle'),
                preview.artwork &&
                  t('backupArtwork', {
                    count: preview.artwork.images,
                    profiles: preview.artwork.profiles,
                    used: bytes(preview.artwork.bytes),
                  }),
              ],
              [t('backupMode'), preview.mode && t('backupMode_' + preview.mode)],
              [t('backupPath'), <code key="path">{path}</code>],
              [t('collectionId'), preview.library && <code key="id">{preview.library.id}</code>],
              ['Schema', preview.schema],
            ]}
          />
          <p className="hint">{t('backupIntegrityAtCreation')}</p>
          <Notice tone="warn">{t('restoreHint')}</Notice>
        </div>
      ) : (
        <div className="set-form">
          {history.length > 0 && (
            <BackupChoices
              title={t('recentBackups')}
              busy={!!busy}
              items={history.slice(0, 8).map(item => ({
                path: item.path,
                title: when(item.created),
                detail: `${backupSize(item.manifest)} · ${t('backupMode_' + (item.mode ?? item.manifest.mode ?? 'portable'))}`,
              }))}
              onChoose={inspect}
            />
          )}
          {snapshots.length > 0 && (
            <BackupChoices
              title={t('previousCollections')}
              hint={t('previousCollectionsHint')}
              busy={!!busy}
              items={snapshots.map(item => ({
                path: item.path,
                title: when(item.created),
                detail: item.library?.name || '',
              }))}
              onChoose={inspect}
            />
          )}
          <FolderField
            label={t('backupFolder')}
            value={path}
            disabled={!!busy}
            onChange={next => {
              setPath(next);
              setPreview(null);
            }}
            onError={setError}
          />
        </div>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}

function BackupChoices({
  title,
  hint,
  items,
  busy,
  onChoose,
}: {
  title: string;
  hint?: string;
  items: { path: string; title: string; detail: string }[];
  busy: boolean;
  onChoose: (path: string) => void;
}) {
  return (
    <section className="set-pick">
      <h3>{title}</h3>
      {hint && <p className="hint">{hint}</p>}
      {items.map(item => (
        <button
          key={item.path}
          type="button"
          disabled={busy}
          title={item.path}
          onClick={() => onChoose(item.path)}
        >
          <strong>{item.title}</strong>
          <span>{item.detail}</span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}
