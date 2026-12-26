import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { TagNameWarning } from '../library/TagNameWarning';
import { CustomTagForm } from './CustomTagForm';
import { TagWorkPicker } from './TagWorkPicker';
import { useVndbTagNames, type OwnTag } from './tags';

/** One change to a tag. Resolves to whether Core took it. */
type Edit = (action: string, extra?: object) => Promise<boolean>;
type Shared = { tag: OwnTag; busy: boolean; error: string; onEdit: Edit; onClose: () => void };

export function NewTag({
  tags,
  onClose,
  onSaved,
}: {
  tags: OwnTag[];
  onClose: () => void;
  onSaved: (tag: { id: string; name: string }) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <Drawer title={t('tagsNew')} locked={busy} onClose={onClose}>
      <CustomTagForm
        tags={tags}
        vndbTags={useVndbTagNames(i18n.language)}
        busy={busy}
        onBusy={setBusy}
        onSaved={onSaved}
      />
      <p className="hint">{t('tagsNewHint')}</p>
    </Drawer>
  );
}

export function TagWorks({ tag, safe, busy, error, onEdit, onClose }: Shared & { safe: boolean }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'has' | 'all'>(tag.work_count ? 'has' : 'all'),
    [selected, setSelected] = useState<string[]>([]);
  const has = mode === 'has';
  const save = async () => {
    if (await onEdit(has ? 'remove' : 'add', { work_ids: [...selected].sort() })) setSelected([]);
  };
  return (
    <Drawer
      wide
      title={t('tagAssign')}
      eyebrow={tag.name}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('done')}
          </Button>
          <Button
            variant={has ? 'danger' : 'primary'}
            loading={busy}
            disabled={!selected.length}
            onClick={() => void save()}
          >
            {selected.length
              ? t(has ? 'tagRemoveCount' : 'tagAddCount', { count: selected.length })
              : t(has ? 'tagRemoveFrom' : 'tagAddTo')}
          </Button>
        </>
      }
    >
      {error && <Notice tone="danger">{error}</Notice>}
      <TagWorkPicker
        tag={tag}
        safe={safe}
        mode={mode}
        onMode={next => {
          setMode(next);
          setSelected([]);
        }}
        selected={selected}
        onChange={setSelected}
        disabled={busy}
      />
    </Drawer>
  );
}

export function RenameTag({ tag, tags, busy, error, onEdit, onClose }: Shared & { tags: OwnTag[] }) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState(tag.name);
  const same = !name.trim() || name.trim() === tag.name;
  return (
    <Drawer
      title={t('tagRename')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" form="rename-tag" loading={busy} disabled={same}>
            {t('tagSaveName')}
          </Button>
        </>
      }
    >
      <form
        id="rename-tag"
        className="list-form"
        onSubmit={e => {
          e.preventDefault();
          if (!same && !busy) void onEdit('rename', { name });
        }}
      >
        <label>
          {t('tagNewName')}
          <input
            data-autofocus
            maxLength={80}
            required
            disabled={busy}
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </label>
        <p className="hint">{t('tagRenameImpact', { name: tag.name, count: tag.work_count })}</p>
        <TagNameWarning
          name={name}
          tags={tags}
          excludeId={tag.id}
          vndbTags={useVndbTagNames(i18n.language)}
        />
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}

export function MergeTag({ tag, tags, busy, error, onEdit, onClose }: Shared & { tags: OwnTag[] }) {
  const { t } = useTranslation();
  const [into, setInto] = useState('');
  const others = tags.filter(other => other.id !== tag.id),
    target = others.find(other => other.id === into);
  return (
    <Drawer
      title={t('tagMergePreview')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!target}
            onClick={() => void onEdit('merge', { into })}
          >
            {t('tagConfirmMerge')}
          </Button>
        </>
      }
    >
      <label>
        {t('tagMergeInto', { name: tag.name })}
        <select data-autofocus disabled={busy} value={into} onChange={e => setInto(e.target.value)}>
          <option value="">{t('tagMergeChoose')}</option>
          {others.map(other => (
            <option key={other.id} value={other.id}>
              {other.name}
            </option>
          ))}
        </select>
      </label>
      {target && <p>{t('tagMergeImpact', { name: tag.name, count: tag.work_count, target: target.name })}</p>}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}

export function DeleteTag({ tag, busy, error, onEdit, onClose }: Shared) {
  const { t } = useTranslation();
  const known = tag.entity_count != null && tag.smart_list_count != null && tag.impact_revision != null;
  return (
    <Drawer
      title={t('tagDelete')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button data-autofocus disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={!known}
            onClick={() => void onEdit('delete', { impact_revision: tag.impact_revision })}
          >
            {t('tagConfirmDelete')}
          </Button>
        </>
      }
    >
      <p>{t('tagDeleteImpact', { name: tag.name, count: tag.work_count })}</p>
      {!known && <Notice tone="warn">{t('tagImpactUnavailable')}</Notice>}
      {!!tag.entity_count && <p>{t('tagDeleteEntities', { count: tag.entity_count })}</p>}
      {!!tag.smart_list_count && (
        <Notice tone="warn">{t('tagDeleteSmartLists', { count: tag.smart_list_count })}</Notice>
      )}
      <p className="hint">{t('tagDeleteRecovery')}</p>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}

export function DeletedTags({
  tags,
  busy,
  error,
  onRestore,
  onClose,
}: {
  tags: OwnTag[];
  busy: boolean;
  error: string;
  onRestore: (tag: OwnTag) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Drawer title={t('tagsDeletedTitle')} locked={busy} onClose={onClose}>
      {error && <Notice tone="danger">{error}</Notice>}
      <ul className="manage-rows">
        {tags.map(tag => (
          <li key={tag.id}>
            <span className="manage-name">
              <strong>{tag.name}</strong>
              <small>{t('listCount', { count: tag.work_count })}</small>
            </span>
            <Button size="s" disabled={busy} onClick={() => onRestore(tag)}>
              {t('listRestore')}
            </Button>
          </li>
        ))}
      </ul>
    </Drawer>
  );
}
