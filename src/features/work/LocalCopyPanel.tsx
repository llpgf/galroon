import { useDeferredValue, useEffect, useState } from 'react';
import { CircleCheck, FolderCog, FolderOpen, HardDriveDownload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes, collectionStorageKey, type Resource, type Root, type Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { joinResourcePath, localFolder, resolveResourcePath, revealInFolder } from './localFolder';
import {
  MappingNeededError,
  buildTransferItems,
  cancelLocalTransfer,
  defaultCopySelection,
  previewFor,
  startLocalTransfer,
  transferRunning,
} from './localCopy';
import { freeSpace } from '../copies/copies';
import { ROLE_ICONS } from './QuickFiles';
import { followTransfer, forgetTransfer, transferPercent, useLocalTransfer } from './useLocalTransfer';

const destinationKey = () => collectionStorageKey('localCopy.destination');
function savedDestination() {
  try {
    return localStorage.getItem(destinationKey()) || '';
  } catch {
    return '';
  }
}
/** The name Core gives the folder: characters Windows refuses become underscores. */
const folderName = (title: string) =>
  title
    .replace(/[<>:"/\\|?*]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');

/** Copies the chosen files of one work from the library (for example a NAS share) to a folder on this computer. */
export function LocalCopyPanel({
  work,
  resources,
  roots,
  library,
  onClose,
  onMap,
}: {
  work: Work;
  library: string;
  resources: Resource[];
  roots: Root[];
  onClose: () => void;
  /** Opens the folder setup for a source this computer can't reach yet. */
  onMap: (resource: Resource) => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[]>(() =>
    resources.filter(r => defaultCopySelection(r, work.id)).map(r => r.id),
  );
  const [destination, setDestination] = useState(savedDestination),
    [folder, setFolder] = useState(() => folderName(work.title)),
    [extract, setExtract] = useState(false),
    [password, setPassword] = useState('');
  const [starting, setStarting] = useState(false),
    [error, setError] = useState(''),
    [unmapped, setUnmapped] = useState<Resource | null>(null);
  const transfer = useLocalTransfer();
  const { progress } = transfer;
  const running = transferRunning(progress),
    busy = starting || running,
    mine = !transfer.work || transfer.work.id === work.id;
  const chosen = resources.filter(r => selected.includes(r.id));
  const total = chosen.reduce((n, r) => n + r.bytes, 0);
  // Known before anything starts: a source without a folder on this computer can't be read.
  const missing =
    chosen.find(r => resolveResourcePath(r, roots).needsMapping) ||
    (unmapped && resolveResourcePath(unmapped, roots).needsMapping ? unmapped : undefined);
  const target = destination.trim() && folder.trim() ? joinResourcePath(destination, folderName(folder)) : '';
  const [space, setSpace] = useState<{ folder: string; free: number | null } | null>(null),
    where = useDeferredValue(destination.trim());
  useEffect(() => {
    let current = true;
    if (where) void freeSpace(where).then(free => current && setSpace({ folder: where, free }));
    return () => {
      current = false;
    };
  }, [where]);
  const free = space?.folder === destination.trim() ? space.free : null;
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const start = async () => {
    setStarting(true);
    setError('');
    setUnmapped(null);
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
        {
          destination: destination.trim(),
          folder: folder.trim(),
          items,
          extract,
          about: { library, work: work.id, title: work.title },
        },
        password,
      );
      await followTransfer({ id: work.id, title: work.title });
    } catch (e) {
      if (e instanceof MappingNeededError) {
        setUnmapped(e.resource);
        onMap(e.resource);
      } else fail(e);
    } finally {
      setPassword('');
      setStarting(false);
    }
  };
  const done = mine && progress?.state === 'done' ? progress : null;
  const stopped = mine && (progress?.state === 'failed' || progress?.state === 'cancelled') ? progress : null;
  const percent = transferPercent(progress);

  if (done)
    return (
      <Drawer
        title={t('localCopyTitle')}
        subtitle={work.title}
        onClose={() => {
          forgetTransfer();
          onClose();
        }}
        footer={
          <>
            <Button onClick={forgetTransfer}>{t('localCopyAgain')}</Button>
            {done.output && (
              <Button
                variant="primary"
                icon={<FolderOpen size={16} />}
                onClick={() => void revealInFolder(done.output!).catch(fail)}
              >
                {t('openFolder')}
              </Button>
            )}
          </>
        }
      >
        <div className="copy-result" role="status">
          <CircleCheck size={28} aria-hidden="true" />
          <strong>{t('localCopyFinished', { size: bytes(done.bytes_total) })}</strong>
          {done.output && <span className="mono">{done.output}</span>}
        </div>
        {error && <Notice tone="danger">{error}</Notice>}
      </Drawer>
    );
  if (running)
    return (
      <Drawer
        title={t('localCopyTitle')}
        subtitle={transfer.work?.title || (mine ? work.title : undefined)}
        onClose={onClose}
        footer={
          <>
            <span className="footer-note">{t('localCopyBackground')}</span>
            <Button variant="danger" onClick={() => void cancelLocalTransfer().catch(fail)}>
              {t('localCopyStop')}
            </Button>
          </>
        }
      >
        <div className="copy-progress">
          <div>
            <strong role="status">{t('localCopyState_' + progress!.state)}</strong>
            <span>{percent}%</span>
          </div>
          <progress max={100} value={percent} aria-label={t('localCopyTitle')} />
          <div>
            <span>
              {bytes(progress!.bytes_done)} / {bytes(progress!.bytes_total)}
            </span>
          </div>
          {progress!.current && (
            <span className="mono copy-current" title={progress!.current}>
              <bdi dir="ltr">{progress!.current}</bdi>
            </span>
          )}
        </div>
        {(error || transfer.error) && <Notice tone="danger">{error || transfer.error}</Notice>}
      </Drawer>
    );
  return (
    <Drawer
      title={t('localCopyTitle')}
      subtitle={work.title}
      locked={starting}
      onClose={() => {
        forgetTransfer();
        onClose();
      }}
      footer={
        <>
          <span className="footer-note" aria-live="polite">
            {t('localCopySelection', { count: chosen.length, size: bytes(total) })}
          </span>
          <Button
            variant="primary"
            icon={<HardDriveDownload size={16} />}
            loading={starting}
            disabled={busy || !chosen.length || !target || !!missing}
            onClick={() => void start()}
          >
            {t('localCopyStart')}
          </Button>
        </>
      }
    >
      {stopped && (
        <Notice tone={stopped.state === 'failed' ? 'danger' : 'info'}>
          {t(stopped.state === 'failed' ? 'localCopyFailed' : 'localCopyCancelled')}{' '}
          {stopped.state === 'failed' && stopped.error}
        </Notice>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {missing && (
        <Notice
          tone="warn"
          action={
            <Button size="s" icon={<FolderCog size={15} />} onClick={() => onMap(missing)}>
              {t('localFolderChoose')}
            </Button>
          }
        >
          {t('localCopyNeedsMapping', {
            root: resolveResourcePath(missing, roots).rootLabel || missing.title,
          })}
        </Notice>
      )}
      <fieldset className="drawer-group" disabled={busy}>
        <legend>{t('localCopyWhat')}</legend>
        <ul className="check-rows files">
          {resources.map(r => {
            const role = r.bindings.find(b => b.work_id === work.id)?.role || 'unknown';
            return (
              <li key={r.id}>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={selected.includes(r.id)}
                    onChange={e =>
                      setSelected(old => (e.target.checked ? [...old, r.id] : old.filter(id => id !== r.id)))
                    }
                  />
                  <span className="role-icon">{ROLE_ICONS[role]}</span>
                  <span className="part-name">
                    <strong title={r.path}>{r.title}</strong>
                    <small>{t('role_' + role)}</small>
                  </span>
                  <span className="part-size">{bytes(r.bytes)}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <fieldset className="drawer-group" disabled={busy}>
        <legend>{t('localCopyWhere')}</legend>
        <label>
          {t('destination')}
          <span className="input-with-button">
            <input
              value={destination}
              onChange={e => setDestination(e.target.value)}
              placeholder={t('localCopyDestinationPlaceholder')}
            />
            <Button
              icon={<FolderOpen size={15} />}
              onClick={() => void localFolder().then(p => p && setDestination(p), fail)}
            >
              {t('browse')}
            </Button>
          </span>
        </label>
        <label>
          {t('localCopyFolder')}
          <input value={folder} onChange={e => setFolder(e.target.value)} />
        </label>
        {target && (
          <p className="hint">
            {t('localCopyTarget')} <span className="mono">{target}</span>
            {free !== null && <> · {t('localCopyFree', { size: bytes(free) })}</>}
          </p>
        )}
        {free !== null && free < total && <Notice tone="warn">{t('localCopyTight')}</Notice>}
        <label className="checkbox-label">
          <input type="checkbox" checked={extract} onChange={e => setExtract(e.target.checked)} />
          {t('localCopyExtract')}
        </label>
        {extract && (
          <label>
            {t('password')}
            <input
              type="password"
              value={password}
              autoComplete="off"
              onChange={e => setPassword(e.target.value)}
            />
            <small className="hint">{t('passwordHint')}</small>
          </label>
        )}
      </fieldset>
    </Drawer>
  );
}
