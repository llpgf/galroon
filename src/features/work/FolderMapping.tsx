import { useState } from 'react';
import { ArrowDown, FolderOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isDesktop, type Resource, type Root } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { joinResourcePath, localFolder, resolveResourcePath, saveLocalRoot } from './localFolder';

/** A source lives on another machine; this says which folder it is on this computer. */
export function FolderMapping({
  resource,
  roots,
  onClose,
  onSaved,
}: {
  resource: Resource;
  roots: Root[];
  onClose: () => void;
  /** The path of the resource as this computer now sees it, or null once the folder was cleared. */
  onSaved: (path: string | null) => void;
}) {
  const { t } = useTranslation();
  const source = resolveResourcePath(resource, roots);
  const [folder, setFolder] = useState(source.mappedRoot),
    [error, setError] = useState('');
  const example = folder.trim() && joinResourcePath(folder, resource.path);
  const save = (path: string) => {
    saveLocalRoot(source.rootId, path);
    onSaved(path ? resolveResourcePath(resource, roots).openPath : null);
  };
  return (
    <Drawer
      title={t('localFolderMapTitle')}
      subtitle={source.rootLabel}
      onClose={onClose}
      footer={
        <>
          {source.mappedRoot && (
            <Button variant="quiet" className="footer-start" onClick={() => save('')}>
              {t('localFolderMapClear')}
            </Button>
          )}
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!folder.trim()} onClick={() => save(folder)}>
            {t(isDesktop ? 'localFolderMapSaveOpen' : 'save')}
          </Button>
        </>
      }
    >
      <p>{t('localFolderMapHint')}</p>
      <dl className="mapping">
        <div>
          <dt>{t('localFolderMapThere')}</dt>
          <dd className="mono">{source.rootCorePath}</dd>
        </div>
      </dl>
      <label>
        {t('localFolderMapHere')}
        <span className="input-with-button">
          <input
            autoFocus
            value={folder}
            placeholder={t('localFolderMapPlaceholder')}
            onChange={e => setFolder(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && folder.trim()) save(folder);
            }}
          />
          {isDesktop && (
            <Button
              icon={<FolderOpen size={15} />}
              onClick={() =>
                void localFolder().then(
                  p => p && setFolder(p),
                  e => setError(e instanceof Error ? e.message : String(e)),
                )
              }
            >
              {t('browse')}
            </Button>
          )}
        </span>
      </label>
      {error && <Notice tone="danger">{error}</Notice>}
      {example && (
        <dl className="mapping example">
          <div>
            <dt>{t('localFolderMapExample')}</dt>
            <dd className="mono">{source.corePath}</dd>
            <ArrowDown size={14} aria-hidden="true" />
            <dd className="mono">{example}</dd>
          </div>
        </dl>
      )}
    </Drawer>
  );
}
