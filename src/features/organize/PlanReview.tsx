import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, Check, CircleAlert, FolderInput, ShieldCheck, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, bytes, type Plan } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { plainPath } from '../../ui/PathText';
import { whenIdle } from './organizeBatch';
import { planLayout } from './planLayout';

export const EXECUTE_DELAY_MS = 600;

/** Where a plan stands, in a word and a colour. */
export function PlanState({ plan }: { plan: Pick<Plan, 'state' | 'reversed_by'> }) {
  const { t } = useTranslation();
  const state = plan.reversed_by ? 'undone' : plan.state;
  return (
    <span className="plan-state" data-state={state}>
      {state === 'completed' && <Check size={14} aria-hidden="true" />}
      {['partial', 'failed'].includes(state) && <CircleAlert size={14} aria-hidden="true" />}
      {t(plan.reversed_by ? 'moveUndone' : plan.state)}
    </span>
  );
}

/** Every file a plan moves, from where to where, then approval and execution as two separate steps. */
export function PlanReview({
  plan,
  canWrite,
  firstMove,
  onChanged,
  onClose,
}: {
  plan: Plan;
  canWrite: boolean;
  /** No managed folder yet: approving this plan sets it. */
  firstMove?: boolean;
  onChanged: (plan: Plan) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  // Execute appears where Approve was; a short pause stops the second click of a double click from executing.
  const [settling, setSettling] = useState(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(settleTimer.current), []);
  const act = async (action: 'approve' | 'execute' | 'undo' | 'open', id = plan.id) => {
    setBusy(action);
    setError('');
    try {
      let target = id;
      if (action !== 'open') {
        const result = await whenIdle<{ id: string }>(
          `/plans/${encodeURIComponent(id)}/${action}`,
          action === 'approve' ? { digest: plan.digest } : {},
        );
        target = result.id;
      }
      if (action === 'approve') {
        setSettling(true);
        clearTimeout(settleTimer.current);
        settleTimer.current = setTimeout(() => setSettling(false), EXECUTE_DELAY_MS);
      }
      onChanged(await api<Plan>(`/plans/${encodeURIComponent(target)}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };
  const layout = planLayout(plan);
  const undoing = plan.kind === 'undo_organize';
  const open = ['ready', 'approved', 'partial', 'failed'].includes(plan.state);
  const undoable = canWrite && plan.kind === 'organize' && plan.state === 'completed' && !plan.reversed_by;
  return (
    <Drawer
      wide
      title={t(undoing ? 'undoPlanTitle' : open ? 'planTitle' : 'planKind_' + plan.kind)}
      subtitle={
        <span className="plan-facts">
          <PlanState plan={plan} />
          {(undoing || open) && <span>{t('planKind_' + plan.kind)}</span>}
          {plan.created && (
            <time dateTime={new Date(plan.created * 1000).toISOString()}>
              {new Date(plan.created * 1000).toLocaleString(i18n.language, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </time>
          )}
        </span>
      }
      onClose={onClose}
      footer={
        <>
          {canWrite && plan.state === 'ready' && (
            <p className="hint">
              {t('planBody')}
              {plan.kind === 'organize' && <> {t('moveOldPaths')}</>}
            </p>
          )}
          {undoable && plan.has_origin && (
            <Button
              icon={<Undo2 size={16} />}
              loading={busy === 'undo'}
              disabled={!!busy}
              onClick={() => void act('undo')}
            >
              {t('previewUndo')}
            </Button>
          )}
          {!open && <Button onClick={onClose}>{t('close')}</Button>}
          {canWrite && plan.state === 'ready' && (
            <Button
              variant="primary"
              icon={<ShieldCheck size={16} />}
              loading={busy === 'approve'}
              disabled={!!busy}
              onClick={() => void act('approve')}
            >
              {t('approve')}
            </Button>
          )}
          {canWrite && ['approved', 'partial', 'failed'].includes(plan.state) && (
            <Button
              variant="primary"
              icon={<FolderInput size={16} />}
              loading={busy === 'execute'}
              disabled={!!busy || settling}
              onClick={() => void act('execute')}
            >
              {t('executeCount', { count: plan.items.length })}
            </Button>
          )}
        </>
      }
    >
      {error && <Notice tone="danger">{coreText(t, error)}</Notice>}
      {layout.failed > 0 && <Notice tone="warn">{t('planFailed', { count: layout.failed })}</Notice>}
      {plan.undo_of && (
        <Notice
          action={
            <Button size="s" disabled={!!busy} onClick={() => void act('open', plan.undo_of!)}>
              {t('openOriginalPlan')}
            </Button>
          }
        >
          {t('undoPlanHint')}
        </Notice>
      )}
      {open && plan.items.some(item => item.loose) && <Notice tone="warn">{t('undoLoose')}</Notice>}
      {plan.reversed_by && (
        <Notice
          action={
            <Button size="s" disabled={!!busy} onClick={() => void act('open', plan.reversed_by!)}>
              {t('openUndoPlan')}
            </Button>
          }
        >
          {t('planReversed')}
        </Notice>
      )}
      <dl className="plan-route">
        <div>
          <dt>{t('from')}</dt>
          <dd>{plainPath(layout.source)}</dd>
        </div>
        <ArrowDown size={16} aria-hidden="true" />
        <div>
          <dt>{t('to')}</dt>
          <dd>{plainPath(layout.target)}</dd>
        </div>
      </dl>
      <section className="plan-files" aria-label={t('planFiles')}>
        <header>
          <h3>{t('filesCount', { count: plan.items.length })}</h3>
          <span className="file-size">{bytes(layout.bytes)}</span>
        </header>
        <ul>
          {layout.files.map(file => (
            <li key={file.id} data-failed={!!file.error || undefined}>
              <span
                title={`${plainPath(layout.source)}${file.from}\n→ ${plainPath(layout.target)}${file.to}`}
              >
                {file.from}
                {file.to !== file.from && (
                  <span className="plan-to">
                    <ArrowRight size={13} aria-hidden="true" />
                    {file.to}
                  </span>
                )}
                {file.error && <small>{coreText(t, file.error)}</small>}
              </span>
              <span className="file-size">{bytes(file.size)}</span>
            </li>
          ))}
        </ul>
      </section>
      {firstMove && plan.kind === 'organize' && open && <p className="hint">{t('managedRootContract')}</p>}
      {undoable && <p className="hint">{t(plan.has_origin ? 'undoMoveHint' : 'legacyUndoUnavailable')}</p>}
    </Drawer>
  );
}
