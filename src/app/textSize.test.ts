import { describe, expect, it, vi } from 'vitest';

const zoom = vi.hoisted(() => ({ set: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ setZoom: zoom.set }) }));
const { TEXT_SIZES, setTextSize, sizeForKey } = await import('./textSize');

const press = (key: string, more = {}) => ({ key, metaKey: true, ctrlKey: false, altKey: false, ...more });
describe('text size', () => {
  it('steps through the sizes and stops at both ends', () => {
    expect(sizeForKey(press('='), 100)).toBe(110);
    expect(sizeForKey(press('+'), 150)).toBe(150);
    expect(sizeForKey(press('-'), 80)).toBe(80);
    expect(sizeForKey(press('0'), 150)).toBe(100);
    expect(sizeForKey(press('-', { metaKey: false, ctrlKey: true }), 100)).toBe(90);
  });
  it('leaves other keys and plain typing alone', () => {
    expect(sizeForKey(press('-', { metaKey: false }), 100)).toBeNull();
    expect(sizeForKey(press('0', { altKey: true }), 100)).toBeNull();
    expect(sizeForKey(press('k'), 100)).toBeNull();
  });
  it('asks the window for the zoom, once per change', async () => {
    setTextSize(125);
    setTextSize(125);
    await vi.waitFor(() => expect(zoom.set).toHaveBeenCalledWith(1.25));
    expect(zoom.set).toHaveBeenCalledTimes(1);
    expect(TEXT_SIZES).toContain(100);
  });
});
