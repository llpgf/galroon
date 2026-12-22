import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, useToast } from '../../ui/Feedback';
import {
  EditionWorkPicker,
  membershipCount,
  type EditionMembershipBase,
  type MembershipDelta,
} from './EditionWorkPicker';
import { useDiscardGuard } from './useDiscardGuard';
import type { WorkEditionSummary } from './useWorkAssets';

const list = (text: string) =>
  text
    .split(/[,、，]/)
    .map(part => part.trim())
    .filter(Boolean);

/** Adds an edition, or changes one: what it is, and which works it contains. */
export function EditionEditor({
  work,
  edition,
  revision,
  libraryId,
  onClose,
  onSaved,
}: {
  work: Work;
  /** Null adds a new one. */
  edition: WorkEditionSummary | null;
  /** The collection this editor was opened on; Core refuses the change if it has moved on. */
  revision: number;
  libraryId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation(),
    toast = useToast();
  const [base] = useState<EditionMembershipBase | null>(() =>
    edition
      ? {
          id: edition.id,
          revision: edition.revision,
          work_count: edition.work_count,
          collection_revision: revision,
          library_id: libraryId,
        }
      : null,
  );
  const [opened] = useState(() => ({
    label: edition?.label || '',
    languages: edition?.languages.join(', ') || '',
    platforms: edition?.platforms?.join(', ') || '',
    edition_type: edition?.edition_type || '',
    origin: edition?.origin || '',
    released_date: edition?.released_date || '',
    vndb_id: edition?.vndb_id || '',
    notes: edition?.notes || '',
  }));
  const [fields, setFields] = useState(opened),
    [delta, setDelta] = useState<MembershipDelta>(() =>
      edition ? {} : { [work.id]: { title: work.title, selected: true } },
    ),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const dirty =
    JSON.stringify(fields) !== JSON.stringify(opened) || Object.keys(delta).length !== (edition ? 0 : 1);
  const guard = useDiscardGuard(dirty, onClose);
  const set = (key: keyof typeof fields) => (event: { target: { value: string } }) =>
    setFields(old => ({ ...old, [key]: event.target.value }));
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const body = {
        ...fields,
        languages: list(fields.languages),
        platforms: list(fields.platforms),
        vndb_id: fields.vndb_id || null,
        work_ids: [] as string[],
        revision: base?.revision,
      };
      const added = Object.keys(delta).filter(id => delta[id].selected),
        removed = Object.keys(delta).filter(id => !delta[id].selected);
      if (base)
        await api(`/releases/${encodeURIComponent(base.id)}/membership`, {
          edition: body,
          add_work_ids: added,
          remove_work_ids: removed,
          collection_revision: base.collection_revision,
          library_id: base.library_id,
        });
      else await api('/releases', { ...body, work_ids: added });
      await onSaved();
      toast(t('editionSaved', { edition: fields.label }));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const input = (key: keyof typeof fields, label: string, placeholder = '') => (
    <label>
      {t(label)}
      <input value={fields[key]} placeholder={placeholder} disabled={busy} onChange={set(key)} />
    </label>
  );
  const select = (key: 'edition_type' | 'origin', label: string, prefix: string, values: string[]) => (
    <label>
      {t(label)}
      <select value={fields[key]} disabled={busy} onChange={set(key)}>
        <option value="">{t('unknown')}</option>
        {values.map(value => (
          <option key={value} value={value}>
            {t(prefix + value)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Drawer
      title={t(edition ? 'editEdition' : 'addEdition')}
      subtitle={work.title}
      locked={busy}
      onClose={guard.close}
      footer={guard.footer(
        <>
          <Button disabled={busy} onClick={guard.close}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!ready || !fields.label.trim() || membershipCount(base, delta) <= 0}
            onClick={() => void save()}
          >
            {t('save')}
          </Button>
        </>,
      )}
    >
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="field-grid">
        <div className="wide">{input('label', 'edition', t('editionLabelExample'))}</div>
        {input('languages', 'editionLanguages', 'ja, zh-Hant')}
        {input('platforms', 'editionPlatforms', 'Windows')}
        {select('edition_type', 'editionType', 'editionType_', [
          'original',
          'translated',
          'remaster',
          'bundle',
          'other',
        ])}
        {select('origin', 'editionOrigin', 'editionOrigin_', ['official', 'community'])}
        {input('released_date', 'editionDate', 'YYYY-MM-DD')}
        {input('vndb_id', 'releaseVndb', 'r12345')}
        <label className="wide">
          {t('editionNotes')}
          <textarea rows={3} value={fields.notes} maxLength={10000} disabled={busy} onChange={set('notes')} />
        </label>
      </div>
      <section className="drawer-group">
        <h3>{t('editionWorks')}</h3>
        <EditionWorkPicker base={base} delta={delta} onChange={setDelta} onReady={setReady} disabled={busy} />
      </section>
    </Drawer>
  );
}
