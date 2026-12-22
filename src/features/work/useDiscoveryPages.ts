import { useContext } from 'react';
import { CatalogGenerationContext } from '../../core/useOwnedWorks';
import { useEffect, useRef, useState } from 'react';
import { readApi } from '../../core/api';
import { validManualPage, type ManualProfilePage } from './manualProfile';
import {
  discoveryPath,
  manualDiscoveryPath,
  mergeResults,
  mergeDiscoveryResults,
  discoverableCharacter,
  type DiscoveryQuery,
  type DiscoveryData,
  type DiscoveryCharacter,
} from './discovery';
type Provider = { data: DiscoveryData; items: DiscoveryData['results'] };
type Manual = { data: ManualProfilePage; pages: number; partial: boolean; items: ManualProfilePage['works'] };
/** Search results: VNDB's pages plus relationships saved here, kept on screen in the same way as `useProfilePages`. */
export function useDiscoveryPages(
  query: DiscoveryQuery,
  target: 'works' | 'characters',
  spoilers: boolean,
  revision: number,
  active: boolean,
) {
  const catalogGeneration = useContext(CatalogGenerationContext);
  const scope = JSON.stringify([query.kind, query.value, target, spoilers, revision, catalogGeneration]),
    identity = JSON.stringify([query.kind, query.value, target, spoilers]);
  const current = useRef(scope);
  current.current = scope;
  const [shownIdentity, setShownIdentity] = useState(identity),
    [provider, setProvider] = useState<Provider | null>(null),
    [manual, setManual] = useState<Manual | null>(null);
  const p = useRef<Provider | null>(null),
    m = useRef<Manual | null>(null),
    generation = useRef(0),
    providerRequest = useRef<AbortController | null>(null),
    manualRequest = useRef<AbortController | null>(null),
    requestedPage = useRef(1),
    shown = useRef(identity),
    consistent = useRef<{ identity: string; items: DiscoveryData['results'] }>({ identity, items: [] });
  const [loading, setLoading] = useState(true),
    [manualLoading, setManualLoading] = useState(true),
    [error, setError] = useState(''),
    [manualError, setManualError] = useState('');
  function stop() {
    generation.current++;
    providerRequest.current?.abort();
    manualRequest.current?.abort();
    providerRequest.current = null;
    manualRequest.current = null;
  }
  async function providerPage(page: number, fresh = false) {
    if (providerRequest.current) return;
    const token = generation.current,
      controller = new AbortController();
    providerRequest.current = controller;
    requestedPage.current = page;
    setLoading(true);
    setError('');
    const expected = page > 1 ? p.current?.data.relationship_revision : undefined;
    try {
      const data = await readApi<DiscoveryData>(
        discoveryPath(query, target, page, spoilers, expected),
        controller.signal,
      );
      if (controller.signal.aborted || token !== generation.current || current.current !== scope) return;
      if (
        !Array.isArray(data.results) ||
        data.page !== page ||
        typeof data.more !== 'boolean' ||
        !Number.isSafeInteger(data.relationship_revision)
      )
        throw new Error('listScopeIncomplete');
      if (expected !== undefined && data.relationship_revision !== expected)
        throw new Error('discoveryRelationsChanged');
      const rows =
        target === 'characters'
          ? data.results.filter(r => discoverableCharacter(r as DiscoveryCharacter, spoilers))
          : data.results;
      if (
        page > 1 &&
        data.more &&
        !rows.some(row => !p.current?.items.some(old => old.id === row.id)) &&
        !(rows.length === 0 && data.continuation_verified)
      )
        throw new Error('listScopeIncomplete');
      const held = p.current;
      // Reading page 1 again under the same relationships keeps the later pages that were already loaded.
      const later =
        page === 1 &&
        !fresh &&
        !!held &&
        held.data.page > 1 &&
        held.data.relationship_revision === data.relationship_revision;
      const earlier = page > 1 || later ? held?.data : undefined;
      const next = {
        data: {
          ...data,
          ...(later ? { page: held.data.page, more: held.data.more } : {}),
          stale: !!data.stale || !!earlier?.stale,
          partial: !!data.partial || !!earlier?.partial,
          warning: data.warning || earlier?.warning,
          local_relationships_incomplete:
            !!data.local_relationships_incomplete || !!earlier?.local_relationships_incomplete,
        },
        items:
          data.partial && held
            ? held.items
            : page === 1 && !later
              ? rows
              : mergeResults(held?.items || [], rows),
      };
      p.current = next;
      setProvider(next);
    } catch (e) {
      if (!controller.signal.aborted && token === generation.current && current.current === scope)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (providerRequest.current === controller) {
        providerRequest.current = null;
        setLoading(false);
      }
    }
  }
  async function manualPage(after: string | null) {
    if (manualRequest.current) return;
    const token = generation.current,
      controller = new AbortController();
    manualRequest.current = controller;
    setManualLoading(true);
    setManualError('');
    const expected = after ? m.current?.data.revision : undefined;
    try {
      const data = validManualPage(
        await readApi<ManualProfilePage>(
          manualDiscoveryPath(query, target, spoilers, after, expected),
          controller.signal,
        ),
        expected,
      );
      if (controller.signal.aborted || token !== generation.current || current.current !== scope) return;
      if (after && data.next === after) throw new Error('listScopeIncomplete');
      const held = m.current,
        later = !after && !!held && held.pages > 1 && held.data.revision === data.revision;
      const next = {
        data: later ? { ...data, next: held.data.next } : data,
        pages: after ? (held?.pages || 1) + 1 : later ? held.pages : 1,
        items: after || later ? mergeResults(held?.items || [], data.works) : data.works,
        partial: data.partial || !!data.missing_work_ids.length || (after || later ? !!held?.partial : false),
      };
      m.current = next;
      setManual(next);
    } catch (e) {
      if (!controller.signal.aborted && token === generation.current && current.current === scope)
        setManualError(e instanceof Error ? e.message : String(e));
    } finally {
      if (manualRequest.current === controller) {
        manualRequest.current = null;
        setManualLoading(false);
      }
    }
  }
  useEffect(() => {
    stop();
    if (shown.current !== identity) {
      shown.current = identity;
      setShownIdentity(identity);
      p.current = null;
      m.current = null;
      setProvider(null);
      setManual(null);
    }
    setError('');
    setManualError('');
    if (active) {
      void providerPage(1);
      void manualPage(null);
    } else {
      setLoading(false);
      setManualLoading(false);
    }
    return stop;
  }, [scope]);
  useEffect(() => {
    if (!active) {
      if (providerRequest.current) cancelProvider();
      if (manualRequest.current) cancelManual();
    } else {
      if (!p.current && !providerRequest.current) void providerPage(1);
      if (!m.current && !manualRequest.current) void manualPage(null);
    }
  }, [active]);
  function cancelProvider() {
    providerRequest.current?.abort();
    providerRequest.current = null;
    setLoading(false);
    setError('profileLoadCancelled');
  }
  function cancelManual() {
    manualRequest.current?.abort();
    manualRequest.current = null;
    setManualLoading(false);
    setManualError('profileLoadCancelled');
  }
  const same = shownIdentity === identity,
    source = same ? provider : null,
    saved = same ? manual : null;
  const differ = !!source && !!saved && source.data.relationship_revision !== saved.data.revision;
  // While either side is still being read the two may belong to different revisions; the last pair that agreed stays.
  const changed = differ && !loading && !manualLoading;
  if (!differ)
    consistent.current = { identity, items: mergeDiscoveryResults(source?.items || [], saved?.items || []) };
  return {
    scope,
    data: source?.data || null,
    items: changed || consistent.current.identity !== identity ? [] : consistent.current.items,
    loading: !same || loading,
    manualLoading: !same || manualLoading,
    error: same ? error : '',
    manualError: same ? manualError : '',
    changed,
    incomplete:
      !!source?.data.partial || !!source?.data.local_relationships_incomplete || !!saved?.partial || changed,
    manualMore: !!saved?.data.next,
    cancelProvider,
    cancelManual,
    refresh: () => {
      stop();
      void providerPage(1, true);
      void manualPage(null);
    },
    retry: () => void providerPage(requestedPage.current),
    retryManual: () => void manualPage(null),
    loadMore: () => void providerPage((p.current?.data.page || 0) + 1),
    loadMoreManual: () => void manualPage(m.current?.data.next || null),
  };
}
