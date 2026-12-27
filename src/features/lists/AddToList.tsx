import { useContext, useEffect, useState } from 'react';
import { Check, Plus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CatalogGenerationContext } from '../../core/useOwnedWorks';
import { Button } from '../../ui/Button';
import { DisplayContext } from '../../ui/display';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { CoverMosaic } from './CoverMosaic';
import {
  manualLists,
  recentLists,
  rememberList,
  sortLists,
  useReceipts,
  useWorksByKey,
  type ListSummary,
} from './lists';

export type ListMember = { work_key: string; title: string };
const LIMIT = 10000;
const folded = (text: string) => text.normalize('NFKC').trim().toLowerCase();

/** Lists used last come first; the rest follow in the order of the lists page. */
export function byRecent(lists: ListSummary[], recent: string[], locale: string) {
  const place = (list: ListSummary) => {
    const index = recent.indexOf(list.id);
    return index < 0 ? recent.length : index;
  };
  return sortLists(lists, locale).sort((a, b) => place(a) - place(b));
}

/**
 * Adds works to one of your lists. The list used last is already chosen, so filing one work after another takes a
 * single press; typing a name that does not exist yet makes the list on the way.
 */
export function AddToList({ members, onClose }: { members: ListMember[]; onClose: () => void }) {
  const { t, i18n } = useTranslation(),
    toast = useToast();
  const post = useReceipts();
  const [lists, setLists] = useState<ListSummary[] | null>(null),
    [query, setQuery] = useState(''),
    [target, setTarget] = useState(''),
    [created, setCreated] = useState<{ id: string; name: string; revision: number } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const load = () => {
    setError('');
    manualLists(false)
      .then(all => {
        const ordered = byRecent(all, recentLists(), i18n.language);
        setLists(ordered);
        setTarget(old => old || (recentLists().includes(ordered[0]?.id) ? ordered[0].id : ''));
      })
      .catch(e => setError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(load, []);
  const generation = useContext(CatalogGenerationContext),
    { safe = false } = useContext(DisplayContext);
  const { works } = useWorksByKey(
    (lists || []).flatMap(list => list.covers),
    generation,
    !safe,
  );
  const name = query.trim();
  const found = (lists || []).filter(list => folded(list.name).includes(folded(query)));
  const exists = lists?.some(list => folded(list.name) === folded(query));
  const making = !!name && lists !== null && !exists && (target === 'new' || !found.length);
  // Typing picks the first match; a row that was pressed stays picked while it still matches.
  const chosen = making
    ? undefined
    : found.find(list => list.id === target) || (name && target !== 'new' ? found[0] : undefined);
  const tooMany = members.length > LIMIT;
  const ready = !busy && !tooMany && members.length > 0 && (making || !!chosen);
  // Enter pressed before the lists arrived counts as soon as they do.
  const [eager, setEager] = useState(false);
  useEffect(() => {
    if (!eager || !lists) return;
    setEager(false);
    void add();
  }, [eager, lists]);
  const add = async () => {
    if (!lists) return setEager(true);
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      const change = (id: string, revision: number, edit: object) =>
        post<{ revision: number; added: number; skipped: number }>(`/lists/${encodeURIComponent(id)}`, {
          revision,
          edit,
        });
      let list: { id: string; name: string; revision: number } | undefined = chosen;
      if (making) {
        // Made but not filled: trying again after a failure must not make a second one.
        list = created?.name === name ? created : undefined;
        if (!list) {
          const id = crypto.randomUUID();
          const { revision } = await change(id, 0, { action: 'create', name });
          list = { id, name, revision };
          setCreated(list);
        }
      }
      const { added, skipped } = await change(list!.id, list!.revision, { action: 'add', members });
      rememberList(list!.id);
      toast(
        added
          ? t('listAddedTo', { count: added, name: list!.name }) +
              (skipped ? t('listAddedSkipped', { count: skipped }) : '')
          : t('listAddedNone', { name: list!.name }),
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const row = (id: string, label: string, detail: string, pressed: boolean, covers?: string[]) => (
    <li key={id}>
      <button
        type="button"
        className="pick-row"
        aria-pressed={pressed}
        disabled={busy}
        onClick={() => setTarget(id)}
      >
        <i className={covers ? 'pick-mark round' : 'pick-mark plain'} aria-hidden="true">
          {!covers ? <Plus size={15} /> : pressed && <Check size={12} strokeWidth={3} />}
        </i>
        {covers && (
          <span className="pick-cover">
            <CoverMosaic works={covers.flatMap(key => works.get(key) || [])} safe={safe} />
          </span>
        )}
        <span className="pick-text">
          <strong>{label}</strong>
        </span>
        <em>{detail}</em>
      </button>
    </li>
  );
  return (
    <Drawer
      title={t('listAdd')}
      subtitle={members.length === 1 ? members[0].title : t('listScopeCount', { count: members.length })}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void add()}>
            {making ? t('listCreateAndAdd') : t('listAddCount', { count: members.length })}
          </Button>
        </>
      }
    >
      <form
        className="add-to-list"
        onSubmit={e => {
          e.preventDefault();
          void add();
        }}
      >
        <label className="find-field">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            data-autofocus
            maxLength={80}
            aria-label={t('listFindOrNew')}
            placeholder={t('listFindOrNew')}
            value={query}
            disabled={busy}
            onChange={e => {
              setQuery(e.target.value);
              if (target === 'new') setTarget('');
            }}
          />
        </label>
        {tooMany && <Notice tone="warn">{t('listScopeTooLarge')}</Notice>}
        {error && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={load}>
                {t('refreshView')}
              </Button>
            }
          >
            {error}
          </Notice>
        )}
        {!lists ? (
          !error && <Skeleton className="skeleton-line" count={4} />
        ) : (
          <ul className="pick-list">
            {found.map(list =>
              row(
                list.id,
                list.name,
                t('listCount', { count: list.count ?? 0 }),
                chosen?.id === list.id,
                list.covers,
              ),
            )}
            {name && !exists && row('new', t('listCreateNamed', { name }), '', making)}
          </ul>
        )}
        {lists && !lists.length && !name && <p className="hint">{t('listCreateFirst')}</p>}
        {members.length > 1 && (
          <details className="members-review">
            <summary>{t('listReviewWorks')}</summary>
            <ol>
              {members.slice(0, 500).map(member => (
                <li key={member.work_key}>{member.title}</li>
              ))}
            </ol>
            {members.length > 500 && (
              <p className="hint">{t('smartMoreValues', { count: members.length - 500 })}</p>
            )}
          </details>
        )}
      </form>
    </Drawer>
  );
}
