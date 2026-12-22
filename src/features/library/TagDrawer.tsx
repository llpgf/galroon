import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, useToast } from '../../ui/Feedback';
import { useReceipts } from '../lists/lists';
import { CustomTagForm } from './CustomTagForm';
import { TagManager, type OwnTag, type TagStep } from './TagManager';
import { TagNameWarning } from './TagNameWarning';
import { TagWorkPicker } from './TagWorkPicker';

type Batch = { processed: number; changed: number; unchanged: number; failed: number };
type View = { step: 'list' } | { step: TagStep; id: string };

/** Your own tags: make, rename, merge and assign them. VNDB's tags are read-only and stay in the filter panel. */
export function TagDrawer({
  tags: names,
  vndbTags,
  safe,
  onChanged,
  onClose,
}: {
  /** What the collection page already knows, for name checks before the full list is read. */
  tags: { id: string; name: string }[];
  vndbTags: string[];
  safe: boolean;
  /** Ids that still exist, when known, so filters on removed tags can go too. */
  onChanged: (remaining?: string[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(),
    toast = useToast();
  const post = useReceipts();
  const [tags, setTags] = useState<OwnTag[] | null>(null),
    [view, setView] = useState<View>({ step: 'list' }),
    [selected, setSelected] = useState<string[]>([]),
    [mode, setMode] = useState<'has' | 'all'>('has'),
    [name, setName] = useState(''),
    [into, setInto] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  // Steps are sheets of their own; once the last one closes, the keyboard goes back to where the first was opened.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && opener?.isConnected)
          opener.focus({ preventScroll: true });
      });
    },
    [opener],
  );
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const load = useCallback(async () => {
    const rows = await api<OwnTag[]>('/custom-tags?include_deleted=true&summary=true');
    setTags(rows);
    return rows;
  }, []);
  const retry = () => {
    setError('');
    void load().catch(e => setError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(retry, []);
  const live = (tags || []).filter(tag => !tag.deleted);
  const tag = view.step === 'list' ? undefined : tags?.find(item => item.id === view.id);
  const show = (next: View) => {
    setView(next);
    setError('');
    setSelected([]);
    if (next.step === 'list') return;
    const target = tags?.find(item => item.id === next.id);
    setName(target?.name || '');
    setInto('');
    setMode(target?.work_count ? 'has' : 'all');
  };
  const edit = async (target: OwnTag, action: string, extra: object = {}) => {
    setBusy(true);
    setError('');
    try {
      const result = await post<{ batch?: Batch }>(`/custom-tags/${encodeURIComponent(target.id)}`, {
        revision: target.revision,
        action,
        work_ids: [],
        ...extra,
      });
      const rows = await load();
      changed.current(rows.filter(row => !row.deleted).map(row => row.id));
      setSelected([]);
      toast(result.batch ? t('tagBatchResult', result.batch) : t('tagEditSaved'));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const finish = async (action: string, extra?: object) => {
    if (tag && (await edit(tag, action, extra))) setView({ step: 'list' });
  };
  const back = () => show({ step: 'list' });
  const cancel = (
    <Button disabled={busy} onClick={back}>
      {t('cancel')}
    </Button>
  );
  const alert = error && (
    <Notice
      tone="danger"
      action={
        <Button size="s" onClick={retry}>
          {t('refreshView')}
        </Button>
      }
    >
      {error}
    </Notice>
  );
  const frame = { wide: true, locked: busy, onClose };

  if (!tag)
    return (
      <Drawer {...frame} title={t('manageTags')}>
        {alert}
        <CustomTagForm
          tags={tags || names}
          vndbTags={vndbTags}
          busy={busy}
          onBusy={setBusy}
          onSaved={async created => {
            toast(t('tagCreated', { name: created.name }));
            const rows = await load().catch(() => null);
            changed.current();
            if (!rows) return;
            show({ step: 'works', id: created.id });
            setMode('all');
          }}
        />
        <TagManager
          tags={tags}
          busy={busy}
          onStep={(target, step) => show({ step, id: target.id })}
          onUndo={target => void edit(target, 'undo')}
          onRestore={target => void edit(target, 'restore')}
        />
      </Drawer>
    );
  if (view.step === 'works')
    return (
      <Drawer
        {...frame}
        key="works"
        title={tag.name}
        eyebrow={t('manageTags')}
        footer={
          <>
            {tag.undo_available && (
              <Button
                variant="quiet"
                className="footer-start"
                icon={<Undo2 size={15} />}
                disabled={busy}
                onClick={() => void edit(tag, 'undo')}
              >
                {t('tagUndo')}
              </Button>
            )}
            <Button disabled={busy} onClick={onClose}>
              {t('done')}
            </Button>
            <Button
              variant={mode === 'has' ? 'danger' : 'primary'}
              loading={busy}
              disabled={!selected.length}
              onClick={() =>
                void edit(tag, mode === 'has' ? 'remove' : 'add', { work_ids: [...selected].sort() })
              }
            >
              {selected.length
                ? t(mode === 'has' ? 'tagRemoveCount' : 'tagAddCount', { count: selected.length })
                : t(mode === 'has' ? 'tagRemoveFrom' : 'tagAddTo')}
            </Button>
          </>
        }
      >
        <Button size="s" variant="link" icon={<ArrowLeft size={15} />} disabled={busy} onClick={back}>
          {t('tagAll')}
        </Button>
        {alert}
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
  if (view.step === 'rename')
    return (
      <Drawer
        {...frame}
        key="rename"
        wide={false}
        title={t('tagRename')}
        footer={
          <>
            {cancel}
            <Button
              variant="primary"
              type="submit"
              form="rename-tag"
              loading={busy}
              disabled={!name.trim() || name.trim() === tag.name}
            >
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
            void finish('rename', { name });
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
          <TagNameWarning name={name} tags={live} excludeId={tag.id} vndbTags={vndbTags} />
        </form>
        {alert}
      </Drawer>
    );
  if (view.step === 'merge') {
    const others = live.filter(other => other.id !== tag.id);
    const target = others.find(other => other.id === into);
    return (
      <Drawer
        {...frame}
        key="merge"
        wide={false}
        title={t('tagMergePreview')}
        footer={
          <>
            {cancel}
            <Button
              variant="primary"
              loading={busy}
              disabled={!target}
              onClick={() => void finish('merge', { into })}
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
        {target && (
          <p>{t('tagMergeImpact', { name: tag.name, count: tag.work_count, target: target.name })}</p>
        )}
        {alert}
      </Drawer>
    );
  }
  const known = tag.entity_count != null && tag.smart_list_count != null && tag.impact_revision != null;
  return (
    <Drawer
      {...frame}
      key="delete"
      wide={false}
      title={t('tagDelete')}
      footer={
        <>
          {cancel}
          <Button
            variant="danger"
            loading={busy}
            disabled={!known}
            onClick={() => void finish('delete', { impact_revision: tag.impact_revision })}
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
      {alert}
    </Drawer>
  );
}
