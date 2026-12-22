import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderOpen, HardDriveDownload } from 'lucide-react';
import { collectionStorageKey, api, folder, isLocalDesktop, type Resource } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import { AcquireFiles, type TransferSelection } from './AcquireFiles';

const destinationKey = () => collectionStorageKey('acquire.destination');
function savedDestination() {
  try {
    return localStorage.getItem(destinationKey()) || '';
  } catch {
    return '';
  }
}
/** Copies a resource's files to a folder on Core's computer, or uses them where they are. */
export function AcquirePanel({
  resource,
  onStarted,
  onClose,
  deviceName,
}: {
  resource: Resource;
  onStarted: () => void;
  onClose: () => void;
  deviceName?: string;
}) {
  const { t } = useTranslation();
  const localDesktop = isLocalDesktop();
  const [selection, setSelection] = useState<TransferSelection | null>(null);
  const [saved, setSaved] = useState(savedDestination),
    [destination, setDestination] = useState(savedDestination),
    [reuse, setReuse] = useState(false),
    [extract, setExtract] = useState(false),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const changeDefault = (value: string) => {
    try {
      if (value) localStorage.setItem(destinationKey(), value);
      else localStorage.removeItem(destinationKey());
      setSaved(value);
      setNotice(t(value ? 'destinationSaved' : 'destinationCleared'));
      setError('');
    } catch {
      setError(t('destinationSaveFailed'));
    }
  };
  const target = reuse ? selection?.sourceFolder || '' : destination.trim();
  const start = async () => {
    if (!selection || !target || !selection.file_ids.length) return;
    setBusy(true);
    setError('');
    try {
      await api('/acquire', {
        resource_id: resource.id,
        destination: target,
        extract: !reuse && extract && selection.hasArchive,
        file_ids: selection.file_ids,
        manifest_digest: selection.manifest_digest,
        password: password || undefined,
      });
      onStarted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPassword('');
      setBusy(false);
    }
  };
  const ready =
    !!target && !!selection && selection.resourceId === resource.id && selection.file_ids.length > 0;
  return (
    <Drawer
      wide
      title={t('acquireTitle')}
      subtitle={
        <>
          {resource.title} · {t('operationOnComputer', { device: deviceName || t('unknown') })}
        </>
      }
      locked={busy}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          icon={<HardDriveDownload size={16} />}
          loading={busy}
          disabled={busy || !ready}
          onClick={() => void start()}
        >
          {t(reuse ? 'confirmExistingFiles' : 'startTransfer')}
        </Button>
      }
    >
      {error && <Notice tone="danger">{error}</Notice>}
      <Segmented
        label={t('acquisitionAction')}
        value={reuse ? 'reuse' : 'copy'}
        options={[
          { value: 'copy', label: t('copyToFolder') },
          { value: 'reuse', label: t('useExistingFiles') },
        ]}
        onChange={value => {
          if (busy) return;
          setReuse(value === 'reuse');
          setError('');
        }}
      />
      {reuse ? (
        <>
          <p className="hint">{t('reuseExistingHint')}</p>
          <label>
            {t('existingFolder')}
            <input
              className="mono"
              readOnly
              value={selection?.sourceFolder || ''}
              title={selection?.sourceFolder || ''}
            />
          </label>
        </>
      ) : (
        <section className="acquire-destination">
          <label htmlFor="acquire-destination">{t('destination')}</label>
          <div className="row">
            <input
              id="acquire-destination"
              className="mono"
              value={destination}
              disabled={busy}
              placeholder={localDesktop ? undefined : t('corePathPlaceholder')}
              onChange={e => {
                setDestination(e.target.value);
                setNotice('');
              }}
            />
            {localDesktop && (
              <Button
                icon={<FolderOpen size={16} />}
                disabled={busy}
                onClick={() => {
                  void folder()
                    .then(p => {
                      if (p) {
                        setDestination(p);
                        setNotice('');
                      }
                    })
                    .catch(e => setError(String(e)));
                }}
              >
                {t('browse')}
              </Button>
            )}
          </div>
          {!localDesktop && <p className="hint">{t('corePathHint')}</p>}
          <div className="row acquire-default">
            {destination.trim() !== saved && (
              <Button
                size="s"
                variant="quiet"
                disabled={busy || !destination.trim()}
                onClick={() => changeDefault(destination.trim())}
              >
                {t('saveDefaultDestination')}
              </Button>
            )}
            {saved && saved !== destination.trim() && (
              <Button size="s" variant="quiet" disabled={busy} onClick={() => setDestination(saved)}>
                {t('useDefaultDestination')}
              </Button>
            )}
            {saved && (
              <Button size="s" variant="quiet" disabled={busy} onClick={() => changeDefault('')}>
                {t('clearDefaultDestination')}
              </Button>
            )}
            {notice && (
              <span className="hint" role="status">
                {notice}
              </span>
            )}
          </div>
          <p className="hint">{t('sameDestinationHint')}</p>
        </section>
      )}
      <AcquireFiles resource={resource} onSelection={setSelection} disabled={busy} />
      {!reuse && selection?.hasArchive && (
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={extract}
            disabled={busy}
            onChange={e => setExtract(e.target.checked)}
          />
          {t('extract')}
        </label>
      )}
      {selection?.hasArchive && (
        <label>
          {t('password')}
          <input
            type="password"
            disabled={busy}
            value={password}
            onChange={e => setPassword(e.target.value)}
            autoComplete="off"
          />
          <small>{t('passwordHint')}</small>
        </label>
      )}
    </Drawer>
  );
}
