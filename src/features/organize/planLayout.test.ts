import { describe, expect, it } from 'vitest';
import { planLayout } from './planLayout';
const item = (id: string, source: string, target: string) => ({ id, source, target, size: 2 });
describe('planLayout', () => {
  it('names the shared folders once and keeps every exact path', () => {
    const items = [
      item('a', '/nas/new/Game/disc1.iso', '/lib/Game [v1]/Std [x]/disc1.iso'),
      item('b', '/nas/new/Game/docs/read.txt', '/lib/Game [v1]/Std [x]/docs/read.txt'),
    ];
    const plan = planLayout({ items, operations: [{ id: 'b', state: 'failed', error: 'Taken' }] });
    expect(plan.source).toBe('/nas/new/Game/');
    expect(plan.target).toBe('/lib/Game [v1]/Std [x]/');
    expect(plan.files.map(f => [f.id, f.from, f.error])).toEqual([
      ['b', 'docs/read.txt', 'Taken'],
      ['a', 'disc1.iso', ''],
    ]);
    expect([plan.failed, plan.bytes]).toEqual([1, 4]);
    for (const f of plan.files) {
      const original = items.find(i => i.id === f.id)!;
      expect(plan.source + f.from).toBe(original.source);
      expect(plan.target + f.to).toBe(original.target);
    }
  });
  it('never cuts inside a folder name and reads Windows paths', () => {
    const plan = planLayout({
      items: [
        item('a', 'D:\\in\\Game A\\x.zip', 'D:\\lib\\1.zip'),
        item('b', 'D:\\in\\Game B\\x.zip', 'D:\\lib\\2.zip'),
      ],
      operations: [],
    });
    expect(plan.source).toBe('D:\\in\\');
    expect(plan.files[0].from).toBe('Game A\\x.zip');
    expect(plan.target).toBe('D:\\lib\\');
  });
});
