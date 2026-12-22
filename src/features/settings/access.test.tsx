import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  }),
}));
vi.mock('../../core/api', () => ({ api: mock.api, coreUrl: () => 'http://127.0.0.1:14800' }));
import { mount, textOf } from '../../core/testRender';
import { AccessPanel } from './AccessPanel';

const now = Math.floor(Date.now() / 1000);
const device = (id: string, name: string, role: string, more = {}) => ({
  id,
  name,
  role,
  created: now - 60,
  expires: null as number | null,
  last_used: now - 10,
  revoked: false,
  permission: null as string | null,
  ...more,
});
let state: Record<string, any>;
const calls = (path: string) => mock.api.mock.calls.filter(([p, body]) => p === path && body !== undefined);
const row = (page: ReturnType<typeof mount>, name: string) =>
  page.all(h => String(h.props.className).split(' ')[0] === 'set-row' && textOf(h).includes(name))[0];
let page: ReturnType<typeof mount>;
async function open() {
  page = mount(<AccessPanel />);
  await page.settle();
}
beforeEach(() => {
  vi.stubGlobal('document', {
    activeElement: null,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  mock.api.mockReset();
  state = {
    '/access/status': { configured: true },
    '/access/devices': [device('dev-1', 'My Laptop', 'desktop')],
    '/access/pairing-codes': [{ id: 'code-1', name: 'Pending Tablet', role: 'web', expires: now + 240 }],
    '/access/network': {
      status: 'configured',
      settings: {
        version: 1,
        enabled: true,
        address: '192.168.50.154',
        port: 14830,
        hostnames: ['nas.local'],
      },
      certificate_sha256: 'AA:BB:CC',
      spki_fingerprint: 'sha256:SPKI123',
    },
  };
  mock.api.mockImplementation(async (path: string, body?: any) => {
    if (body === undefined) return state[path];
    return {};
  });
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
});

describe('owner password', () => {
  it('explains what a change does before it is confirmed, and refuses short or different passwords', async () => {
    await open();
    await page.press('changeOwnerPassword');
    await page.type('ownerPassword', 'short');
    await page.type('confirmOwnerPassword', 'short');
    expect(page.button('continue').props.disabled).toBe(true);
    await page.type('ownerPassword', 'long enough password');
    expect(page.button('continue').props.disabled).toBe(true);
    await page.type('confirmOwnerPassword', 'long enough password');
    await page.press('continue');
    expect(page.text()).toContain('passwordResetReview');
    expect(calls('/access/password')).toHaveLength(0);
    await page.press('confirmPasswordReset');
    expect(calls('/access/password')[0][1]).toEqual({ password: 'long enough password' });
    expect(page.role('radiogroup')).toHaveLength(0);
    expect(page.buttons('confirmPasswordReset')).toHaveLength(0);
  });
  it('sets a first password through setup and offers no devices before that', async () => {
    state['/access/status'] = { configured: false };
    await open();
    expect(page.buttons('pairDevice')).toHaveLength(0);
    await page.press('setupOwner');
    await page.type('ownerPassword', 'long enough password');
    await page.type('confirmOwnerPassword', 'long enough password');
    await page.press('continue');
    expect(page.text()).toContain('ownerSetupReview');
    await page.press('confirmOwnerSetup');
    expect(calls('/access/setup')).toHaveLength(1);
  });
});

describe('home network', () => {
  it('shows the fingerprints, saves the settings and says that Core needs a restart', async () => {
    await open();
    expect(page.text()).toContain('AA:BB:CC');
    expect(page.text()).toContain('sha256:SPKI123');
    expect(page.text()).toContain('https://192.168.50.154:14830');
    await page.press('change');
    expect(page.field('lanAddress').props.value).toBe('192.168.50.154');
    expect(page.field('lanPort').props.value).toBe('14830');
    expect(page.field('lanHostnames').props.value).toBe('nas.local');
    await page.type('lanAddress', '192.168.50.200');
    await page.type('lanPort', '70000');
    expect(page.button('save').props.disabled).toBe(true);
    await page.type('lanPort', '14831');
    await page.type('lanHostnames', 'nas.local, galroon.lan');
    await page.press('save');
    expect(calls('/access/network')[0][1]).toEqual({
      enabled: true,
      address: '192.168.50.200',
      port: 14831,
      hostnames: ['nas.local', 'galroon.lan'],
    });
    expect(page.role('status').map(textOf).join()).toContain('lanRestartRequired');
  });
  it('keeps the sheet open with the reason when saving fails', async () => {
    await open();
    mock.api.mockImplementation(async (path: string, body?: unknown) => {
      if (body) throw new Error('Address is not private');
      return state[path];
    });
    await page.press('change');
    await page.press('save');
    expect(page.role('alert').map(textOf).join()).toContain('Address is not private');
    expect(page.field('lanAddress').props.value).toBe('192.168.50.154');
  });
});

describe('devices', () => {
  it('asks before revoking a device and can be cancelled', async () => {
    await open();
    const revoke = async () => {
      await page.press('moreOptionsFor:{"name":"My Laptop"}');
      await page.press('revokeDevice');
    };
    await revoke();
    expect(calls('/access/devices/dev-1/revoke')).toHaveLength(0);
    expect(page.text()).toContain('revokeDeviceConfirm:{"name":"My Laptop"}');
    await page.press('cancel');
    expect(page.buttons('revokeDeviceYes')).toHaveLength(0);
    await revoke();
    await page.press('revokeDeviceYes');
    expect(calls('/access/devices/dev-1/revoke')).toHaveLength(1);
  });
  it('pairs a browser, shows the code and pairing string to copy, and cancels waiting codes', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    mock.api.mockImplementation(async (path: string, body?: any) => {
      if (path === '/access/pairing')
        return {
          id: 'code-2',
          name: body.name,
          role: body.role,
          code: 'ABCD-1234-EFGH',
          expires: now + 300,
          pairing_string: 'galroon-pair:v1?host=192.168.50.154',
          certificate_sha256: 'AA:BB:CC',
        };
      if (path === '/access/pairing-codes/code-1/revoke') state['/access/pairing-codes'] = [];
      return body === undefined ? state[path] : {};
    });
    await open();
    await page.press('pairDevice');
    await page.type('deviceName', 'Living Room Browser');
    page.all(h => h.props.type === 'radio' && h.props.value === 'web')[0].props.onChange();
    await page.settle();
    await page.press('createPairCode');
    expect(calls('/access/pairing')[0][1]).toEqual({ name: 'Living Room Browser', role: 'web' });
    const code = page.all(h => h.props.className === 'pair-code')[0];
    expect(textOf(code)).toContain('ABCD-1234-EFGH');
    expect(textOf(code)).toContain('galroon-pair:v1?host=192.168.50.154');
    await page.press('copyPairingString');
    expect(writeText).toHaveBeenCalledWith('galroon-pair:v1?host=192.168.50.154');
    await page.press('done');
    expect(row(page, 'Pending Tablet')).toBeDefined();
    await page.press('revokePairingCode');
    expect(calls('/access/pairing-codes/code-1/revoke')).toHaveLength(1);
    expect(row(page, 'Pending Tablet')).toBeUndefined();
  });
  it('pairs an assistant in suggest mode by default and changes the mode of a paired one', async () => {
    state['/access/devices'] = [
      device('dev-ai', 'Claude', 'desktop', { permission: 'suggest' }),
      device('dev-web', 'Kitchen PC', 'web', { expires: now + 600 }),
    ];
    mock.api.mockImplementation(async (path: string, body?: any) => {
      if (path === '/access/pairing')
        return { ...body, id: 'code-3', code: 'AAAA-BBBB-CCCC', expires: now + 300 };
      if (path === '/access/devices/dev-ai/permission') {
        state['/access/devices'][0].permission = body.permission;
        return {};
      }
      return state[path];
    });
    await open();
    // Only desktop credentials carry a mode that can be changed.
    expect(page.all(h => h.type === 'select', row(page, 'Kitchen PC'))).toHaveLength(0);
    const mode = 'pairPermissionFor:{"name":"Claude"}';
    expect(page.field(mode).props.value).toBe('suggest');
    await page.type(mode, 'auto');
    expect(calls('/access/devices/dev-ai/permission')[0][1]).toEqual({ permission: 'auto' });
    expect(page.field(mode).props.value).toBe('auto');

    await page.press('pairDevice');
    await page.type('deviceName', 'Claude Desktop');
    page.all(h => h.props.type === 'radio' && h.props.value === 'assistant')[0].props.onChange();
    await page.settle();
    const sheet = page.all(h => h.type === 'dialog')[0];
    expect(page.field(/^pairPermission/, sheet).props.value).toBe('suggest');
    expect(textOf(sheet)).toContain('permissionHint');
    await page.type(/^pairPermission/, 'read', sheet);
    await page.press('createPairCode');
    expect(calls('/access/pairing')[0][1]).toEqual({
      name: 'Claude Desktop',
      role: 'desktop',
      permission: 'read',
    });
    expect(textOf(page.all(h => h.type === 'dialog')[0])).toContain('permission_read');
  });
  it('puts revoked and expired devices away without any control', async () => {
    state['/access/devices'] = [
      device('a', 'Old phone', 'web', { expires: now - 5 }),
      device('b', 'Old PC', 'desktop', { revoked: true, permission: 'bypass' }),
    ];
    await open();
    const former = page.all(h => h.type === 'details' && textOf(h).includes('formerDevices'))[0];
    expect(textOf(former)).toContain('Old phone');
    expect(textOf(former)).toContain('Old PC');
    expect(page.all(h => h.type === 'button' || h.type === 'select', former)).toHaveLength(0);
  });
});
