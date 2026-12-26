import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { useReceipts, type ManualList } from './lists';

type Details = Pick<ManualList, 'name' | 'description' | 'pinned'>;
/** Name, description and pin of a hand-made list: for a new one, a copy, or one being edited. */
export function ListDetailsDrawer({
  list,
  copy,
  onClose,
  onSaved,
}: {
  /** The list being edited or copied; without it a new list is made. */
  list?: Details & { id: string; revision: number; total: number };
  copy?: boolean;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { t } = useTranslation();
  const post = useReceipts();
  const [draft, setDraft] = useState<Details>({
    name: list ? (copy ? t('listCopyName', { name: list.name }) : list.name) : '',
    description: copy ? '' : list?.description || '',
    pinned: !copy && !!list?.pinned,
  });
  // A new list is made first and described second; after a failure in between, saving goes on from there.
  const [target, setTarget] = useState(() => ({
    id: list?.id || crypto.randomUUID(),
    revision: list?.revision || 0,
  }));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const change = (id: string, revision: number, edit: object) =>
        post(`/lists/${encodeURIComponent(id)}`, { revision, edit });
      const name = draft.name.trim();
      if (list && copy)
        return onSaved((await change(list.id, list.revision, { action: 'duplicate', name })).id);
      let { id, revision } = target;
      if (!revision) {
        ({ revision } = await change(id, 0, { action: 'create', name }));
        setTarget({ id, revision });
        if (!draft.description.trim() && !draft.pinned) return onSaved(id);
      }
      await change(id, revision, { action: 'update', ...draft, name });
      onSaved(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t(copy ? 'listAction_duplicate' : list ? 'listAction_update' : 'listNewManual')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="list-details"
            loading={busy}
            disabled={!draft.name.trim()}
          >
            {t(copy ? 'listAction_duplicate' : list ? 'save' : 'listCreate')}
          </Button>
        </>
      }
    >
      <form
        id="list-details"
        className="list-form"
        onSubmit={e => {
          e.preventDefault();
          if (draft.name.trim()) void save();
        }}
      >
        <label>
          {t('listName')}
          <input
            data-autofocus
            required
            maxLength={80}
            disabled={busy}
            value={draft.name}
            onChange={e => setDraft({ ...draft, name: e.target.value })}
          />
        </label>
        {!copy && (
          <>
            <label>
              {t('listDescription')}
              <textarea
                rows={3}
                maxLength={10000}
                disabled={busy}
                value={draft.description}
                onChange={e => setDraft({ ...draft, description: e.target.value })}
              />
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                disabled={busy}
                checked={draft.pinned}
                onChange={e => setDraft({ ...draft, pinned: e.target.checked })}
              />
              {t('listPin')}
            </label>
          </>
        )}
        {copy && <p className="hint">{t('listCopyHint', { count: list?.total })}</p>}
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
