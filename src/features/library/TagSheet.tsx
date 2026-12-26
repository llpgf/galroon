import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Plus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api, ApiRequestError } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { useReceipts } from '../lists/lists';
import {
  byUse,
  checked,
  pressed,
  recentTags,
  rememberTags,
  sameName,
  type TagBatch,
  type TagState,
  type Wishes,
} from './ownTags';
import { TagNameWarning } from './TagNameWarning';

const folded = (text: string) => text.normalize('NFKC').trim().toLowerCase();

/**
 * Your own tags on one work or on many, all changed with one press of Save. A tag that only some of the works have
 * says so and is left alone unless it is pressed.
 */
export function TagSheet({
  workIds,
  title,
  vndbTags,
  onChanged,
  onClose,
}: {
  workIds: string[];
  /** The work, when there is only one. */
  title?: string;
  /** Names VNDB uses in this collection, to warn about look-alikes. */
  vndbTags?: string[];
  /** Reads again what shows tags; by default the whole collection. */
  onChanged?: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation(),
    toast = useToast();
  const { refresh, reportError } = useCatalog();
  const post = useReceipts();
  const [state, setState] = useState<TagState | null>(null),
    [wishes, setWishes] = useState<Wishes>({}),
    [names, setNames] = useState<string[]>([]),
    [query, setQuery] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  // The order is settled when the sheet opens, so nothing moves away under the pointer.
  const [recent] = useState(recentTags);
  const field = useRef<HTMLInputElement>(null);
  const load = async () => {
    setError('');
    try {
      setState(await api<TagState>('/custom-tags/assignments', { work_ids: workIds }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => void load(), []);

  const works = state?.works ?? 0;
  const tags = useMemo(() => byUse(state?.tags || [], recent), [state, recent]);
  const name = query.trim();
  const found = tags.filter(tag => folded(tag.name).includes(folded(query)));
  const exact = tags.find(tag => sameName(tag.name, name));
  const made = names.find(other => sameName(other, name));
  const held = !!name && !!state?.deleted_names.some(other => sameName(other, name));
  const creatable = !!name && !!state && !exact && !made && !held;
  // Tags that were deleted meanwhile are no longer asked about.
  const wanted = (value: boolean) => tags.filter(tag => wishes[tag.id] === value).map(tag => tag.id);
  const add = wanted(true),
    remove = wanted(false);
  const ready = !busy && works > 0 && add.length + remove.length + names.length > 0;

  const press = (tag: TagState['tags'][number]) => setWishes(old => pressed(old, tag, works));
  const create = () => {
    setNames(old => [name, ...old]);
    setQuery('');
    // The row that was pressed is gone; the next name goes in the same field.
    field.current?.focus();
  };
  // Enter pressed before the tags arrived counts as soon as they do.
  const [eager, setEager] = useState(false);
  useEffect(() => {
    if (!eager || !state) return;
    setEager(false);
    enter();
  }, [eager, state]);
  const enter = () => {
    if (!state) return setEager(!!name);
    const only = exact || (found.length === 1 ? found[0] : undefined);
    if (only) press(only);
    else if (creatable && !found.length) create();
    else return;
    setQuery('');
  };

  const changed = async () => {
    // What was saved stays saved; a view that can't be read again says so on its page.
    await (onChanged || refresh)().catch(reportError);
  };
  const offerUndo = (text: string, batch_id: string, request_id: string) => {
    const undo = async () => {
      try {
        await api('/custom-tags/batch/undo', { request_id, batch_id });
        await changed();
        toast(t('tagsUndone'));
      } catch (e) {
        reportError(e);
        // Core never answered, so it may still work in a moment.
        if (!(e instanceof ApiRequestError)) offerUndo(text, batch_id, request_id);
      }
    };
    toast(text, { label: t('undo'), run: () => void undo() });
  };
  const save = async () => {
    if (!ready || !state) return;
    setBusy(true);
    setError('');
    try {
      const gone = new Set(state.missing);
      const saved = await post<TagBatch>('/custom-tags/batch', {
        work_ids: workIds.filter(id => !gone.has(id)).sort(),
        add: [...add].sort(),
        remove: [...remove].sort(),
        create: [...names].sort(),
      });
      rememberTags(saved.tags.filter(tag => tag.added).map(tag => tag.id));
      await changed();
      const [only] = saved.tags;
      const text = !only
        ? t('tagsUnchanged')
        : saved.tags.length > 1
          ? t('tagsSaved', { count: saved.works })
          : t(only.added ? 'tagsAdded' : 'tagsRemoved', {
              count: only.added || only.removed,
              name: only.name,
            });
      if (saved.batch_id) offerUndo(text, saved.batch_id, crypto.randomUUID());
      else toast(text);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const row = (
    key: string,
    label: string,
    value: boolean | 'mixed',
    detail: string,
    onPress: () => void,
    changing: boolean,
  ) => (
    <li key={key}>
      <button
        type="button"
        className="pick-row"
        role="checkbox"
        aria-checked={value}
        disabled={busy}
        onClick={onPress}
      >
        <i className="pick-mark" aria-hidden="true">
          {value === 'mixed' ? (
            <Minus size={12} strokeWidth={3} />
          ) : (
            value && <Check size={12} strokeWidth={3} />
          )}
        </i>
        <span className="pick-text">
          <strong>{label}</strong>
        </span>
        {detail && <em data-changing={changing || undefined}>{detail}</em>}
      </button>
    </li>
  );
  return (
    <Drawer
      title={t('tagsEdit')}
      subtitle={title || t('listScopeCount', { count: workIds.length })}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void save()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form
        className="add-to-list"
        onSubmit={e => {
          e.preventDefault();
          enter();
        }}
      >
        <label className="find-field">
          <Search size={16} aria-hidden="true" />
          <input
            ref={field}
            type="search"
            data-autofocus
            maxLength={80}
            aria-label={t('tagFindOrNew')}
            placeholder={t('tagFindOrNew')}
            value={query}
            disabled={busy}
            onChange={e => {
              setQuery(e.target.value);
              setEager(false);
            }}
          />
        </label>
        {error && (
          <Notice
            tone="danger"
            action={
              <Button size="s" disabled={busy} onClick={() => void load()}>
                {t('refreshView')}
              </Button>
            }
          >
            {error}
          </Notice>
        )}
        {!!state?.missing.length && (
          <Notice tone="warn">{t('tagMissingWorks', { count: state.missing.length })}</Notice>
        )}
        {held && <p className="hint warn">{t('tagNameHeld', { name })}</p>}
        {creatable && <TagNameWarning name={name} tags={tags} vndbTags={vndbTags} />}
        {!state ? (
          !error && <Skeleton className="skeleton-line" count={4} />
        ) : (
          <ul className="pick-list" aria-label={t('tagAll')}>
            {names
              .filter(other => folded(other).includes(folded(query)))
              .map(other =>
                row(
                  'new:' + other,
                  other,
                  true,
                  t('tagNew'),
                  () => setNames(old => old.filter(n => n !== other)),
                  true,
                ),
              )}
            {found.map(tag => {
              const value = checked(wishes, tag, works),
                changing = tag.id in wishes;
              const detail =
                works < 2
                  ? ''
                  : changing
                    ? t(value ? 'tagAddCount' : 'tagRemoveCount', {
                        count: value ? works - tag.count : tag.count,
                      })
                    : value === 'mixed'
                      ? t('tagOnSome', { count: tag.count, total: works })
                      : value
                        ? t('tagOnAll')
                        : '';
              return row(tag.id, tag.name, value, detail, () => press(tag), changing);
            })}
            {creatable && (
              <li>
                <button type="button" className="pick-row" disabled={busy} onClick={create}>
                  <i className="pick-mark plain" aria-hidden="true">
                    <Plus size={15} />
                  </i>
                  <span className="pick-text">
                    <strong>{t('tagCreateNamed', { name })}</strong>
                  </span>
                </button>
              </li>
            )}
          </ul>
        )}
        {state && !tags.length && !names.length && !name && <p className="hint">{t('tagCreateFirst')}</p>}
      </form>
    </Drawer>
  );
}
