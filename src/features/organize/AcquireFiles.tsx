import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { api, bytes, type Resource } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Notice, Skeleton } from '../../ui/Feedback';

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
/** The files a transfer takes, all of them unless some are left out. Volumes of one archive go together. */
export function AcquireFiles({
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
  const all = !!summary && selected.length === summary.files.length;
  return (
    <section className="acquire-files">
      {error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" onClick={() => setRevision(n => n + 1)}>
              {t('retry')}
            </Button>
          }
        >
          {error}
        </Notice>
      )}
      {!summary && !error && <Skeleton className="skeleton-row" count={3} />}
      {summary && (
        <div className="choose-list">
          <div className="pick-all">
            <label>
              <input
                type="checkbox"
                disabled={disabled}
                checked={all}
                ref={node => {
                  if (node) node.indeterminate = !all && selected.length > 0;
                }}
                onChange={() => update(summary, all ? [] : summary.files.map(f => f.id))}
              />
              <span aria-live="polite">
                {t('transferSelection', {
                  count: selected.length,
                  total: summary.files.length,
                  size: bytes(
                    summary.files.filter(f => selected.includes(f.id)).reduce((n, f) => n + f.size, 0),
                  ),
                })}
              </span>
            </label>
            <IconButton
              size="s"
              label={t('reloadFilePreview')}
              disabled={disabled}
              onClick={() => setRevision(n => n + 1)}
            >
              <RefreshCw size={14} />
            </IconButton>
          </div>
          <ul>
            {summary.files.map(f => {
              const group = summary.volume_groups.find(g => g.members.includes(f.path));
              return (
                <li key={f.id}>
                  <label>
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={selected.includes(f.id)}
                      onChange={e => toggle(f, e.target.checked)}
                    />
                    <span className="choose-text" title={f.path}>
                      <span className="mono">{f.relative}</span>
                      {group && <small>{t('transferVolume', { count: group.members.length })}</small>}
                    </span>
                    <span className="file-size">{bytes(f.size)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {!!summary?.volume_groups.length && (
        <p className="hint">{t('volumeVerificationHint', { count: summary.volume_groups.length })}</p>
      )}
    </section>
  );
}
