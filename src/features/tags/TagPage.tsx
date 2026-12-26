import { useState, type ReactNode } from 'react';
import { LibraryBig, ListChecks, ListOrdered, ListPlus, Sparkles, Tag as TagIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { useCollectionPage } from '../../core/useCollectionPage';
import { Button } from '../../ui/Button';
import { Ambient } from '../../ui/Cover';
import { EmptyState, Notice, Skeleton, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { PageBar } from '../../ui/PageBar';
import { EntityTile } from '../favourites/EntityTile';
import { KINDS } from '../favourites/favourites';
import { WorkCard } from '../library/WorkCard';
import { AddToList } from '../lists/AddToList';
import { LoadMore } from '../lists/LoadMore';
import { SmartListDrawer } from '../lists/SmartListDrawer';
import { newPredicate } from '../lists/smartLists';
import { LIST_LIMIT, useListScope } from '../lists/useListScope';
import { useOpenFiles } from '../work/useOpenFiles';
import { useQuickEdit } from '../work/useQuickEdit';
import { TagMenu, type TagStep } from './TagMenu';
import { filtersFor, useTagEntities, type OwnTag } from './tags';

/** One of your tags: its works, then the people it is on, and everything that can be done with it. */
export function TagPage({
  id,
  active,
  tag,
  known,
  deleted,
  notice,
  busy,
  others,
  onStep,
  onUndo,
  onRestore,
}: {
  id: string;
  active: boolean;
  /** Null when there is no such tag, or not yet. */
  tag: OwnTag | null;
  known: boolean;
  deleted?: OwnTag;
  notice: ReactNode;
  busy: boolean;
  others: boolean;
  onStep: (tag: OwnTag, step: TagStep) => void;
  onUndo: (tag: OwnTag) => void;
  onRestore: (tag: OwnTag) => void;
}) {
  const { t, i18n } = useTranslation(),
    toast = useToast();
  const { canWrite, context, generation } = useCatalog(),
    { back, go, openLibrary, openList, openProfile, openWork } = useNavigation(),
    { safe, titleMode } = usePreferences();
  const files = useOpenFiles(),
    quickEdit = useQuickEdit();
  const [making, setMaking] = useState(false);
  const request = {
    filters: filtersFor(id),
    query: '',
    status: 'all',
    sort: 'added',
    titleMode,
    locale: i18n.language,
  };
  const catalog = useCollectionPage(request, generation + (tag?.revision || 0), 100, true);
  const works = catalog.data?.items || [],
    total = catalog.data?.filtered ?? tag?.work_count ?? 0;
  const people = useTagEntities(
    id,
    generation + (tag?.revision || 0),
    active && !!tag && !!context?.capabilities.tag_pages,
  );
  const toList = useListScope(JSON.stringify([request, generation]));
  if (!tag)
    return (
      <>
        <PageBar title={t('tags')} onBack={back} />
        <div className="page">
          {notice}
          {!known ? (
            <Skeleton className="skeleton-heading" />
          ) : (
            !notice && (
              <EmptyState
                icon={<TagIcon size={28} />}
                title={deleted ? t('tagIsDeleted', { name: deleted.name }) : t('tagNotFound')}
                action={
                  deleted && canWrite ? (
                    <Button disabled={busy} onClick={() => onRestore(deleted)}>
                      {t('listRestore')}
                    </Button>
                  ) : (
                    <Button onClick={() => go('tags')}>{t('tagAll')}</Button>
                  )
                }
              />
            )
          )}
        </div>
      </>
    );
  const choose = (
    <Button icon={<ListChecks size={16} />} disabled={busy} onClick={() => onStep(tag, 'works')}>
      {t('tagAssign')}
    </Button>
  );
  return (
    <div className="list-page">
      <Ambient className="list-ambient" source={works[0]?.cover} hidden={safe} />
      <PageBar title={t('tags')} crumb overlay onBack={back} />
      <header className="list-head">
        <div>
          <h1 tabIndex={-1}>{tag.name}</h1>
          <p className="list-facts">
            <span>{t('listCount', { count: total })}</span>
            {!!tag.entity_count && <span>{t('tagPeople', { count: tag.entity_count })}</span>}
          </p>
        </div>
        <div className="list-actions">
          {canWrite && (
            <Popover
              label={t('listAdd')}
              text={t('listAdd')}
              icon={<ListPlus size={16} />}
              className="new-list tag-to-list"
            >
              {close => (
                <>
                  <MenuItem
                    icon={<ListOrdered size={17} />}
                    disabled={!catalog.data || !total || total > LIST_LIMIT || toList.busy}
                    onSelect={() => {
                      close();
                      void toList.open(request, catalog.data!.view_token);
                    }}
                  >
                    <strong>{t('listManual')}</strong>
                    <small>
                      {total > LIST_LIMIT ? t('listScopeTooLarge') : t('tagToManual', { count: total })}
                    </small>
                  </MenuItem>
                  <MenuItem
                    icon={<Sparkles size={17} />}
                    onSelect={() => {
                      close();
                      setMaking(true);
                    }}
                  >
                    <strong>{t('smartLabel')}</strong>
                    <small>{t('tagToSmart')}</small>
                  </MenuItem>
                </>
              )}
            </Popover>
          )}
          {canWrite && total > 0 && choose}
          {canWrite && (
            <TagMenu
              tag={tag}
              busy={busy}
              others={others}
              works={false}
              onStep={step => onStep(tag, step)}
              onUndo={() => onUndo(tag)}
            />
          )}
        </div>
      </header>
      <div className="page list-body">
        {notice}
        {toList.error && <Notice tone="danger">{toList.error}</Notice>}
        {catalog.error && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={catalog.reload}>
                {t('retry')}
              </Button>
            }
          >
            {catalog.error}
          </Notice>
        )}
        {!catalog.data ? (
          !catalog.error &&
          tag.work_count > 0 && (
            <div className="work-grid view-posters" aria-busy="true">
              <Skeleton className="skeleton-cover" count={Math.min(tag.work_count, 12)} />
            </div>
          )
        ) : works.length ? (
          <>
            <div className="tag-works-head">
              <Button
                variant="link"
                size="s"
                icon={<LibraryBig size={15} />}
                onClick={() => openLibrary('all', { tags: ['custom:' + id] })}
              >
                {t('tagInCollection')}
              </Button>
            </div>
            <div className="work-grid view-posters">
              {works.map(work => (
                <WorkCard
                  key={work.id}
                  work={work}
                  safe={safe}
                  titleMode={titleMode}
                  onOpen={openWork}
                  onFiles={item => void files.open(item)}
                  onStatus={canWrite ? (item, status) => quickEdit(item, { status }) : undefined}
                />
              ))}
            </div>
            {catalog.data.next && (
              <LoadMore
                shown={works.length}
                total={total}
                loading={catalog.loadingMore}
                onMore={() => catalog.loadMore?.()}
              />
            )}
          </>
        ) : (
          <EmptyState
            compact
            icon={<TagIcon size={28} />}
            title={t('tagNoWorks')}
            action={canWrite && choose}
          >
            {canWrite ? t('tagNoWorksHint') : undefined}
          </EmptyState>
        )}
        {people.error && <Notice tone="danger">{people.error}</Notice>}
        {!!people.items?.length && (
          <section className="tag-people" aria-labelledby="tag-people">
            <header>
              <h2 id="tag-people">{t('tagPeopleTitle')}</h2>
              <p className="hint">{t('tagPeopleHint')}</p>
            </header>
            {KINDS.map(kind => {
              const items = people.items!.filter(item => item.kind === kind);
              return (
                items.length > 0 && (
                  <ul
                    key={kind}
                    className={'favourite-grid favourite-' + kind}
                    aria-label={t('favourites_' + kind)}
                  >
                    {items.map(item => (
                      <li key={item.id}>
                        <EntityTile
                          item={item}
                          active={active}
                          onOpen={entity => openProfile({ kind, entity })}
                        />
                      </li>
                    ))}
                  </ul>
                )
              );
            })}
          </section>
        )}
      </div>
      {toList.members && <AddToList members={toList.members} onClose={toList.close} />}
      {making && (
        <SmartListDrawer
          start={{
            name: tag.name,
            definition: {
              schema_version: 1,
              scope: 'collection',
              sort: 'title',
              descending: false,
              rule: {
                kind: 'group',
                join: 'all',
                children: [{ kind: 'field', predicate: newPredicate('personal_tags', [id]) }],
              },
            },
          }}
          onClose={() => setMaking(false)}
          onSaved={next => {
            setMaking(false);
            toast(t('listCreated'));
            openList({ id: next, smart: true });
          }}
        />
      )}
    </div>
  );
}
