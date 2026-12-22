import { Archive, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { useNavigation } from '../../app/navigation';
import type { Plan } from '../../core/api';
import { Button } from '../../ui/Button';
import { PageBar } from '../../ui/PageBar';
import { TrialFiles } from '../trial/TrialFiles';
import { DuplicatePanel } from './DuplicatePanel';
import { whenIdle } from './organizeBatch';
import { fileName } from './resourceText';

/** Finds copies of the same file and keeps the ones set aside, each of which can go back. */
export function QuarantinePage() {
  const { t } = useTranslation();
  const { act, busy, isolated, jobPage, refresh, roots } = useCatalog(),
    { open } = useDialogs(),
    { go } = useNavigation();
  const aside = isolated.filter(q => q.state !== 'restored'),
    restored = isolated.filter(q => q.state === 'restored');
  const row = (q: (typeof isolated)[number]) => (
    <li key={q.id}>
      <Archive size={17} aria-hidden="true" />
      <span className="copy-text">
        <strong>{fileName(q.original)}</strong>
        <small className="mono" title={q.original}>
          <bdi>{q.original}</bdi>
        </small>
      </span>
      {q.state === 'isolated' ? (
        <Button
          size="s"
          icon={<Undo2 size={15} />}
          disabled={busy}
          onClick={() =>
            void act(async () =>
              open({
                kind: 'plan',
                plan: await whenIdle<Plan>(`/quarantine/${encodeURIComponent(q.id)}/restore`, {}),
              }),
            )
          }
        >
          {t('restore')}
        </Button>
      ) : (
        <small>{t('quarantineState_' + q.state, { defaultValue: q.state })}</small>
      )}
    </li>
  );
  // What is set aside comes first; with nothing there, finding copies does.
  const list = (
    <section aria-labelledby="set-aside-title">
      <header className="section-head">
        <h2 id="set-aside-title">{t('quarantineList')}</h2>
      </header>
      {aside.length > 0 ? (
        <ul className="copy-list">{aside.map(row)}</ul>
      ) : (
        <p className="hint">{t('noQuarantine')}</p>
      )}
      {restored.length > 0 && (
        <details>
          <summary>{t('quarantineRestored', { count: restored.length })}</summary>
          <ul className="copy-list">{restored.map(row)}</ul>
        </details>
      )}
    </section>
  );
  return (
    <>
      <PageBar
        title={t('quarantineTitle')}
        detail={aside.length ? t('quarantineCount', { count: aside.length }) : undefined}
      />
      <div className="page quarantine-page">
        <TrialFiles />
        {aside.length > 0 && list}
        <DuplicatePanel
          roots={roots}
          jobs={jobPage.items}
          aside={aside.map(q => q.original)}
          onStarted={refresh}
          onPlan={plan => open({ kind: 'plan', plan })}
          onActivity={() => go('tasks')}
        />
        {!aside.length && list}
      </div>
    </>
  );
}
