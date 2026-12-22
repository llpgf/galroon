import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, EyeOff, Link2, PencilLine, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, readApi } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { DecisionHistory } from './DecisionHistory';
import { relationshipsChanged } from './relationshipChanges';
import { useDiscardGuard } from './useDiscardGuard';
import {
  exactIdentity,
  sameExactKey,
  type Candidate,
  type ExactCorrection,
  type ExactEdge,
  type ExactEdit,
  type ExactHistory,
  type ExactKey,
  type ExactPreview,
  type ExactState,
} from './exactRelationships';
type Props = { id: string; onClose: () => void; onSaved: () => void };
type Form = {
  id: string;
  replaces: ExactKey | null;
  kind: ExactKey['kind'];
  target: string;
  character: string;
  alias: string;
  role: string;
  note: string;
  relation: string;
  spoiler: string;
  person: Candidate | null;
  characterCandidate: Candidate | null;
};
function emptyForm(): Form {
  return {
    id: crypto.randomUUID(),
    replaces: null,
    kind: 'company',
    target: '',
    character: '',
    alias: '',
    role: 'scenario',
    note: '',
    relation: 'seq',
    spoiler: '',
    person: null,
    characterCandidate: null,
  };
}
export function ExactRelationshipEditor({ id, onClose, onSaved }: Props) {
  const { t } = useTranslation(),
    toast = useToast(),
    controller = useRef<AbortController | null>(null),
    gate = useRef(false),
    alive = useRef(true);
  const [restoreRevision, setRestoreRevision] = useState<number | undefined>(),
    [revealed, setRevealed] = useState(false),
    [saved, setSaved] = useState<ExactState | null>(null),
    [draft, setDraft] = useState<ExactCorrection[]>([]),
    [entries, setEntries] = useState<ExactHistory>({ items: [], next: null }),
    [form, setForm] = useState<Form | null>(null),
    [review, setReview] = useState<{
      edit: ExactEdit;
      value: ExactPreview;
      history_revision?: number;
    } | null>(null),
    [busy, setBusy] = useState(false),
    [writing, setWriting] = useState(false),
    [error, setError] = useState('');
  const base = `/vns/${encodeURIComponent(id)}/relationship-corrections`;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);
  async function run(action: (signal: AbortSignal) => Promise<void>, write = false) {
    if (gate.current) return;
    gate.current = true;
    const ctl = new AbortController();
    controller.current = ctl;
    setBusy(true);
    setWriting(write);
    setError('');
    try {
      await action(ctl.signal);
    } catch (e) {
      if (alive.current && !ctl.signal.aborted) setError(String(e));
    } finally {
      gate.current = false;
      if (alive.current) {
        setBusy(false);
        setWriting(false);
      }
    }
  }
  async function load(signal: AbortSignal) {
    const [state, history] = await Promise.all([
      readApi<ExactState>(base + '?spoilers=true', signal),
      readApi<ExactHistory>(base + '/history?spoilers=true', signal),
    ]);
    if (signal.aborted || !alive.current) return;
    setSaved(state);
    setDraft(state.corrections);
    setRestoreRevision(undefined);
    setEntries(history);
    setForm(null);
    setReview(null);
  }
  function start(source?: ExactEdge, existing?: ExactCorrection) {
    const link = existing?.link,
      key = link?.key || source?.key;
    let f = emptyForm();
    if (key) {
      f = {
        ...f,
        id: existing?.id || f.id,
        replaces: existing ? existing.replaces : source!.key,
        kind: key.kind,
        target: key.id,
        character: key.kind === 'voice' ? key.character : '',
        alias:
          key.kind === 'voice'
            ? String(key.alias)
            : key.kind === 'staff' && key.aid != null
              ? String(key.aid)
              : '',
        role: key.kind === 'staff' ? key.role : 'scenario',
        note: key.kind === 'staff' || key.kind === 'voice' ? key.note : '',
        relation: key.kind === 'work' ? key.relation : 'seq',
        spoiler: link ? String(link.spoiler) : '',
      };
    }
    setForm(f);
    setReview(null);
  }
  function modify(value: ExactCorrection) {
    setRestoreRevision(undefined);
    setDraft(rows => [...rows.filter(row => row.id !== value.id), value]);
    setReview(null);
    setForm(null);
  }
  function hide(source: ExactEdge) {
    modify({ id: crypto.randomUUID(), replaces: source.key, link: null });
  }
  async function resolve(signal: AbortSignal) {
    if (!form) return;
    const snapshot = form;
    const values = await Promise.all([
      readApi<Candidate>(
        `/relationship-candidates/${encodeURIComponent(snapshot.target.trim())}?refresh=true`,
        signal,
      ),
      ...(snapshot.kind === 'voice'
        ? [
            readApi<Candidate>(
              `/relationship-candidates/${encodeURIComponent(snapshot.character.trim())}?refresh=true`,
              signal,
            ),
          ]
        : []),
    ]);
    if (signal.aborted || !alive.current) return;
    const expected = {
      company: 'company',
      character: 'character',
      staff: 'person',
      voice: 'person',
      work: 'work',
    }[snapshot.kind];
    if (
      values[0].kind !== expected ||
      values[0].id !== snapshot.target.trim() ||
      (snapshot.kind === 'voice' &&
        (values[1]?.kind !== 'character' || values[1].id !== snapshot.character.trim()))
    )
      throw new Error(t('exactWrongKind'));
    setForm({
      ...snapshot,
      person: values[0],
      characterCandidate: values[1] || null,
      alias: values[0].aliases?.some(a => String(a.aid) === snapshot.alias) ? snapshot.alias : '',
    });
  }
  function stage() {
    if (!form?.person || form.spoiler === '') return;
    const f = form,
      person = f.person!,
      aid = Number(f.alias),
      needsAlias = f.kind === 'staff' || f.kind === 'voice';
    const alias = person.aliases?.find(a => a.aid === aid);
    if (needsAlias && (!f.alias || !alias)) return;
    let key: ExactKey;
    switch (f.kind) {
      case 'staff':
        key = { kind: f.kind, id: person.id, aid, role: f.role, note: f.note };
        break;
      case 'voice':
        if (!f.characterCandidate) return;
        key = { kind: f.kind, id: person.id, character: f.characterCandidate.id, alias: aid, note: f.note };
        break;
      case 'work':
        key = { kind: f.kind, id: person.id, relation: f.relation };
        break;
      default:
        key = { kind: f.kind, id: person.id };
    }
    modify({
      id: f.id,
      replaces: f.replaces,
      link: {
        key,
        name: needsAlias ? alias!.name : person.name,
        character_name: f.kind === 'voice' ? f.characterCandidate!.name : null,
        spoiler: Number(f.spoiler),
      },
    });
  }
  async function preview() {
    if (!saved) return;
    const edit: ExactEdit = { revision: saved.revision, request_id: crypto.randomUUID(), corrections: draft };
    const value = await api<ExactPreview>(base + '/preview', {
      edit,
      spoilers: true,
      history_revision: restoreRevision,
    });
    if (alive.current) setReview({ edit, value, history_revision: restoreRevision });
  }
  async function commit() {
    if (!review) return;
    await api(base, {
      edit: review.edit,
      preview_digest: review.value.preview_digest,
      spoilers: true,
      history_revision: review.history_revision,
    });
    relationshipsChanged();
    toast(t('changesSaved'));
    if (alive.current) {
      onSaved();
      onClose();
    }
  }
  const changed = !!saved && JSON.stringify(saved.corrections) !== JSON.stringify(draft);
  const guard = useDiscardGuard(changed || !!form, onClose);
  const label = (edge: ExactEdge) =>
    `${edge.name || edge.key.id}${edge.character_name ? ' / ' + edge.character_name : ''}`;
  const identity = (key: ExactKey) =>
    exactIdentity(
      key.kind === 'staff'
        ? { ...key, role: t('staff_' + key.role, { defaultValue: key.role }) }
        : key.kind === 'work'
          ? { ...key, relation: t('relation_' + key.relation, { defaultValue: key.relation }) }
          : key,
    );
  const edgeRow = (edge: ExactEdge, index: number, tools?: ReactNode) => (
    <li key={index}>
      <span>
        <strong>{label(edge)}</strong>
        <small>
          {t('exactKind_' + edge.key.kind)} · {identity(edge.key)}
          {edge.local && ` · ${t('exactLocal')} · ${t('exactSpoiler_' + (edge.spoiler ?? 2))}`}
        </small>
      </span>
      {tools}
    </li>
  );
  const incomplete =
    !!form &&
    (!form.person ||
      form.spoiler === '' ||
      (['staff', 'voice'].includes(form.kind) && !form.alias) ||
      (form.kind === 'voice' && !form.characterCandidate));
  const footer = review ? (
    <>
      <Button disabled={busy} onClick={() => setReview(null)}>
        {t('back')}
      </Button>
      <Button variant="primary" loading={writing} disabled={busy} onClick={() => void run(commit, true)}>
        {t('relationSave')}
      </Button>
    </>
  ) : form ? (
    <>
      <Button disabled={busy} onClick={() => setForm(null)}>
        {t('back')}
      </Button>
      <Button variant="primary" disabled={busy || incomplete} onClick={stage}>
        {t('exactStage')}
      </Button>
    </>
  ) : (
    <>
      <Button disabled={writing} onClick={guard.close}>
        {t('cancel')}
      </Button>
      {revealed ? (
        <Button variant="primary" disabled={busy || !changed} onClick={() => void run(preview)}>
          {t('relationReview')}
        </Button>
      ) : (
        <Button
          variant="primary"
          onClick={() => {
            setRevealed(true);
            void run(load);
          }}
        >
          {t('exactReveal')}
        </Button>
      )}
    </>
  );
  return (
    <Drawer
      wide
      title={
        review ? t('relationReview') : form ? t(form.replaces ? 'exactRebind' : 'exactAdd') : t('exactTitle')
      }
      subtitle={
        form?.replaces
          ? `${t('exactSource')}: ${identity(form.replaces)}`
          : review
            ? undefined
            : t('exactScope')
      }
      locked={writing}
      onClose={guard.close}
      footer={guard.footer(footer)}
    >
      {error && (
        <Notice
          tone="danger"
          action={
            !writing && (
              <Button size="s" disabled={busy} onClick={() => void run(load)}>
                {t('relationReload')}
              </Button>
            )
          }
        >
          {error}
        </Notice>
      )}
      {!revealed && <p>{t('exactRevealHint')}</p>}
      {busy && !saved && <Skeleton className="skeleton-line" count={8} />}
      {saved && (saved.source_partial || saved.source_unavailable) && !form && (
        <Notice tone="warn">{t('exactIncomplete')}</Notice>
      )}
      {saved && review && (
        <>
          {review.value.shadowed_correction_ids.length > 0 && (
            <Notice tone="warn">{t('exactShadowed')}</Notice>
          )}
          <div className="exact-comparison">
            <section className="drawer-group">
              <h3>{t('exactBefore')}</h3>
              <ul className="edge-rows">{review.value.before.map((edge, i) => edgeRow(edge, i))}</ul>
            </section>
            <section className="drawer-group">
              <h3>{t('exactAfter')}</h3>
              <ul className="edge-rows">{review.value.after.map((edge, i) => edgeRow(edge, i))}</ul>
            </section>
          </div>
        </>
      )}
      {saved && !review && form && (
        <ExactForm form={form} busy={busy} onChange={setForm} onResolve={() => void run(resolve)} />
      )}
      {saved && !review && !form && (
        <>
          <section className="drawer-group">
            <h3>
              {t('exactSavedDraft')}
              <Button
                size="s"
                variant="quiet"
                icon={<Plus size={15} />}
                disabled={busy}
                onClick={() => start()}
              >
                {t('exactAdd')}
              </Button>
            </h3>
            {!draft.length && <p className="hint">{t('exactNone')}</p>}
            <ul className="edge-rows">
              {draft.map(row => (
                <li key={row.id}>
                  <span>
                    <strong>{row.link?.name || t('relationHide')}</strong>
                    <small>
                      {row.replaces ? identity(row.replaces) : t('exactAdd')}
                      {row.link && (
                        <>
                          {' '}
                          <ArrowRight size={11} aria-hidden="true" /> {identity(row.link.key)} ·{' '}
                          {t('exactSpoiler_' + row.link.spoiler)}
                        </>
                      )}
                    </small>
                  </span>
                  {row.link && (
                    <IconButton
                      size="s"
                      label={t('edit')}
                      disabled={busy}
                      onClick={() => start(undefined, row)}
                    >
                      <PencilLine size={15} />
                    </IconButton>
                  )}
                  <IconButton
                    size="s"
                    label={t('exactRemove')}
                    disabled={busy}
                    onClick={() => {
                      setRestoreRevision(undefined);
                      setDraft(draft.filter(v => v.id !== row.id));
                      setReview(null);
                    }}
                  >
                    <Trash2 size={15} />
                  </IconButton>
                </li>
              ))}
            </ul>
          </section>
          <section className="drawer-group">
            <h3>{t('exactSource')}</h3>
            <ul className="edge-rows">
              {saved.source.map((edge, i) => {
                const taken = busy || draft.some(v => sameExactKey(v.replaces, edge.key));
                return edgeRow(
                  edge,
                  i,
                  <>
                    <IconButton
                      size="s"
                      label={t('exactHideOne')}
                      disabled={taken}
                      onClick={() => hide(edge)}
                    >
                      <EyeOff size={15} />
                    </IconButton>
                    <IconButton
                      size="s"
                      label={t('exactRebind')}
                      disabled={taken}
                      onClick={() => start(edge)}
                    >
                      <Link2 size={15} />
                    </IconButton>
                  </>,
                );
              })}
            </ul>
          </section>
          <DecisionHistory
            items={entries.items}
            more={entries.next !== null}
            busy={busy}
            onUse={revision => {
              setDraft(entries.items.find(item => item.revision === revision)!.before);
              setRestoreRevision(revision);
              setForm(null);
              setReview(null);
            }}
            onMore={() =>
              void run(async signal => {
                const page = await readApi<ExactHistory>(
                  base + `/history?spoilers=true&before=${entries.next}`,
                  signal,
                );
                if (!signal.aborted && alive.current)
                  setEntries({ items: [...entries.items, ...page.items], next: page.next });
              })
            }
          />
        </>
      )}
    </Drawer>
  );
}

const EXAMPLE: Record<Form['kind'], string> = {
  company: 'p123',
  character: 'c123',
  work: 'v123',
  staff: 's123',
  voice: 's123',
};
/** One credit: which VNDB entry it points to, confirmed by looking it up, and how it is credited here. */
function ExactForm({
  form,
  busy,
  onChange,
  onResolve,
}: {
  form: Form;
  busy: boolean;
  onChange: (form: Form) => void;
  onResolve: () => void;
}) {
  const { t } = useTranslation();
  const credited = ['staff', 'voice'].includes(form.kind);
  const choice = (
    label: string,
    value: string,
    options: [string, string][],
    change: (value: string) => void,
    empty?: string,
  ) => (
    <label>
      {t(label)}
      <select disabled={busy} value={value} onChange={e => change(e.target.value)}>
        {empty && <option value="">{t(empty)}</option>}
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const named = (prefix: string, keys: readonly string[]) =>
    keys.map((key): [string, string] => [key, t(prefix + key)]);
  return (
    <div className="field-grid">
      <label className="wide">
        {t('exactKind')}
        <select
          disabled={busy || !!form.replaces}
          value={form.kind}
          onChange={e => onChange({ ...emptyForm(), id: form.id, kind: e.target.value as Form['kind'] })}
        >
          {named('exactKind_', ['company', 'character', 'staff', 'voice', 'work']).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('exactTargetId')}
        <input
          disabled={busy}
          value={form.target}
          maxLength={13}
          placeholder={EXAMPLE[form.kind]}
          onChange={e => onChange({ ...form, target: e.target.value, person: null, alias: '' })}
        />
      </label>
      {form.kind === 'voice' && (
        <label>
          {t('exactCharacterId')}
          <input
            disabled={busy}
            value={form.character}
            maxLength={13}
            placeholder="c123"
            onChange={e => onChange({ ...form, character: e.target.value, characterCandidate: null })}
          />
        </label>
      )}
      <div className="wide">
        <Button
          loading={busy}
          disabled={!form.target.trim() || (form.kind === 'voice' && !form.character.trim())}
          onClick={onResolve}
        >
          {t('exactResolve')}
        </Button>
      </div>
      {form.person && (
        <div className="wide exact-candidate" role="status">
          <strong>{form.person.name}</strong>
          <small>{[form.person.original, form.person.id].filter(Boolean).join(' · ')}</small>
          {form.characterCandidate && (
            <small>
              {form.characterCandidate.name} · {form.characterCandidate.id}
            </small>
          )}
          {(form.person.stale || form.characterCandidate?.stale) && (
            <small>{t('exactCachedCandidate')}</small>
          )}
        </div>
      )}
      {form.person &&
        credited &&
        choice(
          'exactAlias',
          form.alias,
          (form.person.aliases || []).map(a => [
            String(a.aid),
            `${a.name}${a.latin ? ' / ' + a.latin : ''} · #${a.aid}`,
          ]),
          alias => onChange({ ...form, alias }),
          'exactSelectAlias',
        )}
      {form.kind === 'staff' &&
        choice(
          'exactRole',
          form.role,
          named('staff_', ['scenario', 'chardesign', 'art', 'music', 'songs', 'director', 'staff']),
          role => onChange({ ...form, role }),
        )}
      {form.kind === 'work' &&
        choice(
          'exactRelation',
          form.relation,
          named('relation_', ['seq', 'pre', 'set', 'alt', 'char', 'side', 'par', 'ser', 'fan', 'orig']),
          relation => onChange({ ...form, relation }),
        )}
      {credited && (
        <label>
          {t('exactNote')}
          <input
            disabled={busy}
            value={form.note}
            maxLength={500}
            onChange={e => onChange({ ...form, note: e.target.value })}
          />
        </label>
      )}
      {choice(
        'exactSpoiler',
        form.spoiler,
        named('exactSpoiler_', ['0', '1', '2']),
        spoiler => onChange({ ...form, spoiler }),
        'exactSelectSpoiler',
      )}
    </div>
  );
}
