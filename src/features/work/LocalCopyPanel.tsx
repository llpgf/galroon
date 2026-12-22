import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderOpen, HardDriveDownload, X } from 'lucide-react';
import { bytes, collectionStorageKey, type Resource, type Root, type Work } from '../../core/api';
import { localFolder, revealInFolder } from './localFolder';
import {
  MappingNeededError,
  buildTransferItems,
  cancelLocalTransfer,
  defaultCopySelection,
  localTransferStatus,
  previewFor,
  startLocalTransfer,
  transferRunning,
  type TransferProgress,
} from './localCopy';

const destinationKey = () => collectionStorageKey('localCopy.destination');
function savedDestination() {
  try {
    return localStorage.getItem(destinationKey()) || '';
  } catch {
    return '';
  }
}

/** Copy the chosen resources of one work from the library (for example a NAS share) to a folder on this computer. */
export function LocalCopyPanel({
  work,
  resources,
  roots,
  onClose,
  onNeedsMapping,
}: {
  work: Work;
  resources: Resource[];
  roots: Root[];
  onClose: () => void;
  onNeedsMapping: (r: Resource) => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[]>(() =>
    resources.filter(r => defaultCopySelection(r, work.id)).map(r => r.id),
  );
  const [destination, setDestination] = useState(savedDestination),
    [folder, setFolder] = useState(work.title),
    [extract, setExtract] = useState(false),
    [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [progress, setProgress] = useState<TransferProgress | null>(null);
  const running = busy || transferRunning(progress);
  useEffect(() => {
    let live = true;
    void localTransferStatus()
      .then(p => {
        if (live && transferRunning(p)) setProgress(p);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!transferRunning(progress)) return;
    const timer = setTimeout(() => {
      void localTransferStatus()
        .then(setProgress)
        .catch(e => setError(e instanceof Error ? e.message : String(e)));
    }, 500);
    return () => clearTimeout(timer);
  }, [progress]);
  const chosen = resources.filter(r => selected.includes(r.id));
  const total = chosen.reduce((n, r) => n + r.bytes, 0);
  const toggle = (id: string, on: boolean) =>
    setSelected(s => (on ? [...new Set([...s, id])] : s.filter(x => x !== id)));
  const start = async () => {
    if (!chosen.length || !destination.trim() || !folder.trim()) return;
    setBusy(true);
    setError('');
    setProgress(null);
    try {
      const previews = await Promise.all(
        chosen.map(async resource => ({ resource, preview: await previewFor(resource) })),
      );
      const items = buildTransferItems(previews, roots);
      try {
        localStorage.setItem(destinationKey(), destination.trim());
      } catch {
        /* Remembering the folder is optional. */
      }
      await startLocalTransfer(
        { destination: destination.trim(), folder: folder.trim(), items, extract },
        password,
      );
      setProgress(await localTransferStatus());
    } catch (e) {
      if (e instanceof MappingNeededError) {
        setError(t('localCopyNeedsMapping', { title: e.resource.title }));
        onNeedsMapping(e.resource);
      } else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPassword('');
      setBusy(false);
    }
  };
  const pct =
    progress && progress.bytes_total > 0
      ? Math.min(100, Math.round((progress.bytes_done / progress.bytes_total) * 100))
      : 0;
  return (
    <div className="local-copy" role="region" aria-label={t('localCopyTitle')}>
      <div className="edition-heading">
        <h3>
          <HardDriveDownload size={16} /> {t('localCopyTitle')}
        </h3>
        <button
          type="button"
          className="text-button"
          aria-label={t('close')}
          disabled={running}
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>
      <p className="muted">{t('localCopyHint')}</p>
      <div className="local-copy-list">
        {resources.map(r => {
          const role = r.bindings.find(b => b.work_id === work.id)?.role || 'unknown';
          return (
            <label className="transfer-file" key={r.id}>
              <input
                type="checkbox"
                disabled={running}
                checked={selected.includes(r.id)}
                onChange={e => toggle(r.id, e.target.checked)}
              />
              <span>
                <span>{r.title}</span>
                <small>
                  {t('role_' + role)} · {bytes(r.bytes)}
                </small>
              </span>
            </label>
          );
        })}
      </div>
      <p aria-live="polite">{t('localCopySelection', { count: chosen.length, size: bytes(total) })}</p>
      <label>
        {t('destination')}
        <span className="inline">
          <input
            value={destination}
            disabled={running}
            onChange={e => setDestination(e.target.value)}
            placeholder={t('localCopyDestinationPlaceholder')}
          />
          <button
            type="button"
            disabled={running}
            onClick={() =>
              void localFolder()
                .then(p => {
                  if (p) setDestination(p);
                })
                .catch(e => setError(String(e)))
            }
          >
            <FolderOpen size={15} />
            {t('browse')}
          </button>
        </span>
      </label>
      <label>
        {t('localCopyFolder')}
        <input value={folder} disabled={running} onChange={e => setFolder(e.target.value)} />
      </label>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={extract}
          disabled={running}
          onChange={e => setExtract(e.target.checked)}
        />
        {t('localCopyExtract')}
      </label>
      {extract && (
        <label>
          {t('password')}
          <input
            type="password"
            value={password}
            disabled={running}
            autoComplete="off"
            onChange={e => setPassword(e.target.value)}
          />
          <small>{t('passwordHint')}</small>
        </label>
      )}
      {progress && transferRunning(progress) && (
        <div role="status">
          <progress max={100} value={pct} />{' '}
          <small>
            {t('localCopyState_' + progress.state)} · {bytes(progress.bytes_done)} /{' '}
            {bytes(progress.bytes_total)}
            {progress.current && (
              <>
                {' '}
                · <span className="path">{progress.current}</span>
              </>
            )}
          </small>
        </div>
      )}
      {progress?.state === 'done' && progress.output && (
        <p role="status">
          {t('localCopyDone', { path: progress.output })}{' '}
          <button
            type="button"
            onClick={() => void revealInFolder(progress.output!).catch(e => setError(String(e)))}
          >
            <FolderOpen size={15} />
            {t('openFolder')}
          </button>
        </p>
      )}
      {(progress?.state === 'failed' || progress?.state === 'cancelled') && (
        <p className="error-text" role="alert">
          {progress.error}
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="inline">
        {transferRunning(progress) ? (
          <button type="button" onClick={() => void cancelLocalTransfer().catch(e => setError(String(e)))}>
            {t('cancel')}
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={running || !chosen.length || !destination.trim() || !folder.trim()}
            onClick={() => void start()}
          >
            {t('localCopyStart')}
          </button>
        )}
      </div>
    </div>
  );
}
