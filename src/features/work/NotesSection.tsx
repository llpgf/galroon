import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { WorkSection } from './WorkSection';

/** Text not saved yet, with the revision it was started from. It outlives the page, so leaving never loses it. */
const drafts = new Map<string, { notes: string; revision: number }>();

export function NotesSection({
  work,
  canWrite,
  busy,
  act,
}: {
  work: Work;
  canWrite: boolean;
  busy: boolean;
  act: (fn: () => Promise<unknown>) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [draft, setDraftState] = useState(() => drafts.get(work.id) || null);
  const setDraft = (next: { notes: string; revision: number } | null) => {
    if (next) drafts.set(work.id, next);
    else drafts.delete(work.id);
    setDraftState(next);
  };
  const dirty = draft !== null && draft.notes !== work.notes;
  if (!canWrite && !work.notes) return null;
  const save = () =>
    void act(async () => {
      if (!draft) return;
      await api(`/works/${encodeURIComponent(work.id)}`, { revision: draft.revision, notes: draft.notes });
      setDraft(null);
    });
  return (
    <WorkSection
      id="work-notes"
      title={t('notes')}
      tools={
        dirty && (
          <>
            <span className="hint">{t('unsavedChanges')}</span>
            <Button size="s" variant="quiet" disabled={busy} onClick={() => setDraft(null)}>
              {t('cancel')}
            </Button>
            <Button size="s" variant="primary" disabled={busy} onClick={save}>
              {t('save')}
            </Button>
          </>
        )
      }
    >
      <textarea
        className="work-notes"
        aria-label={t('notes')}
        readOnly={!canWrite}
        placeholder={t('notesPlaceholder')}
        value={draft?.notes ?? work.notes}
        onChange={e => setDraft({ notes: e.target.value, revision: draft?.revision ?? work.revision })}
        onKeyDown={e => {
          if (dirty && !busy && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
        }}
      />
    </WorkSection>
  );
}
