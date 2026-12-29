export type Predicate = {
  field: string;
  mode: 'any' | 'all' | 'none';
  values: string[];
  exclude: boolean;
  include_unknown: boolean;
};
export type Rule =
  | { kind: 'group'; join: 'all' | 'any'; children: Rule[] }
  | { kind: 'field'; predicate: Predicate }
  | { kind: 'year'; from: number; to: number; exclude: boolean; include_unknown: boolean }
  | {
      kind: 'edition';
      join: 'all' | 'any';
      conditions: Predicate[];
      exclude: boolean;
      include_unknown: boolean;
    };
export type Definition = {
  schema_version: 1;
  scope: 'collection' | 'stored_references';
  sort: 'title' | 'year';
  descending: boolean;
  rule: Rule;
};
export type SmartList = {
  id: string;
  name: string;
  description: string;
  pinned: boolean;
  revision: number;
  deleted: boolean;
  needs_repair: boolean;
  definition: Definition;
};
export type SmartResult = {
  update_pending?: boolean;
  update_error?: string;
  newer_available?: boolean;
  computed: boolean;
  snapshot?: string;
  total?: number;
  created?: number;
  unknown_count?: number;
  collection_count?: number;
  external_count?: number;
  needs_repair?: boolean;
  definition_changed?: boolean;
  entries: { position: number; work_key: string; title: string }[];
  next_after?: number | null;
};
export const newPredicate = (field: string, values: string[] = []): Predicate => ({
  field,
  mode: 'any',
  values,
  exclude: false,
  include_unknown: false,
});
export const newCondition = (): Rule => ({
  kind: 'field',
  predicate: newPredicate('status', ['backlog']),
});
export const newDefinition = (): Definition => ({
  schema_version: 1,
  scope: 'collection',
  sort: 'title',
  descending: false,
  rule: { kind: 'group', join: 'all', children: [newCondition()] },
});

/** `original` is VNDB's own name for a translated tag. */
export type Options = Record<string, { id: string; name: string; original?: string }[]>;
type Translate = (key: string, values?: Record<string, unknown>) => string;

/** Fields a work has exactly one value of read as "is"; the others hold several and read as "has". */
const SINGLE = ['status', 'favorite', 'matching_state', 'organizing_state'];
/** What Galroon records itself is always known. The rest comes from VNDB or an edition and can be missing. */
const ALWAYS_KNOWN = [...SINGLE, 'personal_tags', 'source_locations'];
export const isSingle = (field: string) => SINGLE.includes(field);
export const canBeUnknown = (field: string) => !ALWAYS_KNOWN.includes(field);

/** A match mode and "exclude" are one choice for people. `none` is the opposite of `any`, so both spellings agree. */
export type Verb = 'any' | 'all' | 'none' | 'not_all';
export function verbOf({ mode, exclude }: Pick<Predicate, 'mode' | 'exclude'>): Verb {
  if (!exclude) return mode;
  return mode === 'any' ? 'none' : mode === 'none' ? 'any' : 'not_all';
}
export const withVerb = (predicate: Predicate, verb: Verb): Predicate => ({
  ...predicate,
  mode: verb === 'not_all' ? 'all' : verb,
  exclude: verb === 'not_all',
});

/** Core refuses a rule with an empty condition; the editor waits for it to be filled instead of showing that. */
export function isComplete(rule: Rule): boolean {
  if (rule.kind === 'group') return rule.children.length > 0 && rule.children.every(isComplete);
  if (rule.kind === 'field') return rule.predicate.values.length > 0;
  if (rule.kind === 'year')
    return (
      Number.isInteger(rule.from) &&
      Number.isInteger(rule.to) &&
      rule.from >= 1 &&
      rule.to <= 9999 &&
      rule.from <= rule.to
    );
  return rule.conditions.length > 0 && rule.conditions.every(p => p.values.length > 0);
}

/** The rule as a sentence, for people who will never open the editor. */
export function summarizeRule(rule: Rule, t: Translate, options: Options, locale: string): string {
  const list = (names: string[], type: 'conjunction' | 'disjunction') =>
    new Intl.ListFormat(locale, { type }).format(names);
  const unknown = (text: string, on: boolean) => (on ? t('smartSayUnknown', { text }) : text);
  const predicate = (p: Predicate) => {
    const verb = verbOf(p);
    const names = p.values.map(
      id => options[p.field]?.find(option => option.id === id)?.name || t('smartUnavailableValue'),
    );
    if (p.field === 'favorite' && verb === 'any' && names.length === 1) return names[0];
    const values = list(names, verb === 'any' || verb === 'none' ? 'disjunction' : 'conjunction');
    const say = isSingle(p.field) && (verb === 'any' || verb === 'none') ? 'smartSayIs_' : 'smartSayHas_';
    return unknown(t(say + verb, { field: t('smartField_' + p.field), values }), p.include_unknown);
  };
  const join = (parts: string[], all: boolean) => parts.join(t(all ? 'smartAnd' : 'smartOr'));
  const say = (part: Rule, root: boolean): string => {
    if (part.kind === 'field') return predicate(part.predicate);
    if (part.kind === 'year') {
      const years = part.from === part.to ? String(part.from) : `${part.from}–${part.to}`;
      return unknown(t(part.exclude ? 'smartSayNotYears' : 'smartSayYears', { years }), part.include_unknown);
    }
    if (part.kind === 'edition')
      return unknown(
        t(part.exclude ? 'smartSayNoEdition' : 'smartSayEdition', {
          text: join(part.conditions.map(predicate), part.join === 'all'),
        }),
        part.include_unknown,
      );
    const text = join(
      part.children.map(child => say(child, false)),
      part.join === 'all',
    );
    return root || part.children.length < 2 ? text : t('smartSayGroup', { text });
  };
  const sentence = say(rule, true);
  return sentence.charAt(0).toLocaleUpperCase(locale) + sentence.slice(1);
}
