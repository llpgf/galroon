import { expect, it } from 'vitest';

const sheets = import.meta.glob<string>('./*.css', { query: '?raw', import: 'default', eager: true });
// Classes one area owns and others only adjust where they put it.
const SHARED = new Set(['sheet-body', 'page-bar', 'work-section', 'work-tags', 'entry', 'update-progress']);

/** The area whose stylesheet comes last would restyle the other one's parts, and nothing else would notice. */
it('gives every class to one area', () => {
  const owners = new Map<string, Set<string>>();
  expect(Object.keys(sheets).length).toBeGreaterThan(8);
  for (const [file, text] of Object.entries(sheets)) {
    if (['./index.css', './tokens.css', './base.css', './motion.css', './ui.css'].includes(file)) continue;
    const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors] of css.matchAll(/([^{}]+)\{/g))
      for (const selector of selectors.split(','))
        for (const [, name] of selector.matchAll(/^\s*\.([\w-]+)/g))
          owners.set(name, (owners.get(name) || new Set()).add(file));
  }
  const contested = [...owners].filter(([name, files]) => files.size > 1 && !SHARED.has(name));
  expect(contested.map(([name, files]) => `${name}: ${[...files].join(', ')}`)).toEqual([]);
});
