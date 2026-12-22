import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton } from '../../ui/Feedback';
import { PathText } from '../../ui/PathText';

type Preview = { root_id: string; label: string; path: string; exclude: string[]; digest: string };

/** Shows exactly what will be scanned before it starts; Core refuses if anything changed in between. */
export function IssueScan({
  issue,
  onClose,
  onQueued,
}: {
  issue: { id: number; revision: number };
  onClose: () => void;
  onQueued: () => void;
}) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<Preview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<Preview>(`/issues/${encodeURIComponent(issue.id)}/scan-preview`, { revision: issue.revision })
      .then(value => active && setPreview(value))
      .catch(e => active && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      active = false;
    };
  }, [issue.id, issue.revision]);
  async function confirm() {
    if (!preview || busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`/issues/${encodeURIComponent(issue.id)}/scan`, {
        revision: issue.revision,
        digest: preview.digest,
      });
      onQueued();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }
  return (
    <Drawer
      title={preview ? t('scanSourceNamed', { name: preview.label }) : t('issueScan')}
      subtitle={preview && <PathText path={preview.path} />}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!preview} onClick={() => void confirm()}>
            {t('scan')}
          </Button>
        </>
      }
    >
      <p className="sheet-text">{t('issueScanScope')}</p>
      {preview
        ? preview.exclude.length > 0 && (
            <div>
              <h3>{t('issueScanExclusions')}</h3>
              <ul className="mono-list">
                {preview.exclude.map(folder => (
                  <li key={folder}>{folder}</li>
                ))}
              </ul>
            </div>
          )
        : !error && <Skeleton className="skeleton-line" count={2} />}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
