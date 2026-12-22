import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { EditionChoice } from '../work/EditionChoice';
import { ListMergeHistory } from './ListMergeHistory';
import type { ListEntry } from './lists';

/** Your note on a list entry, the edition you keep for it, and what it held before works were merged. */
export function EntryDrawer({
  entry,
  title,
  canEdit,
  busy,
  error,
  editionName,
  onRelease,
  onSave,
  onClose,
}: {
  entry: ListEntry;
  title: string;
  canEdit: boolean;
  busy: boolean;
  error: string;
  editionName: (id: string) => string;
  /** The chosen edition, so its name can be read. */
  onRelease: (id: string) => void;
  onSave: (notes: string, release: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [notes, setNotes] = useState(entry.notes),
    [release, setReleaseId] = useState(entry.preferred_release_id || '');
  const setRelease = (id: string) => {
    setReleaseId(id);
    onRelease(id);
  };
  const save = () => onSave(notes, release || null);
  return (
    <Drawer
      title={title}
      eyebrow={t(entry.local_work_id ? 'listEditEntry' : 'listEntryNotes')}
      locked={busy}
      onClose={onClose}
      footer={
        canEdit && (
          <>
            <Button disabled={busy} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={save}>
              {t('save')}
            </Button>
          </>
        )
      }
    >
      {canEdit ? (
        <>
          <label>
            {t('listEntryNotes')}
            <textarea
              data-autofocus
              rows={6}
              maxLength={10000}
              disabled={busy}
              value={notes}
              onChange={e => setNotes(e.target.value)}
            />
          </label>
          {entry.local_work_id ? (
            <fieldset disabled={busy} className="entry-edition">
              <legend>{t('listEntryEdition')}</legend>
              <p className="hint">{t('listEditionHint')}</p>
              <EditionChoice
                workId={entry.local_work_id}
                value={release || null}
                selectedLabel={release ? editionName(release) : undefined}
                onChange={id => setRelease(id || '')}
                onLabels={() => {}}
              />
            </fieldset>
          ) : (
            release && (
              <label>
                {t('listEntryEdition')}
                <select disabled={busy} value={release} onChange={e => setRelease(e.target.value)}>
                  <option value="">{t('listNoOverride')}</option>
                  <option value={release}>{editionName(release)}</option>
                </select>
              </label>
            )
          )}
        </>
      ) : (
        <>
          <p className="list-description">{entry.notes || t('listNoNotes')}</p>
          {release && <p className="hint">{t('listEditionNamed', { name: editionName(release) })}</p>}
        </>
      )}
      <ListMergeHistory
        variants={entry.merge_variants}
        editionName={editionName}
        busy={busy}
        onNotes={canEdit ? setNotes : undefined}
        onEdition={canEdit ? setRelease : undefined}
      />
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
