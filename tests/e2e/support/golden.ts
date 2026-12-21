// Compares Core's catalog with the user-reviewed answer key (tests/e2e/golden/nas_testset.json).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Core } from './core';

type Expect = {
  work?: string;
  works?: string[];
  unmatched?: boolean;
  remake_release?: string;
  card_title?: string;
  card_released?: string;
  same_edition_as?: string;
  bonus_only?: boolean;
  manual?: boolean;
  split?: Record<string, Expect>;
};
export const GOLDEN: { folders: Record<string, Expect> } = JSON.parse(
  readFileSync(fileURLToPath(new URL('../golden/nas_testset.json', import.meta.url)), 'utf8'),
);

export type Resource = {
  id: string;
  path: string;
  files: number;
  work_id?: string | null;
  release?: string;
  bindings: { work_id: string; release_id: string | null; role: string }[];
};
export type Work = {
  id: string;
  revision: number;
  tags?: unknown[];
  vndb_id?: string | null;
  title: string;
  original_title?: string | null;
  released?: string | null;
  developer?: string | null;
  cover?: string | null;
  resources?: number;
};
export type Row = {
  folder: string;
  member?: string;
  expected: string;
  actual: string;
  verdict: 'ok' | 'unmatched' | 'FALSE MATCH' | 'missing';
};

export async function catalog(core: Core) {
  const resources = await core.api<Resource[]>('/resources');
  const works = await core.api<Work[]>('/works');
  return { resources, works, byId: new Map(works.map(w => [w.id, w])) };
}

/** Grades every golden folder (and split member). False matches are hard failures. */
export async function grade(core: Core) {
  const { resources: all, byId } = await catalog(core);
  // A resource left without files (e.g. a folder later split into members) is not part of the collection.
  // Paths are compared in NFC: macOS/exFAT may return decomposed kana (デ = テ + ゛).
  const resources = all.filter(r => r.files > 0).map(r => ({ ...r, path: r.path.normalize('NFC') }));
  const nfc = (s: string) => s.normalize('NFC');
  const rows: Row[] = [];
  const judge = (folder: string, member: string | undefined, want: Expect, found: Resource[]) => {
    const expectedIds = new Set(want.works || (want.work ? [want.work] : []));
    const expected = [...expectedIds].sort().join(', ') || 'unmatched';
    if (found.length === 0) {
      rows.push({ folder, member, expected, actual: '(no resource)', verdict: 'missing' });
      return;
    }
    for (const r of found) {
      const workIds = new Set(r.bindings.map(b => b.work_id));
      if (!want.works && r.work_id) workIds.add(r.work_id);
      const actualIds = new Set(
        [...workIds].map(id => {
          const work = byId.get(id);
          return work?.vndb_id || (work ? `manual:${work.title}` : `unknown:${id}`);
        }),
      );
      const actual = [...actualIds].sort().join(', ') || 'unmatched';
      let verdict: Row['verdict'];
      if (!workIds.size) verdict = want.unmatched || want.manual ? 'ok' : 'unmatched';
      else if (want.unmatched || [...actualIds].some(id => !expectedIds.has(id))) verdict = 'FALSE MATCH';
      else verdict = actualIds.size === expectedIds.size ? 'ok' : 'unmatched';
      rows.push({ folder, member, expected, actual, verdict });
    }
  };
  for (const [folder, want] of Object.entries(GOLDEN.folders)) {
    if (want.split) {
      for (const [member, m] of Object.entries(want.split))
        judge(
          folder,
          member,
          m,
          resources.filter(
            r => r.path === nfc(`${folder}/${member}`) || r.path === nfc(`${folder}\\${member}`),
          ),
        );
      const whole = resources.filter(r => r.path === nfc(folder));
      if (whole.length)
        rows.push({
          folder,
          expected: 'split into members',
          actual: 'single resource',
          verdict: whole.some(r => r.work_id || r.bindings.length) ? 'FALSE MATCH' : 'unmatched',
        });
    } else
      judge(
        folder,
        undefined,
        want,
        resources.filter(r => r.path === nfc(folder)),
      );
  }
  return rows;
}

export function summary(rows: Row[]) {
  const count = (v: Row['verdict']) => rows.filter(r => r.verdict === v).length;
  const table = rows
    .map(
      r =>
        `${r.verdict.padEnd(11)} ${(r.member ? `${r.folder} / ${r.member}` : r.folder).slice(0, 90).padEnd(92)} want ${r.expected.padEnd(9)} got ${r.actual}`,
    )
    .join('\n');
  return {
    ok: count('ok'),
    unmatched: count('unmatched') + count('missing'),
    falseMatches: count('FALSE MATCH'),
    table,
  };
}

/** Split members replace their parent folder in the expected graded rows. */
function expectations() {
  return Object.values(GOLDEN.folders).flatMap(want => (want.split ? Object.values(want.split) : [want]));
}

export function expectedRows({ includeManual = true } = {}) {
  return expectations().filter(want => includeManual || !want.manual).length;
}

/** Expected number of Collection cards: one per distinct work, remakes count separately from originals. */
export function expectedCards() {
  const keys = new Set<string>();
  for (const e of expectations()) {
    if (e.manual || e.unmatched) continue;
    if (e.work) keys.add(e.remake_release || e.work);
    for (const id of e.works || []) keys.add(id);
  }
  return keys.size;
}

/** Name, size and mtime of every file under a folder: proof that read-only flows changed nothing. */
export function fingerprint(root: string) {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else out.push(`${p.slice(root.length)}\t${s.size}\t${s.mtimeMs}`);
    }
  };
  walk(root);
  return out;
}
