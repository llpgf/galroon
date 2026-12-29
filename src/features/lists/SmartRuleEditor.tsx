import { useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton } from '../../ui/Button';
import { Popover } from '../../ui/Menu';
import {
  canBeUnknown,
  isSingle,
  newCondition,
  newPredicate,
  verbOf,
  withVerb,
  type Options,
  type Predicate,
  type Rule,
  type Verb,
} from './smartLists';

const FIELD_GROUPS = [
  ['smartGroupMine', ['status', 'favorite', 'personal_tags']],
  ['smartGroupWork', ['year', 'source_tags', 'brands', 'people', 'person_roles', 'characters']],
  ['smartGroupFiles', ['edition', 'source_locations', 'organizing_state', 'matching_state']],
] as const;
const EDITION_FIELDS = ['confirmed_languages', 'platforms', 'availability'];
/** Up to this many values are shown as buttons; longer lists get a search. */
const INLINE = 10;

const conditionFor = (field: string): Rule =>
  field === 'year'
    ? {
        kind: 'year',
        from: new Date().getFullYear() - 5,
        to: new Date().getFullYear(),
        exclude: false,
        include_unknown: false,
      }
    : field === 'edition'
      ? {
          kind: 'edition',
          join: 'all',
          conditions: [newPredicate(EDITION_FIELDS[0])],
          exclude: false,
          include_unknown: false,
        }
      : field === 'group'
        ? { kind: 'group', join: 'any', children: [newCondition()] }
        : { kind: 'field', predicate: newPredicate(field) };

/** A rule as lines that read like a sentence: what, how it should match, and the values. Groups nest one deep. */
export function SmartRuleEditor({
  rule,
  options,
  ready,
  onChange,
}: {
  rule: Rule;
  options: Options;
  /** False until the names of tags, people and sources are known. */
  ready: boolean;
  onChange: (rule: Rule) => void;
}) {
  // Core stores a group at the top; a lone condition is edited as a group of one.
  const root =
    rule.kind === 'group' ? rule : { kind: 'group' as const, join: 'all' as const, children: [rule] };
  return <Group rule={root} options={options} ready={ready} root onChange={onChange} />;
}

type Shared = { options: Options; ready: boolean };
function Group({
  rule,
  root,
  onChange,
  onRemove,
  ...shared
}: Shared & {
  rule: Extract<Rule, { kind: 'group' }>;
  root?: boolean;
  onChange: (rule: Rule) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const replace = (index: number, next: Rule) =>
    onChange({ ...rule, children: rule.children.map((child, i) => (i === index ? next : child)) });
  const remove = (index: number) =>
    onChange({ ...rule, children: rule.children.filter((_, i) => i !== index) });
  return (
    <fieldset className={root ? 'rule-group' : 'rule-group nested'}>
      <legend className="visually-hidden">{t(root ? 'smartRules' : 'smartGroup')}</legend>
      {(!root || rule.children.length > 1) && (
        <div className="rule-line rule-join">
          <JoinChoice value={rule.join} onChange={join => onChange({ ...rule, join })} />
          {onRemove && <Remove onRemove={onRemove} />}
        </div>
      )}
      {rule.children.map((child, index) => {
        const props = {
          ...shared,
          onChange: (next: Rule) => replace(index, next),
          onRemove: rule.children.length > 1 ? () => remove(index) : undefined,
        };
        return child.kind === 'group' ? (
          <Group key={index} rule={child} {...props} onRemove={() => remove(index)} />
        ) : (
          <Condition key={index} rule={child} {...props} />
        );
      })}
      <div className="rule-add">
        <Button
          size="s"
          variant="quiet"
          icon={<Plus size={15} />}
          onClick={() => onChange({ ...rule, children: [...rule.children, conditionFor('source_tags')] })}
        >
          {t('smartAddCondition')}
        </Button>
        {root && (
          <Button
            size="s"
            variant="quiet"
            icon={<Plus size={15} />}
            title={t('smartGroupHint')}
            onClick={() => onChange({ ...rule, children: [...rule.children, conditionFor('group')] })}
          >
            {t('smartAddGroup')}
          </Button>
        )}
      </div>
    </fieldset>
  );
}

function JoinChoice({ value, onChange }: { value: 'all' | 'any'; onChange: (join: 'all' | 'any') => void }) {
  const { t } = useTranslation();
  return (
    <label className="rule-sentence">
      {t('smartJoinBefore')}
      <select
        aria-label={t('smartMatch')}
        value={value}
        onChange={e => onChange(e.target.value as 'all' | 'any')}
      >
        <option value="all">{t('smartAll')}</option>
        <option value="any">{t('smartAny')}</option>
      </select>
      {t('smartJoinAfter')}
    </label>
  );
}
function Remove({ onRemove }: { onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <IconButton size="s" className="rule-remove" label={t('smartRemoveCondition')} onClick={onRemove}>
      <X size={15} />
    </IconButton>
  );
}
function UnknownToggle({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <label className="checkbox-label rule-unknown">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      {t('smart_include_unknown')}
    </label>
  );
}

function Condition({
  rule,
  onChange,
  onRemove,
  ...shared
}: Shared & {
  rule: Exclude<Rule, { kind: 'group' }>;
  onChange: (rule: Rule) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const field = rule.kind === 'field' ? rule.predicate.field : rule.kind;
  const listed = FIELD_GROUPS.some(([, fields]) => (fields as readonly string[]).includes(field));
  const what = (
    <select aria-label={t('smartField')} value={field} onChange={e => onChange(conditionFor(e.target.value))}>
      {FIELD_GROUPS.map(([label, fields]) => (
        <optgroup key={label} label={t(label)}>
          {fields.map(value => (
            <option key={value} value={value}>
              {t('smartField_' + value)}
            </option>
          ))}
        </optgroup>
      ))}
      {!listed && <option value={field}>{t('smartField_' + field)}</option>}
    </select>
  );
  if (rule.kind === 'field')
    return (
      <div className="rule-line">
        {what}
        <PredicateParts
          {...shared}
          predicate={rule.predicate}
          onChange={predicate => onChange({ ...rule, predicate })}
        />
        {onRemove && <Remove onRemove={onRemove} />}
      </div>
    );
  const unknown = (
    <UnknownToggle
      checked={rule.include_unknown}
      onChange={include_unknown => onChange({ ...rule, include_unknown })}
    />
  );
  if (rule.kind === 'year')
    return (
      <div className="rule-line">
        {what}
        <select
          aria-label={t('smartMode')}
          value={String(rule.exclude)}
          onChange={e => onChange({ ...rule, exclude: e.target.value === 'true' })}
        >
          <option value="false">{t('smartYearIn')}</option>
          <option value="true">{t('smartYearOut')}</option>
        </select>
        <span className="rule-values rule-years">
          <YearInput
            label={t('smartFrom')}
            value={rule.from}
            onChange={from => onChange({ ...rule, from })}
          />
          <span aria-hidden="true">–</span>
          <YearInput label={t('smartTo')} value={rule.to} onChange={to => onChange({ ...rule, to })} />
          {rule.from > rule.to && <small className="warn">{t('smartYearOrder')}</small>}
        </span>
        {unknown}
        {onRemove && <Remove onRemove={onRemove} />}
      </div>
    );
  return (
    <fieldset className="rule-group nested">
      <legend className="visually-hidden">{t('smartSameEdition')}</legend>
      <div className="rule-line">
        {what}
        <select
          aria-label={t('smartMode')}
          value={`${rule.exclude}:${rule.join}`}
          onChange={e => {
            const [exclude, join] = e.target.value.split(':');
            onChange({ ...rule, exclude: exclude === 'true', join: join as 'all' | 'any' });
          }}
        >
          {(['false:all', 'false:any', 'true:all', 'true:any'] as const).map(value => (
            <option key={value} value={value}>
              {t('smartEdition_' + value.replace(':', '_'))}
            </option>
          ))}
        </select>
        {unknown}
        {onRemove && <Remove onRemove={onRemove} />}
      </div>
      {rule.conditions.map((predicate, index) => {
        const set = (next: Predicate) =>
          onChange({ ...rule, conditions: rule.conditions.map((p, i) => (i === index ? next : p)) });
        return (
          <div className="rule-line" key={index}>
            <select
              aria-label={t('smartField')}
              value={predicate.field}
              onChange={e => set(newPredicate(e.target.value))}
            >
              {EDITION_FIELDS.map(value => (
                <option key={value} value={value}>
                  {t('smartField_' + value)}
                </option>
              ))}
            </select>
            <PredicateParts {...shared} predicate={predicate} onChange={set} />
            {rule.conditions.length > 1 && (
              <Remove
                onRemove={() =>
                  onChange({ ...rule, conditions: rule.conditions.filter((_, i) => i !== index) })
                }
              />
            )}
          </div>
        );
      })}
      <div className="rule-add">
        <Button
          size="s"
          variant="quiet"
          icon={<Plus size={15} />}
          onClick={() =>
            onChange({
              ...rule,
              conditions: [...rule.conditions, newPredicate('availability', ['available'])],
            })
          }
        >
          {t('smartAddEditionCondition')}
        </Button>
      </div>
    </fieldset>
  );
}

function YearInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (year: number) => void;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      min={1}
      max={9999}
      value={value || ''}
      onChange={e => onChange(Number(e.target.value))}
    />
  );
}

function PredicateParts({
  predicate,
  options,
  ready,
  onChange,
}: Shared & { predicate: Predicate; onChange: (predicate: Predicate) => void }) {
  const { t } = useTranslation();
  const verb = verbOf(predicate),
    single = isSingle(predicate.field);
  const verbs: Verb[] = single ? ['any', 'none'] : ['any', 'all', 'none', 'not_all'];
  if (!verbs.includes(verb)) verbs.push(verb);
  const known = options[predicate.field] || [];
  const toggle = (id: string) =>
    onChange({
      ...predicate,
      values: predicate.values.includes(id)
        ? predicate.values.filter(value => value !== id)
        : [...predicate.values, id],
    });
  const inline = known.length <= INLINE && !['personal_tags', 'source_tags'].includes(predicate.field);
  const missing = ready ? predicate.values.filter(id => !known.some(option => option.id === id)) : [];
  return (
    <>
      <select
        aria-label={t('smartMode')}
        value={verb}
        onChange={e => onChange(withVerb(predicate, e.target.value as Verb))}
      >
        {verbs.map(value => (
          <option key={value} value={value}>
            {t((single ? 'smartIs_' : 'smartHas_') + value)}
          </option>
        ))}
      </select>
      <div className="rule-values" role="group" aria-label={t('smartValues')}>
        {inline
          ? known.map(option => (
              <button
                key={option.id}
                type="button"
                className="rule-value"
                aria-pressed={predicate.values.includes(option.id)}
                onClick={() => toggle(option.id)}
              >
                {option.name}
              </button>
            ))
          : known
              .filter(option => predicate.values.includes(option.id))
              .map(option => (
                <button
                  key={option.id}
                  type="button"
                  className="rule-value"
                  aria-pressed="true"
                  aria-label={t('smartRemoveValue', { name: option.name })}
                  onClick={() => toggle(option.id)}
                >
                  {option.name}
                  <X size={12} aria-hidden="true" />
                </button>
              ))}
        {missing.map(id => (
          <button
            key={id}
            type="button"
            className="rule-value missing"
            aria-label={t('smartRemoveValue', { name: t('smartUnavailableValue') })}
            onClick={() => toggle(id)}
          >
            {t('smartUnavailableValue')}
            <X size={12} aria-hidden="true" />
          </button>
        ))}
        {!inline && (
          <Popover align="start" label={t('smartChoose')} icon={<Plus size={14} />} text={t('smartChoose')}>
            <ValueSearch options={known} chosen={predicate.values} onToggle={toggle} />
          </Popover>
        )}
        {inline && ready && !known.length && <span className="hint">{t('smartNoValues')}</span>}
      </div>
      {predicate.field === 'organizing_state' && (
        <p className="hint rule-hint">{t('smartOrganizationHint')}</p>
      )}
      {(canBeUnknown(predicate.field) || predicate.include_unknown) && (
        <UnknownToggle
          checked={predicate.include_unknown}
          onChange={include_unknown => onChange({ ...predicate, include_unknown })}
        />
      )}
    </>
  );
}

const SHOWN = 80;
function ValueSearch({
  options,
  chosen,
  onToggle,
}: {
  options: Options[string];
  chosen: string[];
  onToggle: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const wanted = query.trim().normalize('NFKC').toLowerCase();
  const found = options.filter(option =>
    [option.name, option.original].some(name => name?.normalize('NFKC').toLowerCase().includes(wanted)),
  );
  return (
    <div className="value-search">
      <label className="find-field">
        <Search size={15} aria-hidden="true" />
        <input
          type="search"
          data-autofocus
          aria-label={t('facetFindShort')}
          placeholder={t('facetFindShort')}
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
      </label>
      {options.length > 0 ? (
        <ul>
          {found.slice(0, SHOWN).map(option => (
            <li key={option.id}>
              <button
                type="button"
                className="pick-row"
                aria-pressed={chosen.includes(option.id)}
                onClick={() => onToggle(option.id)}
              >
                <i className="pick-mark" aria-hidden="true">
                  {chosen.includes(option.id) && <Check size={12} strokeWidth={3} />}
                </i>
                <span className="pick-text" title={option.original}>
                  {option.name}
                </span>
              </button>
            </li>
          ))}
          {found.length > SHOWN && (
            <li className="hint">{t('smartMoreValues', { count: found.length - SHOWN })}</li>
          )}
          {!found.length && <li className="hint">{t('noResults')}</li>}
        </ul>
      ) : (
        <p className="hint">{t('smartNoValues')}</p>
      )}
    </div>
  );
}
