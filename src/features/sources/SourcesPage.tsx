import { ArrowUpRight, HardDrive, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { lazyPanel } from '../../app/lazyPanel';
import { Button } from '../../ui/Button';
import { PageBar } from '../../ui/PageBar';
import { SourcePath } from './SourcePath';

const SourceWatch = lazyPanel(() => import('./SourceWatch').then(m => m.SourceWatch));

export function SourcesPage() {
  const { t } = useTranslation();
  const { canWrite, roots } = useCatalog(),
    { open } = useDialogs();
  return (
    <>
      <PageBar
        title={t('sourceTitle')}
        actions={
          canWrite && (
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => open({ kind: 'addSource' })}>
              {t('addSource')}
            </Button>
          )
        }
      />
      <div className="page">
        {roots.length === 0 && (
          <div className="empty">
            <HardDrive size={38} />
            <p>{t('emptyBody')}</p>
          </div>
        )}
        {roots.map(r => (
          <div className="source-card" key={r.id}>
            <div className="source-row">
              <div className="source-icon">
                <HardDrive size={24} />
              </div>
              <div>
                <h2>{r.label}</h2>
                <SourcePath path={r.path} />
                <span className="pill">{t('rootRole_' + r.role, { defaultValue: r.role })}</span>{' '}
                <span className={`pill ${r.online ? '' : 'failed'}`}>
                  {t(r.online ? 'sourceOnline' : 'sourceOffline')}
                </span>
                {(r.missing > 0 || r.unverified > 0) && (
                  <p>{t('sourceAvailability', { missing: r.missing, unverified: r.unverified })}</p>
                )}
              </div>
              {canWrite && (
                <>
                  <button onClick={() => open({ kind: 'remap', root: r })}>{t('remapSource')}</button>
                  <button className="primary" onClick={() => open({ kind: 'scan', root: r })}>
                    {t('scan')}
                    <ArrowUpRight size={16} />
                  </button>
                </>
              )}
            </div>
            <SourceWatch
              rootId={r.id}
              readOnly={!canWrite}
              onScan={exclude => open({ kind: 'scan', root: r, exclude })}
            />
          </div>
        ))}
      </div>
    </>
  );
}
