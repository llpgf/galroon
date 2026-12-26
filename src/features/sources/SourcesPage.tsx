import { HardDrive, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { useNavigation } from '../../app/navigation';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/Feedback';
import { PageBar } from '../../ui/PageBar';
import { SourceCard } from './SourceCard';

export function SourcesPage() {
  const { t } = useTranslation();
  const { canFile, canWrite, generation, jobPage, refresh, roots } = useCatalog(),
    { open } = useDialogs(),
    { go, setOrganizeStatus } = useNavigation();
  const offline = roots.filter(root => !root.online).length;
  const add = () => open({ kind: 'addSource' });
  // Whatever needs doing comes first.
  const sorted = [...roots].sort((a, b) => Number(a.online) - Number(b.online));
  return (
    <>
      <PageBar
        title={t('sourceTitle')}
        detail={
          roots.length
            ? [
                t('sourceTotal', { count: roots.length }),
                offline && t('sourceOfflineCount', { count: offline }),
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        actions={
          canFile &&
          roots.length > 0 && (
            <Button icon={<Plus size={16} />} aria-label={t('addSource')} onClick={add}>
              {t('addSource')}
            </Button>
          )
        }
      />
      <div className="page sources">
        {roots.length === 0 ? (
          <EmptyState
            icon={<HardDrive size={28} />}
            title={t('emptyTitle')}
            action={
              canFile && (
                <Button variant="primary" size="l" icon={<Plus size={18} />} onClick={add}>
                  {t('addSource')}
                </Button>
              )
            }
          >
            {t('sourcesEmpty')}
          </EmptyState>
        ) : (
          sorted.map(root => (
            <SourceCard
              key={root.id}
              root={root}
              jobs={jobPage.items}
              generation={generation}
              canWrite={canWrite}
              canFile={canFile}
              lead={roots.length === 1}
              onChanged={refresh}
              onScanOptions={exclude => open({ kind: 'scan', root, exclude })}
              onRelocate={() => open({ kind: 'remap', root })}
              onRemove={() => open({ kind: 'removeSource', root })}
              onUnmatched={() => {
                setOrganizeStatus('unmatched');
                go('organize');
              }}
              onActivity={() => go('tasks')}
            />
          ))
        )}
      </div>
    </>
  );
}
