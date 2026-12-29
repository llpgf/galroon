import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
});
import i18n from '../../i18n/i18n';
import {
  isComplete,
  newDefinition,
  newPredicate,
  summarizeRule,
  verbOf,
  withVerb,
  type Rule,
  type Verb,
} from './smartLists';

const options = {
  status: [
    { id: 'backlog', name: '想玩' },
    { id: 'playing', name: '遊玩中' },
  ],
  source_tags: [
    { id: 'g1', name: 'Romance' },
    { id: 'g2', name: 'Winter' },
  ],
  favorite: [{ id: 'true', name: '已標為最愛' }],
  confirmed_languages: [{ id: 'zh-Hant', name: '繁體中文' }],
  availability: [{ id: 'available', name: '可用' }],
};
const field = (name: string, values: string[], more = {}): Rule => ({
  kind: 'field',
  predicate: { ...newPredicate(name, values), ...more },
});
const say = (rule: Rule, locale = 'zh-TW') => summarizeRule(rule, i18n.getFixedT(locale), options, locale);

beforeAll(() => i18n.loadLanguages(['zh-TW', 'zh-CN', 'ja']));

describe('smart list rules', () => {
  it('reads as a sentence', () => {
    const rule: Rule = {
      kind: 'group',
      join: 'all',
      children: [
        field('status', ['backlog', 'playing']),
        {
          kind: 'group',
          join: 'any',
          children: [
            field('source_tags', ['g1', 'g2'], { mode: 'all' }),
            { kind: 'year', from: 2020, to: 2026, exclude: false, include_unknown: true },
          ],
        },
        {
          kind: 'edition',
          join: 'all',
          conditions: [
            newPredicate('confirmed_languages', ['zh-Hant']),
            newPredicate('availability', ['available']),
          ],
          exclude: false,
          include_unknown: false,
        },
      ],
    };
    expect(say(rule)).toBe(
      '遊玩狀態是想玩或遊玩中，且（VNDB 標籤同時有Romance和Winter，或發售於 2020–2026 年（資料不足也列入）），且有一個版本的語言有繁體中文，且檔案狀態有可用',
    );
    expect(say(rule, 'zh-CN')).toBe(
      '游玩状态是想玩或遊玩中，且（VNDB 标签同时有Romance和Winter，或发售于 2020–2026 年（数据不足也列入）），且有一个版本的语言有繁體中文，且文件状态有可用',
    );
    expect(say(rule, 'ja')).toBe(
      'プレイ状況が想玩または遊玩中、かつ（VNDB のタグにRomance、Winterをすべて含む、または発売年が 2020–2026 年（情報不足も含める））、かつ条件に合うエディションがある（言語に繁體中文を含む、かつファイルの状態に可用を含む）',
    );
    expect(say(field('favorite', ['true']))).toBe('已標為最愛');
    expect(say({ kind: 'year', from: 2024, to: 2024, exclude: true, include_unknown: false }, 'en')).toBe(
      'Not released in 2024',
    );
  });
  it('keeps the meaning of every stored mode and exclusion', () => {
    const verbs = (['any', 'all', 'none'] as const).flatMap(mode =>
      [false, true].map(exclude => [mode, exclude, verbOf({ mode, exclude })]),
    );
    expect(verbs).toEqual([
      ['any', false, 'any'],
      ['any', true, 'none'],
      ['all', false, 'all'],
      ['all', true, 'not_all'],
      ['none', false, 'none'],
      ['none', true, 'any'],
    ]);
    for (const verb of ['any', 'all', 'none', 'not_all'] as Verb[])
      expect(verbOf(withVerb(newPredicate('status', ['backlog']), verb))).toBe(verb);
  });
  it('knows a half-written rule', () => {
    expect(isComplete(newDefinition().rule)).toBe(true);
    expect(isComplete(field('source_tags', []))).toBe(false);
    expect(isComplete({ kind: 'year', from: 2025, to: 2020, exclude: false, include_unknown: false })).toBe(
      false,
    );
    expect(isComplete({ kind: 'group', join: 'all', children: [field('status', [])] })).toBe(false);
  });
});
