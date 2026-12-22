import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ invoke: vi.fn(), select: vi.fn(), update: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  }),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mock.invoke }));
vi.mock('../../core/api', () => ({
  selectConnection: mock.select,
  updateConnectionEndpoint: mock.update,
  subscribeConnection: vi.fn(),
  connectionSnapshot: () => ({ phase: 'repair_required', error: '' }),
}));
import { mount, textOf } from '../../core/testRender';
import { ConnectionsPanel } from './ConnectionsPanel';

let page: ReturnType<typeof mount>;
const nas = { id: 'n1', name: 'NAS', url: 'https://192.168.1.20:14830', library_id: 'l', device_id: 'd' };
beforeEach(async () => {
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} });
  for (const fn of Object.values(mock)) fn.mockReset();
  mock.invoke.mockResolvedValue({ selected: null, entries: [nas] });
  page = mount(<ConnectionsPanel />);
  await page.settle();
});
afterEach(() => {
  page.unmount();
  vi.unstubAllGlobals();
});
const chooseCode = async () => {
  page.role('radio')[1].props.onClick();
  await page.settle();
};

it('pairs with the trimmed string of a Core on the network', async () => {
  await page.press('addPairedCore');
  await page.type('pastePairingString', ' galroon-pair:v1?fixture ');
  await page.press('savePairing');
  expect(mock.invoke).toHaveBeenCalledWith('pair_lan_connection', { pairing: 'galroon-pair:v1?fixture' });
  expect(page.all(h => h.type === 'dialog')).toHaveLength(0);
});
it('pairs with an address and a complete code', async () => {
  await page.press('addPairedCore');
  await chooseCode();
  await page.type('pairingCode', 'ABCD-1234');
  expect(page.button('savePairing').props.disabled).toBe(true);
  await page.type('pairingCode', 'ABCD-1234-EFGH');
  await page.press('savePairing');
  expect(mock.invoke).toHaveBeenCalledWith('pair_connection', {
    url: 'http://127.0.0.1:14800',
    code: 'ABCD-1234-EFGH',
  });
});
it('keeps the string and shows why pairing failed', async () => {
  await page.press('addPairedCore');
  mock.invoke.mockRejectedValue(new Error('Fingerprint mismatch'));
  await page.type('pastePairingString', 'pairing fixture');
  await page.press('savePairing');
  expect(page.role('alert').map(textOf)).toEqual(['Fingerprint mismatch']);
  expect(page.field('pastePairingString').props.value).toBe('pairing fixture');
});
it('explains switching, forgetting and revoking before doing any of them', async () => {
  await page.press('openCollection');
  expect(mock.select).not.toHaveBeenCalled();
  expect(page.text()).toContain('switchCoreReview');
  await page.press('openCollection', page.role('group')[0]);
  expect(mock.select).toHaveBeenCalledWith('n1');

  for (const [action, question, forget] of [
    ['forgetConnection', 'forgetCoreReview', true],
    ['revokePairing', 'revokeCoreReview', false],
  ] as const) {
    mock.invoke.mockClear();
    await page.press('moreOptionsFor:{"name":"NAS"}');
    await page.press(action);
    expect(page.text()).toContain(question);
    expect(mock.invoke).not.toHaveBeenCalled();
    await page.press(action, page.role('group')[0]);
    expect(mock.invoke).toHaveBeenCalledWith('remove_connection', { id: 'n1', forget });
  }
});
it('verifies a changed address of the same Core', async () => {
  await page.press('moreOptionsFor:{"name":"NAS"}');
  await page.press('changeCoreAddress');
  await page.type('coreAddress', 'https://192.168.1.21:14830');
  await page.press('verifyCoreAddress');
  expect(mock.update).toHaveBeenCalledWith('n1', 'https://192.168.1.21:14830');
});
