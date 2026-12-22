import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, FolderInput } from 'lucide-react';
import { api, type Plan } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { PlanState } from './PlanReview';

/** Every move that was planned, newest first. */
export function PlanHistory({
  plans,
  onOpen,
  updatedPlan,
}: {
  plans: Plan[];
  updatedPlan: Plan | null;
  onOpen: (plan: Plan) => void;
}) {
  const { t, i18n } = useTranslation();
  const [history, setHistory] = useState<Plan[]>(plans),
    [end, setEnd] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const ids = new Set(plans.map(p => p.id));
  const all = [...plans, ...history.filter(p => !ids.has(p.id))];
  useEffect(() => {
    const ids = new Set(plans.map(p => p.id));
    setHistory(old => [...plans, ...old.filter(p => !ids.has(p.id))]);
  }, [plans]);
  useEffect(() => {
    if (updatedPlan)
      setHistory(old =>
        old.map(p =>
          p.id === updatedPlan.id
            ? updatedPlan
            : updatedPlan.kind === 'undo_organize' &&
                updatedPlan.state === 'completed' &&
                p.id === updatedPlan.undo_of
              ? { ...p, reversed_by: updatedPlan.id }
              : p,
        ),
      );
  }, [updatedPlan]);
  const open = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      onOpen(await api<Plan>(`/plans/${encodeURIComponent(id)}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const more = async () => {
    if (!all.length) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<Plan[]>(`/plans?before=${encodeURIComponent(all[all.length - 1].id)}`);
      setHistory(old => [...old, ...next.filter(p => !old.some(o => o.id === p.id))]);
      setEnd(next.length < 100);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="plan-history">
      <h2>{t('plans')}</h2>
      {error && <Notice tone="danger">{error}</Notice>}
      {all.length === 0 ? (
        <p className="hint">{t('noPlans')}</p>
      ) : (
        <ul>
          {all.map(p => (
            <li key={p.id}>
              <button type="button" disabled={busy} onClick={() => void open(p.id)}>
                <FolderInput size={17} aria-hidden="true" />
                <span>
                  <strong>{t('planKind_' + p.kind)}</strong>
                  <small>
                    {t('filesCount', { count: p.items.length })}
                    {!!p.created && (
                      <>
                        {' · '}
                        {new Date(p.created * 1000).toLocaleString(i18n.language, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </>
                    )}
                  </small>
                </span>
                <PlanState plan={p} />
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!end && all.length >= 100 && (
        <Button variant="quiet" loading={busy} onClick={() => void more()}>
          {t('olderPlans')}
        </Button>
      )}
    </section>
  );
}
