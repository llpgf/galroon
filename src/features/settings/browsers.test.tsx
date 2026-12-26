import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
    i18n: { language: 'en' },
  }),
}));
vi.mock('../../core/api', () => ({ api: mock.api }));
import { mount } from '../../core/testRender';
import { BrowsersPanel } from './BrowsersPanel';

const now = Math.floor(Date.now() / 1000);
const browser = (id: string, more = {}) => ({
  id,
  name: id,
  current: false,
  read_only: false,
  remote: false,
  created: now - 60,
  expires: now + 3600,
  last_used: now - 10,
  ...more,
});
let list: ReturnType<typeof browser>[], page: ReturnType<typeof mount>;
const revoked = () => mock.api.mock.calls.filter(([, body]) => body !== undefined).map(([path]) => path);
async function open() {
  page = mount(<BrowsersPanel />);
  await page.settle();
}
beforeEach(() => {
  mock.api.mockReset();
  list = [browser('mine', { current: true }), browser('phone', { remote: true })];
  mock.api.mockImplementation(async (path: string, body?: unknown) => {
    if (body === undefined) return list;
    list = list.filter(b => !path.includes(b.id));
    return {};
  });
});
afterEach(() => page.unmount());

describe('signed-in browsers', () => {
  it('signs out another browser after asking once more', async () => {
    await open();
    expect(page.text()).toContain('outsideBrowser');
    expect(page.text()).not.toContain('mine');
    const press = async (label: string) => {
      page
        .all(h => h.type === 'button' && (h.props['aria-label'] || '').startsWith(label))[0]
        .props.onClick();
      await page.settle();
    };
    await press('signOutNamed');
    expect(revoked()).toEqual([]);
    await page.press('signOut');
    expect(revoked()).toEqual(['/access/browsers/phone/revoke']);
    expect(page.text()).not.toContain('phone');
  });
  it('is not there when no other browser is signed in', async () => {
    list = [browser('mine', { current: true })];
    await open();
    expect(page.text()).toBe('');
  });
  it('shows why the list could not be read', async () => {
    mock.api.mockRejectedValue(new Error('No answer'));
    await open();
    expect(page.role('alert').length + page.text().split('No answer').length - 1).toBeGreaterThan(0);
  });
});
