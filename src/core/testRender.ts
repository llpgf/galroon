// Test-only: a tiny renderer without a DOM. It expands components all the way down to plain elements, keeps
// state and effects per component instance, and lets a test press and type like a person would. Wire it in with
// vi.mock('react', async original => (await import('../../core/testRender')).withTestReact(await original()));
import type { ReactElement, ReactNode } from 'react';

type Effect = { deps?: unknown[]; cleanup?: void | (() => void); pending?: () => void | (() => void) };
type Instance = { type: unknown; slots: unknown[]; effects: Effect[]; cursor: number; effectCursor: number };
export type Host = { type: string; props: Record<string, any>; children: (Host | string)[] };

let current: Instance | null = null;
const same = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
function slot<T>(create: () => T): T {
  const at = current!.cursor++;
  if (!(at in current!.slots)) current!.slots[at] = create();
  return current!.slots[at] as T;
}
export function withTestReact<T extends Record<string, any>>(actual: T): T {
  const effect =
    (name: string) =>
    (run: () => void | (() => void), deps?: unknown[]): void => {
      if (!current) return actual[name](run, deps);
      const at = current.effectCursor++,
        known = current.effects[at];
      if (known && same(known.deps, deps)) return;
      current.effects[at] = { deps, cleanup: known?.cleanup, pending: run };
    };
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (!current) return actual.useState(initial);
      const cell = slot(() => ({ value: typeof initial === 'function' ? initial() : initial }));
      const set = slot(() => (next: unknown) => {
        cell.value = typeof next === 'function' ? next(cell.value) : next;
      });
      return [cell.value, set];
    },
    useRef: (initial: unknown) => (current ? slot(() => ({ current: initial })) : actual.useRef(initial)),
    useId: () => {
      if (!current) return actual.useId();
      return slot(() => 'id' + Math.random().toString(36).slice(2));
    },
    useMemo: (make: () => unknown, deps: unknown[]) => (current ? make() : actual.useMemo(make, deps)),
    useCallback: (fn: unknown, deps: unknown[]) => {
      if (!current) return actual.useCallback(fn, deps);
      const cell = slot(() => ({ fn, deps }));
      if (!same(cell.deps, deps)) Object.assign(cell, { fn, deps });
      return cell.fn;
    },
    useContext: (context: { _currentValue: unknown }) =>
      current ? context._currentValue : actual.useContext(context),
    useSyncExternalStore: (subscribe: unknown, read: () => unknown, server: unknown) =>
      current ? read() : actual.useSyncExternalStore(subscribe, read, server),
    useEffect: effect('useEffect'),
    useLayoutEffect: effect('useLayoutEffect'),
  };
}

export function textOf(node: Host | string | undefined): string {
  if (!node) return '';
  return typeof node === 'string' ? node : node.children.map(textOf).join('');
}
const named = (host: Host) => String(host.props['aria-label'] ?? textOf(host)).trim();
const matches = (text: string, wanted: string | RegExp) =>
  typeof wanted === 'string' ? text === wanted : wanted.test(text);

/** Renders `element` and answers questions about what is on the page now. */
export function mount(element: ReactElement) {
  const instances = new Map<string, Instance>();
  function expand(node: ReactNode, path: string, seen: Set<string>): (Host | string)[] {
    if (node === null || node === undefined || typeof node === 'boolean') return [];
    if (typeof node === 'string' || typeof node === 'number') return [String(node)];
    if (Array.isArray(node))
      return node.flatMap((child, index) => expand(child, `${path}.${child?.key ?? index}`, seen));
    const { type, props, key } = node as ReactElement<Record<string, any>> & { type: any };
    const at = `${path}/${key ?? ''}`;
    if (typeof type === 'function') {
      let instance = instances.get(at);
      if (!instance || instance.type !== type) {
        instance?.effects.forEach(e => e.cleanup?.());
        instance = { type, slots: [], effects: [], cursor: 0, effectCursor: 0 };
        instances.set(at, instance);
      }
      seen.add(at);
      instance.cursor = instance.effectCursor = 0;
      const outer = current;
      current = instance;
      let output: ReactNode;
      try {
        output = type(props);
      } finally {
        current = outer;
      }
      return expand(output, at + type.name, seen);
    }
    const children = expand(props?.children, at, seen);
    return typeof type === 'string' ? [{ type, props, children }] : children;
  }
  let root: Host = { type: 'root', props: {}, children: [] };
  /** Renders and runs effects and promises until the page stops changing. */
  async function settle() {
    for (let round = 0; round < 25; round++) {
      const seen = new Set<string>();
      root = { type: 'root', props: {}, children: expand(element, '', seen) };
      for (const [path, instance] of instances) {
        if (seen.has(path)) continue;
        instance.effects.forEach(e => e.cleanup?.());
        instances.delete(path);
      }
      for (const instance of instances.values())
        for (const e of instance.effects)
          if (e?.pending) {
            const run = e.pending;
            e.pending = undefined;
            e.cleanup?.();
            e.cleanup = run();
          }
      await Promise.resolve();
    }
  }
  const all = (test: (host: Host) => boolean, within: Host = root): Host[] =>
    within.children.flatMap(child =>
      typeof child === 'string' ? [] : [...(test(child) ? [child] : []), ...all(test, child)],
    );
  const one = (hosts: Host[], what: string) => {
    if (!hosts.length) throw new Error(`Nothing on the page is ${what}:\n${textOf(root)}`);
    return hosts[0];
  };
  const page = {
    settle,
    all,
    text: () => textOf(root),
    buttons: (name: string | RegExp, within?: Host) =>
      all(h => h.type === 'button' && matches(named(h), name), within),
    button: (name: string | RegExp, within?: Host) =>
      one(page.buttons(name, within), `a button named ${name}`),
    /** The control with this accessible name, whether from a label around it or an aria-label. */
    field: (name: string | RegExp, within?: Host) => {
      const control = (h: Host) => ['input', 'select', 'textarea'].includes(h.type);
      const inLabel = all(h => h.type === 'label', within)
        .filter(h => (typeof name === 'string' ? textOf(h).includes(name) : name.test(textOf(h))))
        .flatMap(h => all(control, h));
      const direct = all(h => control(h) && matches(String(h.props['aria-label'] ?? ''), name), within);
      return one([...direct, ...inLabel], `a field named ${name}`);
    },
    role: (role: string, within?: Host) => all(h => h.props.role === role, within),
    async press(name: string | RegExp, within?: Host) {
      const target = page.button(name, within);
      if (target.props.disabled) throw new Error(`Button ${name} is disabled`);
      if (target.props.type === 'submit') {
        const form = one(
          all(
            h =>
              h.type === 'form' &&
              ((target.props.form && h.props.id === target.props.form) ||
                all(x => x === target, h).length > 0),
          ),
          `a form for ${name}`,
        );
        await form.props.onSubmit({ preventDefault() {} });
      } else target.props.onClick({ preventDefault() {}, currentTarget: null });
      await settle();
    },
    async type(name: string | RegExp, value: string, within?: Host) {
      page.field(name, within).props.onChange({ target: { value } });
      await settle();
    },
    async toggle(name: string | RegExp, checked: boolean, within?: Host) {
      page.field(name, within).props.onChange({ target: { checked } });
      await settle();
    },
    unmount() {
      for (const instance of instances.values()) instance.effects.forEach(e => e.cleanup?.());
      instances.clear();
    },
  };
  return page;
}
