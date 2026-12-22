// Test-only helper: runs a component or hook as a plain function with recorded state, so tests can
// press buttons and run effects without a DOM. Each test file wires it in with
// vi.mock('react',async original=>(await import('./testHooks')).mockReact(await original())).
import type { ReactElement, ReactNode } from 'react';
export const hooks = {
  intercept: false,
  values: [] as unknown[],
  refs: [] as { current: unknown }[],
  effects: [] as (() => void | (() => void))[],
  cursor: 0,
  refCursor: 0,
};
export function mockReact<T extends Record<string, any>>(actual: T): T {
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (!hooks.intercept) return actual.useState(initial);
      const i = hooks.cursor++;
      if (!(i in hooks.values))
        hooks.values[i] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      return [
        hooks.values[i],
        (value: unknown) => {
          hooks.values[i] =
            typeof value === 'function' ? (value as (prev: unknown) => unknown)(hooks.values[i]) : value;
        },
      ];
    },
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      if (!hooks.intercept) return actual.useEffect(effect, deps);
      hooks.effects.push(effect);
    },
    useCallback: (fn: unknown, deps: unknown[]) => (hooks.intercept ? fn : actual.useCallback(fn, deps)),
    useContext: (context: { _currentValue: unknown }) =>
      hooks.intercept ? context._currentValue : actual.useContext(context),
    useRef: (initial: unknown) => {
      if (!hooks.intercept) return actual.useRef(initial);
      const i = hooks.refCursor++;
      if (!(i in hooks.refs)) hooks.refs[i] = { current: initial };
      return hooks.refs[i];
    },
  };
}
/** Starts a fresh component instance. */
export function resetHooks(intercept = true) {
  hooks.intercept = intercept;
  hooks.values = [];
  hooks.refs = [];
  hooks.effects = [];
  hooks.cursor = 0;
  hooks.refCursor = 0;
}
/** Renders again with the recorded state, like a re-render of the same instance. */
export function rerender<T>(render: () => T): T {
  hooks.cursor = 0;
  hooks.refCursor = 0;
  hooks.effects = [];
  return render();
}
export type Element = ReactElement<Record<string, any>>;
const isElement = (node: unknown): node is Element =>
  typeof node === 'object' && node !== null && 'type' in node && 'props' in node;
export function nodes(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!isElement(node)) return [];
  // Shared components also take content outside their children.
  return [node, ...['children', 'footer', 'action'].flatMap(slot => nodes(node.props[slot]))];
}
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isElement(node)) return textOf(node.props.children);
  return '';
}
const componentName = (el: Element) => (el.type as { name?: string }).name;
/** A plain button, or the shared Button and IconButton, by its words or its name. */
export const button = (tree: Element[], label: string) =>
  tree.find(
    el =>
      (el.type === 'button' || componentName(el) === 'Button' || componentName(el) === 'IconButton') &&
      (textOf(el).includes(label) || !!el.props.label?.includes(label)),
  );
export async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
