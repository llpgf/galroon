import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  webPair: vi.fn(),
  webLogin: vi.fn(),
  webAccessTransport: vi.fn(),
  api: vi.fn(),
  setSession: vi.fn(),
}));
vi.mock('react', async original =>
  (await import('../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../core/api', () => ({ ...mock, browserCoreUrl: () => 'https://nas.local' }));
import { mount, textOf } from '../core/testRender';
import { WebLogin } from './WebLogin';

const connected = vi.fn();
let page: ReturnType<typeof mount>;
const told = vi.fn();
async function open() {
  page = mount(<WebLogin onConnected={connected} onTransport={told} />);
  await page.settle();
}
/** The form a person can see that asks for this. */
const form = (label: string) =>
  page.all(h => h.type === 'form' && textOf(h).includes(label)).find(h => !h.props.hidden);
const problem = () => page.role('alert').map(textOf);
const usePassword = async () => {
  page.role('radio')[1].props.onClick();
  await page.settle();
};
const saved = new Map<string, string>();
beforeEach(() => {
  saved.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  vi.clearAllMocks();
  mock.webPair.mockResolvedValue({});
  mock.webLogin.mockResolvedValue({});
  mock.webAccessTransport.mockResolvedValue('loopback');
  connected.mockResolvedValue(undefined);
});
afterEach(() => {
  page.unmount();
  vi.unstubAllGlobals();
});
describe('browser sign-in', () => {
  it('offers both ways, starts with the code, and sends only the code', async () => {
    await open();
    expect(page.role('radio').map(textOf)).toEqual(['pairingCode', 'ownerPassword']);
    expect(form('ownerPassword')).toBeUndefined();
    await page.type('pairingCode', ' abcd-1234-abcd ');
    await page.press('webPairSignIn');
    expect(mock.webPair).toHaveBeenCalledWith('https://nas.local', 'abcd-1234-abcd');
    expect(mock.webLogin).not.toHaveBeenCalled();
    expect(connected).toHaveBeenCalledTimes(1);
  });
  it('offers the same on a home network while hiding the development token', async () => {
    mock.webAccessTransport.mockResolvedValue('lan');
    await open();
    expect(page.role('radio')).toHaveLength(2);
    expect(form('accessToken')).toBeUndefined();
  });
  it('signs in with the password, clears it and remembers the way for next time', async () => {
    await open();
    await usePassword();
    await page.type('ownerPassword', 'owner password fixture');
    await page.press('signInOwnerBrowser');
    expect(mock.webLogin).toHaveBeenCalledWith('https://nas.local', 'owner password fixture', 'ownerBrowser');
    expect(connected).toHaveBeenCalledTimes(1);
    expect(page.field('ownerPassword').props.value).toBe('');
    expect([...saved.values()]).toEqual(['password']);
    page.unmount();
    await open();
    expect(form('ownerPassword')).toBeDefined();
  });
  it('keeps the form and shows the original error when the password is refused', async () => {
    mock.webLogin.mockRejectedValue(new Error('Origin not allowed'));
    await open();
    await usePassword();
    await page.type('ownerPassword', 'password fixture');
    await page.type('deviceNameOptional', 'Browser');
    await page.press('signInOwnerBrowser');
    expect(mock.webLogin).toHaveBeenCalledWith('https://nas.local', 'password fixture', 'Browser');
    expect(form('ownerPassword')).toBeDefined();
    expect(page.role('radio')).toHaveLength(2);
    expect(problem()).toEqual(['Origin not allowed']);
    expect(saved.size).toBe(0);
    expect(connected).not.toHaveBeenCalled();
  });
  it('shows a refused code and clears the message when switching ways', async () => {
    mock.webPair.mockRejectedValue(new Error('Invalid code'));
    await open();
    await page.type('pairingCode', 'abcd');
    await page.press('webPairSignIn');
    expect(problem()).toEqual(['Invalid code']);
    expect(page.field('pairingCode').props.value).toBe('abcd');
    await usePassword();
    expect(problem()).toEqual([]);
    expect(connected).not.toHaveBeenCalled();
  });
  describe('outside the home', () => {
    const signIn = async (code: string) => {
      await page.type('ownerPassword', 'owner password fixture');
      await page.type('signInCode', code);
      await page.press('signInOwnerBrowser');
    };
    beforeEach(async () => {
      mock.webAccessTransport.mockResolvedValue('remote');
      vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)' });
      await open();
    });
    it('asks for the password and the code together and never for a pairing code', async () => {
      expect(told).toHaveBeenCalledWith('remote');
      expect(page.role('radio')).toHaveLength(0);
      expect(form('pairingCode')).toBeUndefined();
      expect(page.field('signInCode').props.autoComplete).toBe('one-time-code');
      await signIn('123 456');
      expect(mock.webLogin).toHaveBeenCalledWith(
        'https://nas.local',
        'owner password fixture',
        'iPhone',
        '123456',
      );
      expect(connected).toHaveBeenCalledTimes(1);
      expect(page.field('ownerPassword').props.value).toBe('');
      expect(saved.size).toBe(0);
    });
    it('keeps the password after a refusal and asks for a new code', async () => {
      mock.webLogin.mockRejectedValue(new Error('Not right'));
      await signIn('123456');
      expect(problem()).toEqual(['Not right']);
      expect(page.field('ownerPassword').props.value).toBe('owner password fixture');
      expect(page.field('signInCode').props.value).toBe('');
      expect(connected).not.toHaveBeenCalled();
    });
  });
  it('shows no form before it is known which one is needed', async () => {
    let answer!: (value: string) => void;
    mock.webAccessTransport.mockReturnValue(new Promise<string>(resolve => (answer = resolve)));
    await open();
    expect(page.all(h => h.type === 'form')).toHaveLength(0);
    answer('loopback');
    await page.settle();
    expect(page.role('radio')).toHaveLength(2);
  });
  it('ignores a transport answer that arrives after leaving', async () => {
    let answer!: (value: string) => void;
    mock.webAccessTransport.mockReturnValue(new Promise<string>(resolve => (answer = resolve)));
    await open();
    const [, signal] = mock.webAccessTransport.mock.calls[0];
    page.unmount();
    expect(signal.aborted).toBe(true);
    answer('lan');
    await page.settle();
  });
});
