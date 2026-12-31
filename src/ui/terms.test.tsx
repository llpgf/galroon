import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn(), language: 'zh-TW' }));
vi.mock('react', async original =>
  (await import('../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: mock.language } }),
}));
vi.mock('../core/api', () => ({ api: mock.api }));
import { mount } from '../core/testRender';
import { TermsProvider, originalName } from './terms';

const table = {
  lang: 'zh-TW',
  tags: { Drama: '戲劇' },
  traits: { i1: '頭髮', i29: '短髮' },
};
type Value = {
  tag: (name: string) => string;
  sourceTag: (id: string, name: string) => string;
  trait: (id: string | undefined, name: string) => string;
  group: (name: string) => string;
};
/** What the provider hands down, read from the element it returns. */
let value: Value;
let page: ReturnType<typeof mount>;
async function open(available = true) {
  function Probe() {
    const element = TermsProvider({ available, children: null }) as unknown as { props: { value: Value } };
    value = element.props.value;
    return null;
  }
  page = mount(<Probe />);
  await page.settle();
}
beforeEach(() => {
  mock.language = 'zh-TW';
  mock.api.mockReset();
  mock.api.mockResolvedValue(table);
});
afterEach(() => page.unmount());

describe('names of tags and traits', () => {
  it('keeps separate translations for equal source labels and reads the older table by name', async () => {
    mock.api.mockResolvedValue({ ...table, tag_ids: { g1: '甲', g2: '乙' } });
    await open();
    expect(value.sourceTag('g1', 'Same')).toBe('甲');
    expect(value.sourceTag('g2', 'Same')).toBe('乙');
    expect(value.tag('Same')).toBe('Same');
  });
  it('are translated by name for tags and by id for traits, and stay as they are otherwise', async () => {
    await open();
    expect(value.tag('Drama')).toBe('戲劇');
    expect(value.sourceTag('g123', 'Drama')).toBe('戲劇');
    expect(value.tag('Something New')).toBe('Something New');
    expect(value.tag('constructor')).toBe('constructor');
    expect(value.trait('i29', 'Short')).toBe('短髮');
    expect(value.trait('i3348', 'Short')).toBe('Short');
    expect(value.trait(undefined, 'Short')).toBe('Short');
    expect(value.group('Hair')).toBe('頭髮');
    expect(value.group('Other')).toBe('Other');
    expect(originalName('戲劇', 'Drama')).toBe('Drama');
    expect(originalName('Drama', 'Drama')).toBeUndefined();
  });
  it('stay in English in English, with an older Core, and when Core does not answer', async () => {
    mock.language = 'en';
    await open();
    expect(mock.api).not.toHaveBeenCalled();
    page.unmount();
    mock.language = 'zh-TW';
    await open(false);
    expect(mock.api).not.toHaveBeenCalled();
    page.unmount();
    mock.api.mockRejectedValue(new Error('offline'));
    await open();
    expect(value.tag('Drama')).toBe('Drama');
  });
  it('are never those of another language', async () => {
    mock.language = 'ja';
    await open();
    expect(value.tag('Drama')).toBe('Drama');
  });
});
