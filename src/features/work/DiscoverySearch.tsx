import { useEffect, useRef, useState } from 'react';
import { Check, Eye, EyeOff, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { readApi } from '../../core/api';
import { createOwnedResolver } from '../../core/ownedWorks';
import { Button, IconButton } from '../../ui/Button';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import { useNames } from '../../ui/display';
import {
  discoveryPath,
  manualDiscoveryPath,
  mergeResults,
  type DiscoveryCharacter,
  type DiscoveryData,
  type DiscoveryQuery,
  type DiscoveryWork,
} from './discovery';
import type { Character } from './exploration';
import { completeProfileScope, type ManualProfilePage } from './manualProfile';
import { Portrait } from './ProfileVisuals';
import { useRelationshipRevision } from './relationshipChanges';
import { AddScopeToList, StreamMore, StreamNotices } from './ResultStream';
import { useDiscoveryPages } from './useDiscoveryPages';
import { useKnownWorks } from './useKnownWorks';
import { useListScope } from './useListScope';
import { WorkTile } from './WorkTile';

type Target = 'works' | 'characters';

/** Everything on VNDB with the same trait, date, title or studio. */
export function DiscoverySearch({
  canWrite = false,
  visible,
  query,
  safe,
  spoilers,
  onSpoilers,
  onCharacter,
  onWork,
}: {
  canWrite?: boolean;
  visible: boolean;
  query: DiscoveryQuery;
  safe: boolean;
  spoilers: boolean;
  onSpoilers: () => void;
  onCharacter: (character: Character) => void;
  onWork: (work: DiscoveryWork) => void;
}) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const targets: Target[] = query.kind === 'trait' ? ['characters', 'works'] : ['works'];
  const [target, setTarget] = useState<Target>(targets[0]);
  return (
    <article className="discovery">
      <header className="discovery-head">
        <div>
          <p className="profile-kind">{t('discoveryOn', { kind: t('discovery_' + query.kind) })}</p>
          <h1 ref={heading} tabIndex={-1}>
            {query.label}
          </h1>
        </div>
        {targets.length > 1 && (
          <Segmented
            label={t('discoveryResultType')}
            value={target}
            options={targets.map(value => ({ value, label: t('discovery_' + value) }))}
            onChange={setTarget}
          />
        )}
        {query.kind === 'trait' && (
          <Button
            variant="quiet"
            icon={spoilers ? <EyeOff size={16} /> : <Eye size={16} />}
            onClick={onSpoilers}
          >
            {t(spoilers ? 'noSpoilers' : 'showingSpoilers')}
          </Button>
        )}
      </header>
      {targets.map(value => (
        <div key={value} hidden={target !== value}>
          {/* Mount on first use; keep loaded pages while switching tabs. */}
          <Results
            canWrite={canWrite}
            key={String(spoilers)}
            active={visible && target === value}
            query={query}
            target={value}
            safe={safe}
            spoilers={spoilers}
            onCharacter={onCharacter}
            onWork={onWork}
          />
        </div>
      ))}
    </article>
  );
}
function Results({
  canWrite,
  active,
  query,
  target,
  safe,
  spoilers,
  onCharacter,
  onWork,
}: {
  canWrite: boolean;
  active: boolean;
  query: DiscoveryQuery;
  target: Target;
  safe: boolean;
  spoilers: boolean;
  onCharacter: (character: Character) => void;
  onWork: (work: DiscoveryWork) => void;
}) {
  const { t } = useTranslation();
  const names = useNames();
  const relationRevision = useRelationshipRevision();
  const pages = useDiscoveryPages(query, target, spoilers, relationRevision, active);
  const { data, items, loading } = pages;
  const appearances = (character: DiscoveryCharacter) =>
    mergeResults([], character.vns?.filter(v => spoilers || v.spoiler === 0) || []);
  const known = useKnownWorks(
    items.flatMap(item =>
      target === 'works' ? [item.id] : appearances(item as DiscoveryCharacter).map(v => v.id),
    ),
    active,
  );
  const list = useListScope(JSON.stringify([pages.scope, active]));
  const prepareList = () =>
    void list.prepare(async ({ signal, cancelled, progress }) => {
      const resolver = createOwnedResolver(signal);
      const members = await completeProfileScope(
        async (page, revision) => {
          const result = await readApi<DiscoveryData>(
            discoveryPath(query, 'works', page, spoilers, revision),
            signal,
          );
          return { ...result, works: result.results as DiscoveryWork[] };
        },
        (after, revision) =>
          readApi<ManualProfilePage>(manualDiscoveryPath(query, 'works', spoilers, after, revision), signal),
        {
          kind: 'search',
          character: { id: '', name: '' },
          works: [],
          resolveOwned: resolver.resolve,
          ownedOnly: false,
          spoilers,
          cancelled,
          progress,
        },
      );
      await resolver.verify();
      return members;
    });
  const settled =
    !loading && !pages.manualLoading && !pages.error && !pages.manualError && !pages.incomplete && !!data;
  return (
    <>
      <div className="discovery-bar">
        <span role="status">
          {data &&
            t(data.more || pages.manualMore ? 'discoveryLoadedMore' : 'discoveryLoaded', {
              count: items.length,
            })}
        </span>
        {canWrite && target === 'works' && (
          <AddScopeToList
            scope={list}
            label={t('listAddSearchScope')}
            disabled={!settled || !!data?.stale}
            onPrepare={prepareList}
          />
        )}
        <IconButton
          label={t('discoveryRefresh')}
          disabled={loading || pages.manualLoading}
          onClick={pages.refresh}
        >
          <RefreshCw size={16} />
        </IconButton>
      </div>
      {list.error && <Notice tone="danger">{list.error}</Notice>}
      <StreamNotices stream={pages} changedText="discoveryRelationsChanged" />
      {known.error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" onClick={known.retry}>
              {t('retry')}
            </Button>
          }
        >
          {known.error}
        </Notice>
      )}
      {loading && !data ? (
        <div className="work-tiles" aria-hidden="true">
          <Skeleton className="skeleton-cover" count={8} />
        </div>
      ) : target === 'works' ? (
        <ul className="work-tiles">
          {(items as DiscoveryWork[]).map(work => (
            <WorkTile
              key={work.id}
              id={work.id}
              title={names.title(work)}
              studio={work.developers?.[0]?.name}
              image={work.image}
              owned={known.owned(work.id)}
              hidden={safe}
              facts={
                <span>
                  {[work.developers?.map(d => d.name).join(', '), work.released?.slice(0, 4)]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              }
              onOpen={() => onWork(work)}
            />
          ))}
        </ul>
      ) : (
        <ul className="cast">
          {(items as DiscoveryCharacter[]).map(character => {
            const works = appearances(character);
            return (
              <li key={character.id}>
                <button type="button" className="cast-character" onClick={() => onCharacter(character)}>
                  <Portrait image={character.image} name={character.name} hidden={safe} />
                  <strong>{names.name(character)}</strong>
                </button>
                {works.slice(0, 2).map(v => (
                  <p className="cast-voice" key={v.id}>
                    <button type="button" onClick={() => onWork({ id: v.id, title: v.title || v.id })}>
                      {v.title || v.id}
                    </button>
                  </p>
                ))}
                <p className="work-tile-facts">
                  {works.some(v => known.owned(v.id)) && (
                    <span className="work-tile-owned">
                      <Check size={13} aria-hidden="true" />
                      {t('tileOwned')}
                    </span>
                  )}
                  {works.length > 2 && <span>{t('discoveryOtherWorks', { count: works.length - 2 })}</span>}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {settled && !items.length && (
        <EmptyState compact title={t(target === 'characters' ? 'noCharacters' : 'discoveryEmpty')} />
      )}
      <StreamMore stream={pages} />
    </>
  );
}
