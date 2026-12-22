import type { Root } from '../../core/api';

export const inside = (roots: Root[], sample: string) =>
  roots.length > 0 && roots.every(root => root.path?.startsWith(sample));

/** The folder that comes with the sample to file it into, or nothing in any other collection. */
export function sampleDestination(roots: Root[], sample?: string): string {
  if (!sample || !inside(roots, sample)) return '';
  return roots[0].path!.replace(/library[\\/]?$/, 'filed');
}
