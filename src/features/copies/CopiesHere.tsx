import { useState } from 'react';
import { FolderOpen, HardDrive, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes, revealInFolder, type Work } from '../../core/api';
import { IconButton } from '../../ui/Button';
import { dayName } from '../library/groups';
import { useCopies, type LocalCopy } from './copies';
import { RemoveCopy } from './RemoveCopy';

/** On a work's page: the copies of it that are on this computer now. */
export function CopiesHere({ library, work }: { library: string; work: Work }) {
  const { t, i18n } = useTranslation();
  const { copies, reload } = useCopies(library, work.id);
  const [removing, setRemoving] = useState<LocalCopy | null>(null),
    [error, setError] = useState('');
  const here = copies?.filter(copy => copy.state === 'present') || [];
  if (!here.length) return null;
  return (
    <div className="copies-here">
      {here.map(copy => (
        <div key={copy.id} role="group" aria-label={t('copyHere')}>
          <HardDrive size={16} aria-hidden="true" />
          <span className="quick-name" title={copy.folder}>
            <strong>{t('copyHere')}</strong>
            <small>
              {bytes(copy.bytes)} · {dayName(copy.copied, i18n.language)}
            </small>
          </span>
          <IconButton
            size="s"
            label={t('copyOpen')}
            onClick={() =>
              void revealInFolder(copy.folder).then(
                () => setError(''),
                e => setError(e instanceof Error ? e.message : String(e)),
              )
            }
          >
            <FolderOpen size={15} />
          </IconButton>
          <IconButton size="s" label={t('copyRemoveTitle')} onClick={() => setRemoving(copy)}>
            <Trash2 size={15} />
          </IconButton>
        </div>
      ))}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {removing && (
        <RemoveCopy
          copy={removing}
          title={work.title}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setRemoving(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
