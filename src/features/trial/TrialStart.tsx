import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArchiveRestore, ChevronRight, FolderSearch, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, folder, restoreCore, type Root } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import type { Manifest } from '../settings/backup';
import { backupSize } from '../settings/backup';
import { Facts, messageOf, when } from '../settings/parts';

type Sample = { backup: string; sha256: string; library: string };

/** Unpacks the sample, opens it, and points its one source at where the files landed on this computer. */
export async function openSample() {
  const sample = await invoke<Sample>('open_sample');
  await restoreCore(sample.backup, sample.sha256);
  const [root] = await api<Root[]>('/roots');
  const at = `/roots/${encodeURIComponent(root.id)}/remap`;
  const { digest } = await api<{ digest: string }>(`${at}/preview`, { path: sample.library });
  await api(at, { path: sample.library, digest });
  await api('/scans', { root_id: root.id, scope: '', exclude: [] });
}

/** What to look at in a test build: the sample, a copy of the person's own collection, or a folder of theirs. */
export function TrialStart({
  onOpened,
  onFolder,
}: {
  /** `copied` when their own collection was opened and its folders still have to be found on this computer. */
  onOpened: (copied: boolean) => Promise<void> | void;
  onFolder?: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<'sample' | 'copy' | null>(null),
    [error, setError] = useState(''),
    [copy, setCopy] = useState<{ path: string; manifest: Manifest } | null>(null);
  const run = async (kind: 'sample' | 'copy', work: () => Promise<void>) => {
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
  const choose = () =>
    run('copy', async () => {
      const path = await folder();
      if (path) setCopy({ path, manifest: await api<Manifest>('/backups/inspect', { path }) });
    });
  const problem = error && <Notice tone="danger">{error}</Notice>;
  if (copy)
    return (
      <div className="entry-form" role="region" aria-label={t('trialCopyTitle')}>
        <Facts
          items={[
            [t('collectionName'), copy.manifest.library?.name],
            [t('backupCreated'), when(copy.manifest.created)],
            [t('backupSize'), backupSize(copy.manifest)],
            [t('backupPath'), <code key="path">{copy.path}</code>],
          ]}
        />
        <Notice>{t('trialCopyNote')}</Notice>
        <div className="entry-actions">
          <Button
            variant="primary"
            size="l"
            loading={busy === 'copy'}
            onClick={() =>
              void run('copy', async () => {
                await restoreCore(copy.path, copy.manifest.sha256);
                await onOpened(true);
              })
            }
          >
            {t('trialCopyOpen')}
          </Button>
          <Button variant="quiet" size="l" disabled={!!busy} onClick={() => setCopy(null)}>
            {t('back')}
          </Button>
        </div>
        {problem}
      </div>
    );
  return (
    <>
      <div className="entry-options" aria-busy={!!busy}>
        <Choice
          icon={<Sparkles size={20} />}
          title={t(busy === 'sample' ? 'trialSampleOpening' : 'trialSampleTitle')}
          hint={t('trialSampleHint')}
          disabled={!!busy}
          onChoose={() =>
            void run('sample', async () => {
              await openSample();
              await onOpened(false);
            })
          }
        />
        <Choice
          icon={<ArchiveRestore size={20} />}
          title={t('trialCopyTitle')}
          hint={t('trialCopyHint')}
          disabled={!!busy}
          onChoose={() => void choose()}
        />
        {onFolder && (
          <Choice
            icon={<FolderSearch size={20} />}
            title={t('trialFolderTitle')}
            hint={t('trialFolderHint')}
            disabled={!!busy}
            onChoose={onFolder}
          />
        )}
      </div>
      {problem}
    </>
  );
}

function Choice({
  icon,
  title,
  hint,
  disabled,
  onChoose,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  disabled: boolean;
  onChoose: () => void;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onChoose}>
      <span className="choice-icon" aria-hidden="true">
        {icon}
      </span>
      <span>
        <strong>{title}</strong>
        <small>{hint}</small>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  );
}
