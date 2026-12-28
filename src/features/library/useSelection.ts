import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';

const HOLD_MS = 450,
  HOLD_MOVES = 10;

type State = { active: boolean; ids: ReadonlySet<string> };
const NONE: State = { active: false, ids: new Set() };
/** One more or one less. Taking away the last one ends the choosing, as putting everything back should. */
export function toggled(state: State, id: string): State {
  const ids = new Set(state.ids);
  if (!ids.delete(id)) ids.add(id);
  return { active: ids.size > 0, ids };
}
/**
 * Everything from the work touched last to this one, both included, on top of what is chosen already. With nothing
 * chosen, the one touched last belongs to a choice that is over.
 */
export function extended(state: State, order: string[], from: string | null, to: string): State {
  const a = from === null || !state.ids.size ? -1 : order.indexOf(from),
    b = order.indexOf(to);
  const range = a < 0 || b < 0 ? [to] : order.slice(Math.min(a, b), Math.max(a, b) + 1);
  return { active: true, ids: new Set([...state.ids, ...range]) };
}

/** Several works chosen on one page. What is chosen stays when the page shows other works. */
export function useSelection(order: string[]) {
  const [state, setState] = useState<State>(NONE);
  const last = useRef<string | null>(null),
    shown = useRef(order);
  shown.current = order;
  /** `range` is Shift: everything since the last one. */
  const pick = useCallback((id: string, range: boolean) => {
    const from = last.current,
      now = shown.current;
    last.current = id;
    setState(old => (range ? extended(old, now, from, id) : toggled(old, id)));
  }, []);
  return {
    ...state,
    /** The work touched last, where the keyboard goes back to. */
    last,
    pick,
    start: useCallback(() => setState(old => ({ ...old, active: true })), []),
    add: useCallback(
      (ids: string[]) => setState(old => ({ active: true, ids: new Set([...old.ids, ...ids]) })),
      [],
    ),
    drop: useCallback(
      (ids: string[]) =>
        setState(old => ({ active: true, ids: new Set([...old.ids].filter(id => !ids.includes(id))) })),
      [],
    ),
    clear: useCallback(() => setState({ active: true, ids: NONE.ids }), []),
    leave: useCallback(() => setState(NONE), []),
  };
}

/**
 * The ways to choose something without a menu: the right mouse button, holding a finger on it, or X while it has the
 * focus. Without `pick` it does nothing and the browser keeps its own menu.
 */
export function useChoosing(pick?: (range: boolean) => void) {
  const latest = useRef(pick);
  latest.current = pick;
  const hold = useRef({ timer: 0, x: 0, y: 0, done: false });
  const enabled = !!pick;
  return useMemo(() => {
    if (!enabled) return {};
    const touch = hold.current;
    const release = () => {
      clearTimeout(touch.timer);
      touch.timer = 0;
      // The click that ends a long press comes after this and must not count as a second touch.
      if (touch.done) setTimeout(() => (touch.done = false), 300);
    };
    return {
      onContextMenu: (event: MouseEvent) => {
        event.preventDefault();
        // Android opens its menu during the same long press.
        if (touch.done) return;
        if (touch.timer) touch.done = true;
        clearTimeout(touch.timer);
        touch.timer = 0;
        latest.current?.(event.shiftKey);
      },
      onPointerDown: (event: PointerEvent) => {
        clearTimeout(touch.timer);
        touch.timer = 0;
        touch.done = false;
        if (event.pointerType === 'mouse' || !event.isPrimary) return;
        touch.x = event.clientX;
        touch.y = event.clientY;
        touch.timer = window.setTimeout(() => {
          touch.timer = 0;
          touch.done = true;
          latest.current?.(false);
        }, HOLD_MS);
      },
      onPointerMove: (event: PointerEvent) => {
        if (touch.timer && Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > HOLD_MOVES)
          release();
      },
      onPointerUp: release,
      onPointerCancel: release,
      onClickCapture: (event: MouseEvent) => {
        if (!touch.done) return;
        touch.done = false;
        event.preventDefault();
        event.stopPropagation();
      },
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key.toLowerCase() !== 'x' || event.ctrlKey || event.metaKey || event.altKey) return;
        // The menus on a cover have keys of their own.
        if (!(event.target as Element).matches('[data-choose]')) return;
        event.preventDefault();
        latest.current?.(event.shiftKey);
      },
    };
  }, [enabled]);
}
