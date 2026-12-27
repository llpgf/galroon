import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Check, CheckCheck, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton } from '../../ui/Button';
import { useChoosing, useSelection } from '../library/useSelection';

/** How one work on a list takes part in choosing several. */
export type Picking = {
  /** Works are being chosen, so a press anywhere on one chooses it instead of opening it. */
  active: boolean;
  chosen: boolean;
  pick: (range: boolean) => void;
};
/** Which works on a list are chosen. The whole list is read first when all of it is wanted. */
export function usePicking<T extends { id: string }>(
  /** What is on the page, in its order. */
  shown: T[],
  { complete, readAll }: { complete: boolean; readAll: () => Promise<void> },
) {
  const order = useMemo(() => shown.map(({ id }) => id), [shown]);
  const { active, ids, pick, start, add, leave } = useSelection(order);
  const [all, setAll] = useState<'' | 'reading' | 'read'>('');
  useEffect(() => {
    if (!all || (!complete && all === 'reading')) return;
    setAll('');
    if (complete) add(order);
  }, [all, complete, order, add]);
  return {
    active,
    ids,
    start,
    leave,
    of: (id: string): Picking => ({ active, chosen: ids.has(id), pick: range => pick(id, range) }),
    reading: !!all,
    chooseAll: () => {
      setAll('reading');
      void (complete ? Promise.resolve() : readAll()).then(() => setAll(now => now && 'read'));
    },
  };
}
/** The right mouse button, a long press or X starts choosing; from then on every press goes on with it. */
export function usePickable(pick: Picking | undefined) {
  const start = useChoosing(pick?.pick);
  if (!pick) return {};
  return {
    ...start,
    'data-chosen': pick.chosen || undefined,
    onClickCapture: (event: MouseEvent) => {
      start.onClickCapture?.(event);
      if (event.defaultPrevented || !pick.active) return;
      event.preventDefault();
      event.stopPropagation();
      pick.pick(event.shiftKey);
    },
  };
}
/** The mark on a work while several are chosen. The press itself is taken by the whole row or card. */
export function PickMark({ title, pick }: { title: string; pick: Picking }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      role="checkbox"
      className="list-pick"
      data-choose=""
      aria-checked={pick.chosen}
      aria-label={t('listSelectNamed', { title })}
    >
      {pick.chosen && <Check size={14} strokeWidth={3} aria-hidden="true" />}
    </button>
  );
}

/** What can be done with the chosen works. It takes the place of the toolbar, so the works stay where they are. */
export function PickBar({
  count,
  all,
  busy,
  onAll,
  onLeave,
  children,
}: {
  count: number;
  /** How many there are to choose from; missing while that is not known yet. */
  all: number;
  busy: boolean;
  onAll: () => void;
  onLeave: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const bar = useRef<HTMLDivElement>(null),
    leave = useRef(onLeave);
  leave.current = onLeave;
  useLayoutEffect(() => {
    const own = bar.current,
      body = own?.parentElement;
    // Started from the toolbar, which is gone now: the keyboard goes on here, and back there at the end.
    if (!document.activeElement || document.activeElement === document.body)
      own?.focus({ preventScroll: true });
    return () => {
      const focused = document.activeElement;
      if (focused && focused !== document.body && !own?.contains(focused)) return;
      requestAnimationFrame(() =>
        body?.querySelector<HTMLElement>('.list-select')?.focus({ preventScroll: true }),
      );
    };
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      leave.current();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  return (
    <div
      ref={bar}
      tabIndex={-1}
      className="list-toolbar list-picked"
      role="toolbar"
      aria-label={t('listSelectWorks')}
    >
      <strong role="status">{t('listScopeCount', { count })}</strong>
      {children}
      <span className="list-picked-end">
        <Button
          variant="quiet"
          icon={<CheckCheck size={16} />}
          disabled={busy || count >= all}
          onClick={onAll}
        >
          {t('listSelectAll', { count: all })}
        </Button>
        <IconButton label={t('listSelectDone')} onClick={onLeave}>
          <X size={18} />
        </IconButton>
      </span>
    </div>
  );
}
