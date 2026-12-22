import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { DecisionHistory } from './DecisionHistory';
import { ExactRelationshipEditor } from './ExactRelationshipEditor';
import { relationshipsChanged } from './relationshipChanges';
import { useDiscardGuard } from './useDiscardGuard';
export type RelationKind = 'people' | 'characters' | 'companies' | 'works';
type Hidden = Record<RelationKind, string[]>;
type Decision = { revision: number; hidden: Hidden; labels?: Record<string, string> };
type History = {
  items: { revision: number; created: number; before: Hidden; after: Hidden }[];
  next: number | null;
};
export type RelationChoice = { kind: RelationKind; id: string; name: string };
const kinds: RelationKind[] = ['characters', 'people', 'companies', 'works'];

/** Chooses which people, characters, studios and works show for this work. */
function BroadRelationshipEditor({
  id,
  choices,
  onClose,
  onSaved,
  onExact,
}: {
  onExact: () => void;
  id: string;
  choices: RelationChoice[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation(),
    toast = useToast(),
    gate = useRef(false),
    receipt = useRef({ key: '', id: '' });
  const [saved, setSaved] = useState<Decision | null>(null),
    [draft, setDraft] = useState<Hidden | null>(null),
    [history, setHistory] = useState<History>({ items: [], next: null }),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [review, setReview] = useState(false);
  const base = `/vns/${encodeURIComponent(id)}`;
  async function load() {
    const [decision, entries] = await Promise.all([
      api<Decision>(base + '/relationship-decisions'),
      api<History>(base + '/relationship-history'),
    ]);
    setSaved(decision);
    setDraft(decision.hidden);
    setHistory(entries);
    setReview(false);
    receipt.current = { key: '', id: '' };
  }
  async function run(action: () => Promise<void>) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    void run(load);
  }, []);
  const options = kinds.flatMap(kind => {
    const names = new Map(choices.filter(c => c.kind === kind).map(c => [c.id, c.name]));
    for (const value of [...(saved?.hidden[kind] || []), ...(draft?.[kind] || [])])
      if (!names.has(value)) names.set(value, saved?.labels?.[kind + ':' + value] || value);
    return [...names].map(([id, name]) => ({ kind, id, name }));
  });
  const changes = options.filter(
    c => saved?.hidden[c.kind].includes(c.id) !== draft?.[c.kind].includes(c.id),
  );
  const guard = useDiscardGuard(changes.length > 0, onClose);
  const toggle = ({ kind, id }: RelationChoice) =>
    draft &&
    setDraft({
      ...draft,
      [kind]: draft[kind].includes(id) ? draft[kind].filter(v => v !== id) : [...draft[kind], id].sort(),
    });
  async function save() {
    if (!saved || !draft) return;
    const body = { revision: saved.revision, hidden: draft },
      key = JSON.stringify(body);
    if (receipt.current.key !== key) receipt.current = { key, id: crypto.randomUUID() };
    await api(base + '/relationship-decisions', { ...body, request_id: receipt.current.id });
    relationshipsChanged();
    toast(t('changesSaved'));
    onSaved();
    onClose();
  }
  return (
    <Drawer
      title={t(review ? 'relationReview' : 'relationEdit')}
      subtitle={review ? undefined : t('relationScope')}
      locked={busy && !!saved}
      onClose={guard.close}
      footer={guard.footer(
        review ? (
          <>
            <Button disabled={busy} onClick={() => setReview(false)}>
              {t('back')}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!changes.length}
              onClick={() => void run(save)}
            >
              {t('relationSave')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="quiet" className="footer-start" disabled={busy} onClick={onExact}>
              {t('exactOpen')}
            </Button>
            <Button onClick={guard.close}>{t('cancel')}</Button>
            <Button variant="primary" disabled={busy || !changes.length} onClick={() => setReview(true)}>
              {changes.length ? t('reviewCount', { count: changes.length }) : t('relationReview')}
            </Button>
          </>
        ),
      )}
    >
      {error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" disabled={busy} onClick={() => void run(load)}>
              {t('relationReload')}
            </Button>
          }
        >
          {error}
        </Notice>
      )}
      {busy && !saved && <Skeleton className="skeleton-line" count={8} />}
      {draft &&
        saved &&
        (review ? (
          <ul className="change-rows">
            {changes.map(c => (
              <li key={c.kind + c.id}>
                <span>
                  <b>{t(draft[c.kind].includes(c.id) ? 'relationHide' : 'relationRestore')}</b> {c.name}
                </span>
                <small>{t('relation_' + c.kind)}</small>
              </li>
            ))}
          </ul>
        ) : (
          <>
            {kinds.map(kind => {
              const rows = options.filter(c => c.kind === kind);
              return (
                rows.length > 0 && (
                  <section className="drawer-group" key={kind}>
                    <h3>{t('relation_' + kind)}</h3>
                    <ul className="visibility-rows">
                      {rows.map(c => {
                        const hidden = draft[kind].includes(c.id);
                        return (
                          <li key={c.id} data-hidden={hidden || undefined}>
                            <button
                              type="button"
                              disabled={busy}
                              aria-pressed={hidden}
                              aria-label={`${t('relationHide')}: ${c.name}`}
                              onClick={() => toggle(c)}
                            >
                              <span>{c.name}</span>
                              {hidden && <small>{t('relationHidden')}</small>}
                              {hidden ? <EyeOff size={16} /> : <Eye size={16} />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )
              );
            })}
            {!options.length && <p className="hint">{t('relationNone')}</p>}
            <DecisionHistory
              items={history.items}
              more={history.next !== null}
              busy={busy}
              onUse={revision => setDraft(history.items.find(item => item.revision === revision)!.before)}
              onMore={() =>
                void run(async () => {
                  const page = await api<History>(base + `/relationship-history?before=${history.next}`);
                  setHistory({ items: [...history.items, ...page.items], next: page.next });
                })
              }
            />
          </>
        ))}
    </Drawer>
  );
}

export function RelationshipEditor(props: {
  id: string;
  choices: RelationChoice[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [exact, setExact] = useState(false);
  return exact ? (
    <ExactRelationshipEditor key={props.id} id={props.id} onClose={props.onClose} onSaved={props.onSaved} />
  ) : (
    <BroadRelationshipEditor key={props.id} {...props} onExact={() => setExact(true)} />
  );
}
