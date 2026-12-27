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
vi.mock('../../core/api', () => ({ api: mock.api }));
import { mount, textOf } from '../../core/testRender';
import { AssistantsPanel } from './AssistantsPanel';
import { ALL_SCOPES, asked, PRESETS, ticked } from './assistants';

const now = Math.floor(Date.now() / 1000);
let state: any;
const calls = (path: string) => mock.api.mock.calls.filter(([p, body]) => p === path && body !== undefined);
let page: ReturnType<typeof mount>;
const switches = () => page.role('switch');
const turn = async (scope: string, on: boolean) => {
  const label = page.all(h => h.type === 'label' && textOf(h).startsWith('scope_' + scope))[0];
  page.all(h => h.props.role === 'switch', label)[0].props.onChange({ target: { checked: on } });
  await page.settle();
};
async function open() {
  page = mount(<AssistantsPanel />);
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
    configured: true,
    assistants: [
      { id: 'a1', name: 'Claude', created: now - 60, last_used: now - 10, ...ticked(PRESETS.suggest) },
    ],
    codes: [],
  };
  mock.api.mockImplementation(async (path: string, body?: any) => {
    if (path === '/access/assistants/pairing')
      return {
        ...body,
        code: 'ABCD-1234-EF56',
        expires: now + 300,
        pairing_string: 'galroon-pair:v1?a=1&b=2',
      };
    return body === undefined ? state : {};
  });
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
});

describe('what is ticked', () => {
  it('is a ready-made set when it matches one, whatever the order', () => {
    expect(ticked(['plans', 'suggest']).permission).toBe('suggest');
    expect(ticked([]).permission).toBe('read');
    expect(ticked([...PRESETS.auto].reverse()).permission).toBe('auto');
    expect(asked(ticked(['ratings', 'tags']))).toEqual({ permission: 'custom', scopes: ['tags', 'ratings'] });
    expect(asked({ permission: 'bypass', scopes: null })).toEqual({ permission: 'bypass' });
  });
});

describe('assistants', () => {
  it('changes a paired one switch by switch', async () => {
    await open();
    expect(page.text()).toContain('permission_suggest');
    await page.press('assistantPermissionOf:{"name":"Claude"}');
    expect(switches()).toHaveLength(ALL_SCOPES.length);
    expect(switches().filter(s => s.props.checked)).toHaveLength(2);
    await turn('ratings', true);
    expect(page.field(/^assistantPreset/).props.value).toBe('custom');
    await turn('plans', false);
    await page.press('save');
    expect(calls('/access/assistants/a1/permission')[0][1]).toEqual({
      permission: 'custom',
      scopes: ['suggest', 'ratings'],
    });
    expect(page.all(h => h.type === 'dialog')).toHaveLength(0);
  });
  it('replaces the switches with a warning for full access', async () => {
    await open();
    await page.press('assistantPermissionOf:{"name":"Claude"}');
    await page.type(/^assistantPreset/, 'bypass');
    expect(switches()).toHaveLength(0);
    expect(page.text()).toContain('assistantFullAccess');
    await page.type(/^assistantPreset/, 'auto');
    expect(switches().filter(s => s.props.checked)).toHaveLength(PRESETS.auto.length);
    await page.press('save');
    expect(calls('/access/assistants/a1/permission')[0][1]).toEqual({ permission: 'auto' });
  });
  it('pairs a new one with suggest rights and gives the command to run', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await open();
    await page.press('pairAssistant');
    expect(page.button('createPairCode').props.disabled).toBe(true);
    await page.type('assistantName', 'Codex');
    await page.press('createPairCode');
    expect(calls('/access/assistants/pairing')[0][1]).toEqual({ name: 'Codex', permission: 'suggest' });
    expect(textOf(page.all(h => h.props.className === 'pair-code')[0])).toContain('ABCD-1234-EF56');
    await page.press('copyCommand');
    expect(writeText).toHaveBeenCalledWith('galroon-mcp pair "galroon-pair:v1?a=1&b=2"');
  });
  it('keeps the switches and says why when saving fails', async () => {
    await open();
    await page.press('assistantPermissionOf:{"name":"Claude"}');
    await turn('tags', true);
    mock.api.mockRejectedValue(new Error('This AI assistant is no longer paired.'));
    await page.press('save');
    expect(page.role('alert').map(textOf).join()).toContain('no longer paired');
    expect(switches().filter(s => s.props.checked)).toHaveLength(3);
  });
  it('asks before revoking, takes codes back, and offers no pairing before there is an owner', async () => {
    state.codes = [{ id: 'c1', name: 'Codex', expires: now + 200, ...ticked(['tags']) }];
    await open();
    expect(page.text()).toContain('permissionCustomList:{"list":"scope_tags"}');
    await page.press('revokePairingCode');
    expect(calls('/access/assistants/c1/revoke')).toHaveLength(1);
    await page.press('moreOptionsFor:{"name":"Claude"}');
    await page.press('revokeDevice');
    expect(calls('/access/assistants/a1/revoke')).toHaveLength(0);
    await page.press('revokeDeviceYes');
    expect(calls('/access/assistants/a1/revoke')).toHaveLength(1);
    page.unmount();
    state = { configured: false, assistants: [], codes: [] };
    await open();
    expect(page.text()).toContain('assistantsNeedOwner');
    expect(page.buttons('pairAssistant')).toHaveLength(0);
  });
});
