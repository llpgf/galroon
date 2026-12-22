import { Archive } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { useNavigation } from '../../app/navigation';
import { api, type Plan } from '../../core/api';
import { PageBar } from '../../ui/PageBar';
import { DuplicatePanel } from './DuplicatePanel';

export function QuarantinePage() {
  const { t } = useTranslation();
  const { act, busy, isolated, jobPage, refresh, roots } = useCatalog(),
    { open } = useDialogs(),
    { go } = useNavigation();
  return (
    <>
      <PageBar title={t('quarantineTitle')} />
      <div className="page">
        <DuplicatePanel
          roots={roots}
          jobs={jobPage.items}
          onStarted={refresh}
          onPlan={plan => open({ kind: 'plan', plan })}
          onActivity={() => go('tasks')}
        />
        <h2>{t('quarantine')}</h2>
        {isolated.length === 0 ? (
          <p className="muted">{t('noQuarantine')}</p>
        ) : (
          isolated.map(q => (
            <div className="resource-row" key={q.id}>
              <Archive size={20} />
              <div>
                <strong>{q.original.split(/[\\/]/).pop()}</strong>
                <p className="path">{q.original}</p>
              </div>
              <span className="pill">{q.state}</span>
              {q.state === 'isolated' && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void act(async () =>
                      open({
                        kind: 'plan',
                        plan: await api<Plan>(`/quarantine/${encodeURIComponent(q.id)}/restore`, {}),
                      }),
                    )
                  }
                >
                  {t('restore')}
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </>
  );
}
