import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { DecisionHistory } from './DecisionHistory';
import { relationshipsChanged } from './relationshipChanges';
import { useDiscardGuard } from './useDiscardGuard';
type Fields = { name: string | null; description: string | null };
type Snapshot = { revision: number; fields: Fields };
type History = { items: { revision: number; before: Fields }[]; next: number | null };

/** Your own name and introduction for a person, character or studio. A field left alone follows VNDB. */
export function EntityFieldEditor({
  id,
  name,
  description,
  onClose,
}: {
  id: string;
  name: string;
  description: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(),
    toast = useToast(),
    gate = useRef(false),
    receipt = useRef({ key: '', id: '' });
  const [saved, setSaved] = useState<Snapshot | null>(null),
    [draft, setDraft] = useState<Fields | null>(null),
    [history, setHistory] = useState<History>({ items: [], next: null }),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [review, setReview] = useState(false);
  const base = `/entities/${encodeURIComponent(id)}`;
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
  async function load() {
    const [data, entries] = await Promise.all([
      api<Snapshot>(base + '/field-decisions'),
      api<History>(base + '/field-history'),
    ]);
    setSaved(data);
    setDraft(data.fields);
    setHistory(entries);
    setReview(false);
    receipt.current = { key: '', id: '' };
  }
  useEffect(() => {
    void run(load);
  }, []);
  const changed = !!saved && !!draft && JSON.stringify(saved.fields) !== JSON.stringify(draft);
  const valid = draft && (draft.name === null || draft.name.trim().length > 0);
  const guard = useDiscardGuard(changed, onClose);
  async function save() {
    if (!saved || !draft) return;
    const body = { revision: saved.revision, fields: draft },
      key = JSON.stringify(body);
    if (receipt.current.key !== key) receipt.current = { key, id: crypto.randomUUID() };
    await api(base + '/field-decisions', { ...body, request_id: receipt.current.id });
    relationshipsChanged();
    toast(t('changesSaved'));
    onClose();
  }
  const shown: Record<keyof Fields, string> = { name, description };
  return (
    <Drawer
      title={t(review ? 'relationReview' : 'entityEditFields')}
      subtitle={name}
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
              disabled={!changed || !valid}
              onClick={() => void run(save)}
            >
              {t('relationSave')}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={guard.close}>{t('cancel')}</Button>
            <Button variant="primary" disabled={busy || !changed || !valid} onClick={() => setReview(true)}>
              {t('relationReview')}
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
      {busy && !saved && <Skeleton className="skeleton-line" count={6} />}
      {saved &&
        draft &&
        (review ? (
          <dl className="review-fields">
            {(['name', 'description'] as const)
              .filter(field => draft[field] !== saved.fields[field])
              .map(field => (
                <div key={field}>
                  <dt>{t('entityField_' + field)}</dt>
                  <dd>
                    {draft[field] === null
                      ? t('entityFollowSource')
                      : draft[field] || t('entityEmptyIntroduction')}
                  </dd>
                </div>
              ))}
          </dl>
        ) : (
          <>
            {(['name', 'description'] as const).map(field => {
              const own = draft[field] !== null,
                set = (value: string | null) => setDraft({ ...draft, [field]: value }),
                // What VNDB says under a saved change is not known here until the change is gone.
                unseen = !own && saved.fields[field] !== null,
                shared = {
                  'aria-label': t('entityField_' + field),
                  disabled: busy,
                  value: draft[field] ?? (unseen ? '' : shown[field]),
                  placeholder: unseen ? t('fieldAfterSave') : undefined,
                };
              return (
                <div className="sourced-field" key={field}>
                  <div className="sourced-head">
                    <span>{t('entityField_' + field)}</span>
                    <small data-own={own || undefined}>{t(own ? 'fieldYours' : 'fieldFromVndb')}</small>
                    {own && (
                      <Button
                        size="s"
                        variant="link"
                        icon={<RotateCcw size={13} />}
                        disabled={busy}
                        onClick={() => set(null)}
                      >
                        {t('entityFollowSource')}
                      </Button>
                    )}
                  </div>
                  {field === 'name' ? (
                    <input {...shared} maxLength={300} onChange={e => set(e.target.value)} />
                  ) : (
                    <textarea {...shared} rows={10} maxLength={20000} onChange={e => set(e.target.value)} />
                  )}
                </div>
              );
            })}
            <DecisionHistory
              items={history.items}
              more={history.next !== null}
              busy={busy}
              onUse={revision => setDraft(history.items.find(item => item.revision === revision)!.before)}
              onMore={() =>
                void run(async () => {
                  const next = await api<History>(base + `/field-history?before=${history.next}`);
                  setHistory({ items: [...history.items, ...next.items], next: next.next });
                })
              }
            />
          </>
        ))}
    </Drawer>
  );
}
