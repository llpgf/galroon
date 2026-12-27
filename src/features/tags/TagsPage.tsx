import { useEffect, useState } from 'react';
import { ArrowDownWideNarrow, Plus, Search, SearchX, Tag as TagIcon, Trash2, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { useStored } from '../../core/storage';
import { Button } from '../../ui/Button';
import { EmptyState, Notice, Skeleton, useToast } from '../../ui/Feedback';
import { PageBar } from '../../ui/PageBar';
import { normalized } from '../library/library';
import { CoverPile } from '../lists/CoverPile';
import { useReceipts, useWorksByKey } from '../lists/lists';
import { DeletedTags, DeleteTag, MergeTag, NewTag, RenameTag, TagWorks } from './TagDialogs';
import { TagMenu, type TagStep } from './TagMenu';
import { TagPage } from './TagPage';
import { TAG_ORDERS, parseTagOrder, sortTags, useTags, type OwnTag, type TagOrder } from './tags';

type Sheet = { step: 'new' | 'deleted' } | { step: TagStep; id: string };
type Batch = { processed: number; changed: number; unchanged: number; failed: number };

/** Your own tags, and each at its own address. Changes to them are made here, whichever of the two is shown. */
export function TagsPage({ active }: { active: boolean }) {
  const { t } = useTranslation(),
    toast = useToast();
  const { canWrite, generation, refresh } = useCatalog(),
    { route, go, openTag } = useNavigation(),
    { safe } = usePreferences();
  const { tags, error, read } = useTags(canWrite, generation, active);
  const post = useReceipts();
  const [sheet, setSheet] = useState<Sheet | null>(null),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState('');
  const live = tags?.filter(tag => !tag.deleted) || [],
    deleted = tags?.filter(tag => tag.deleted) || [];
  const open = (next: Sheet | null) => {
    setSheet(next);
    setFailed('');
  };
  useEffect(() => {
    if (sheet?.step === 'deleted' && !deleted.length) setSheet(null);
  }, [sheet, deleted.length]);
  /** The page and the lists that use the tag read again; the row that comes back has the next revision. */
  const edit = async (tag: OwnTag, action: string, extra: object = {}): Promise<OwnTag | null> => {
    setBusy(true);
    setFailed('');
    try {
      const { batch } = await post<{ batch?: Batch }>(`/custom-tags/${encodeURIComponent(tag.id)}`, {
        revision: tag.revision,
        action,
        work_ids: [],
        ...extra,
      });
      const next = (await read())?.find(row => row.id === tag.id) || null;
      void refresh().catch(() => {});
      const back =
        next && action === 'delete' ? 'restore' : next?.undo_available && action !== 'undo' && 'undo';
      toast(
        action === 'delete'
          ? t('tagDeleted', { name: tag.name })
          : batch
            ? t('tagBatchResult', batch)
            : t('tagEditSaved'),
        next && back ? { label: t('undo'), run: () => void edit(next, back) } : undefined,
      );
      return next || tag;
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy(false);
    }
  };
  const chosen = sheet && 'id' in sheet ? live.find(tag => tag.id === sheet.id) : undefined;
  const shared = chosen && {
    tag: chosen,
    busy,
    error: failed,
    onClose: () => open(null),
    onEdit: async (action: string, extra?: { into?: string }) => {
      if (!(await edit(chosen, action, extra))) return false;
      if (sheet?.step !== 'works') open(null);
      // The page of a tag that is gone leads on to the one that took its place, or to all of them.
      if (route.tag === chosen.id && action === 'merge' && extra?.into) openTag(extra.into);
      if (route.tag === chosen.id && action === 'delete') go('tags');
      return true;
    },
  };
  const manage = {
    busy,
    others: live.length > 1,
    onStep: (tag: OwnTag, step: TagStep) => open({ step, id: tag.id }),
    onUndo: (tag: OwnTag) => void edit(tag, 'undo'),
  };
  const problem = error || (sheet ? '' : failed);
  const notice = problem && (
    <Notice
      tone="danger"
      action={
        <Button
          size="s"
          onClick={() => {
            setFailed('');
            void read();
          }}
        >
          {t('refreshView')}
        </Button>
      }
    >
      {problem}
    </Notice>
  );
  return (
    <>
      <div hidden={!!route.tag}>
        <TagsIndex
          active={active && !route.tag}
          tags={tags && live}
          deleted={deleted.length}
          notice={notice}
          onNew={() => open({ step: 'new' })}
          onDeleted={() => open({ step: 'deleted' })}
          {...manage}
        />
      </div>
      {route.tag && (
        <TagPage
          key={route.tag}
          id={route.tag}
          active={active}
          tag={tags && (live.find(tag => tag.id === route.tag) || null)}
          known={!!tags || !!error}
          deleted={deleted.find(tag => tag.id === route.tag)}
          notice={notice}
          onRestore={tag => void edit(tag, 'restore')}
          {...manage}
        />
      )}
      {sheet?.step === 'new' && (
        <NewTag
          tags={live}
          onClose={() => open(null)}
          onSaved={async created => {
            await read();
            toast(t('tagCreated', { name: created.name }));
            open(null);
            openTag(created.id);
          }}
        />
      )}
      {sheet?.step === 'deleted' && (
        <DeletedTags
          tags={deleted}
          busy={busy}
          error={failed}
          onRestore={tag => void edit(tag, 'restore')}
          onClose={() => open(null)}
        />
      )}
      {shared && sheet?.step === 'works' && <TagWorks {...shared} safe={safe} />}
      {shared && sheet?.step === 'rename' && <RenameTag {...shared} tags={live} />}
      {shared && sheet?.step === 'merge' && <MergeTag {...shared} tags={live} />}
      {shared && sheet?.step === 'delete' && <DeleteTag {...shared} />}
    </>
  );
}

const ORDER_KEY = 'galroon.tagOrder';
function TagsIndex({
  active,
  tags,
  deleted,
  notice,
  busy,
  others,
  onNew,
  onDeleted,
  onStep,
  onUndo,
}: {
  active: boolean;
  tags: OwnTag[] | null;
  deleted: number;
  notice: React.ReactNode;
  busy: boolean;
  others: boolean;
  onNew: () => void;
  onDeleted: () => void;
  onStep: (tag: OwnTag, step: TagStep) => void;
  onUndo: (tag: OwnTag) => void;
}) {
  const { t, i18n } = useTranslation();
  const { canWrite, generation } = useCatalog(),
    { openTag } = useNavigation(),
    { safe } = usePreferences();
  const [order, setOrder] = useStored(ORDER_KEY, parseTagOrder),
    [find, setFind] = useState('');
  const found = sortTags(tags || [], order, i18n.language).filter(tag =>
    normalized(tag.name).includes(normalized(find)),
  );
  const { works } = useWorksByKey(
    (tags || []).flatMap(tag => tag.cover_keys || []),
    generation,
    active,
  );
  const create = (
    <Button icon={<Plus size={16} />} onClick={onNew}>
      {t('tagsNew')}
    </Button>
  );
  return (
    <>
      <PageBar
        title={t('tags')}
        detail={tags?.length ? t('tagsCount', { count: tags.length }) : undefined}
        actions={canWrite && !!tags?.length && create}
      />
      <div className="page">
        {notice}
        {!tags ? (
          !notice && (
            <div className="list-tiles" aria-busy="true">
              <Skeleton className="skeleton-pile" count={4} />
            </div>
          )
        ) : !tags.length ? (
          <EmptyState icon={<TagIcon size={28} />} title={t('tagsEmptyTitle')} action={canWrite && create}>
            {t(canWrite ? 'tagsEmpty' : 'tagsNoneYet')}
          </EmptyState>
        ) : (
          <>
            <div className="tags-bar">
              <label className="find-field">
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  aria-label={t('tagFind')}
                  placeholder={t('tagFind')}
                  value={find}
                  onChange={e => setFind(e.target.value)}
                />
              </label>
              <label className="select-quiet">
                <ArrowDownWideNarrow size={15} aria-hidden="true" />
                <select
                  aria-label={t('tagsSort')}
                  value={order}
                  onChange={e => setOrder(e.target.value as TagOrder)}
                >
                  {TAG_ORDERS.map(value => (
                    <option key={value} value={value}>
                      {t('tagsSort_' + value)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {found.length ? (
              <ul className="list-tiles">
                {found.map(tag => (
                  <li key={tag.id} className="tag-tile" data-tag-id={tag.id}>
                    <button type="button" className="list-tile" onClick={() => openTag(tag.id)}>
                      <CoverPile
                        works={(tag.cover_keys || []).flatMap(key => works.get(key) || [])}
                        safe={safe}
                      />
                      <strong>{tag.name}</strong>
                      <span className="list-tile-facts">
                        <span>{t('listCount', { count: tag.work_count })}</span>
                        {!!tag.entity_count && (
                          <span title={t('tagPeople', { count: tag.entity_count })}>
                            <Users size={13} aria-hidden="true" />
                            {tag.entity_count}
                          </span>
                        )}
                      </span>
                    </button>
                    {canWrite && (
                      <TagMenu
                        tag={tag}
                        busy={busy}
                        others={others}
                        onStep={step => onStep(tag, step)}
                        onUndo={() => onUndo(tag)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState compact icon={<SearchX size={28} />} title={t('facetNone')} />
            )}
          </>
        )}
        {canWrite && deleted > 0 && (
          <Button variant="link" className="lists-deleted" icon={<Trash2 size={14} />} onClick={onDeleted}>
            {t('tagsDeleted', { count: deleted })}
          </Button>
        )}
      </div>
    </>
  );
}
