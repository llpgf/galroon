import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { api, bytes, type Resource } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Notice, Skeleton } from '../../ui/Feedback';
import { PathText } from '../../ui/PathText';
type File = { id: string; path: string; relative: string; size: number; archive_entry: boolean };
type Summary = {
  source_folder: string;
  files: File[];
  bytes: number;
  volume_groups: { entry: string; members: string[] }[];
  manifest_digest: string;
};
export type TransferSelection = {
  resourceId: string;
  sourceFolder: string;
  file_ids: string[];
  manifest_digest: string;
  hasArchive: boolean;
};
export function AcquireSummary({
  resource,
  onSelection,
  disabled = false,
}: {
  resource: Resource;
  disabled?: boolean;
  onSelection: (selection: TransferSelection | null) => void;
}) {
  const { t } = useTranslation();
  const [summary, setSummary] = useState<Summary | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0);
  const update = (s: Summary, ids: string[]) => {
    setSelected(ids);
    onSelection({
      resourceId: resource.id,
      sourceFolder: s.source_folder,
      file_ids: ids,
      manifest_digest: s.manifest_digest,
      hasArchive: s.files.some(f => ids.includes(f.id) && f.archive_entry),
    });
  };
  useEffect(() => {
    let current = true;
    onSelection(null);
    setSummary(null);
    setSelected([]);
    setError('');
    api<Summary>(`/resources/${encodeURIComponent(resource.id)}/acquire-preview`)
      .then(s => {
        if (current) {
          setSummary(s);
          update(
            s,
            s.files.map(f => f.id),
          );
        }
      })
      .catch(e => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [resource.id, revision]);
  const toggle = (file: File, checked: boolean) => {
    if (!summary) return;
    const group = summary.volume_groups.find(g => g.members.includes(file.path));
    const ids = summary.files
      .filter(f => (group ? group.members.includes(f.path) : f.id === file.id))
      .map(f => f.id);
    update(summary, checked ? [...new Set([...selected, ...ids])] : selected.filter(id => !ids.includes(id)));
  };
  if (error)
    return (
      <Notice
        tone="danger"
        action={
          <Button size="s" disabled={disabled} onClick={() => setRevision(n => n + 1)}>
            {t('retry')}
          </Button>
        }
      >
        {error}
      </Notice>
    );
  if (!summary) return <Skeleton className="skeleton-line" count={4} />;
  const all = selected.length === summary.files.length;
  return (
    <section className="transfer-pick" aria-label={t('reviewTransferFiles')}>
      <header>
        <label className="checkbox-label">
          <input
            type="checkbox"
            disabled={disabled}
            checked={all}
            ref={box => {
              if (box) box.indeterminate = !all && selected.length > 0;
            }}
            onChange={() => update(summary, all ? [] : summary.files.map(f => f.id))}
          />
          <span aria-live="polite">
            {t('transferSelection', {
              count: selected.length,
              total: summary.files.length,
              size: bytes(summary.files.filter(f => selected.includes(f.id)).reduce((n, f) => n + f.size, 0)),
            })}
          </span>
        </label>
        <IconButton
          size="s"
          label={t('reloadFilePreview')}
          disabled={disabled}
          onClick={() => setRevision(n => n + 1)}
        >
          <RefreshCw size={15} />
        </IconButton>
      </header>
      <ul>
        {summary.files.map(f => {
          const group = summary.volume_groups.find(g => g.members.includes(f.path));
          return (
            <li key={f.id}>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={selected.includes(f.id)}
                  onChange={e => toggle(f, e.target.checked)}
                />
                <span>
                  <PathText path={f.relative} />
                  {group && <small>{t('transferVolume', { count: group.members.length })}</small>}
                </span>
                <small>{bytes(f.size)}</small>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="hint">{t('transferSelectionHint')}</p>
      {summary.volume_groups.length > 0 && (
        <p className="hint">{t('volumeVerificationHint', { count: summary.volume_groups.length })}</p>
      )}
    </section>
  );
}
