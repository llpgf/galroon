import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { useReceipts, type ManualList } from './lists';
import { WorkPicker } from './WorkPicker';

/** Puts works from the collection on the list being looked at. */
export function AddWorksDrawer({
  list,
  known,
  safe,
  onClose,
  onAdded,
}: {
  list: ManualList;
  /** Ids of works already on the part of the list that has been read. Core skips any others. */
  known: ReadonlySet<string>;
  safe: boolean;
  onClose: () => void;
  onAdded: (result: { added: number; skipped: number }) => void;
}) {
  const { t } = useTranslation();
  const post = useReceipts();
  const [chosen, setChosen] = useState<{ id: string; title: string }[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const add = async () => {
    setBusy(true);
    setError('');
    try {
      const members = chosen.map(work => ({ work_key: 'local:' + work.id, title: work.title }));
      onAdded(
        await post<{ added: number; skipped: number }>(`/lists/${encodeURIComponent(list.id)}`, {
          revision: list.revision,
          edit: { action: 'add', members },
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t('listAddWorks')}
      eyebrow={list.name}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!chosen.length} onClick={() => void add()}>
            {chosen.length ? t('listAddCount', { count: chosen.length }) : t('listAdd')}
          </Button>
        </>
      }
    >
      {error && <Notice tone="danger">{error}</Notice>}
      <WorkPicker
        safe={safe}
        disabled={busy}
        marks={work => (known.has(work.id) ? t('listAlreadyIn') : undefined)}
        picked={work => chosen.some(other => other.id === work.id)}
        onPick={work =>
          setChosen(old =>
            old.some(other => other.id === work.id)
              ? old.filter(other => other.id !== work.id)
              : [...old, { id: work.id, title: work.title }],
          )
        }
      />
    </Drawer>
  );
}
