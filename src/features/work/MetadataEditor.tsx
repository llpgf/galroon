import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiRequestError, api, type Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import {
  changedSince,
  coverFileProblem,
  draftChanged,
  draftFromSnapshot,
  fields,
  fileToBase64,
  saveBody,
  type Field,
  type MetadataDraft,
  type MetadataSnapshot,
  type PrefValue,
  type ProviderKey,
} from './metadataDraft';
import { MetadataFields } from './MetadataFields';
import { MetadataSources, type SourceIds } from './MetadataSources';
import { useDiscardGuard } from './useDiscardGuard';

const all = <T,>(value: T) => Object.fromEntries(fields.map(f => [f, value])) as Record<Field, T>;

/**
 * What a work is called and shown with. Each field says where its value comes from and can follow another source or
 * be written by hand; fetching a source never touches what was typed here.
 */
export function MetadataEditor({
  work,
  initialTab = 'edit',
  onClose,
  onSaved,
}: {
  work: Work;
  initialTab?: 'edit' | 'sources';
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation(),
    toast = useToast();
  const [tab, setTab] = useState<'edit' | 'sources'>(initialTab);
  const [snapshot, setSnapshot] = useState<MetadataSnapshot | null>(null),
    [draft, setDraftState] = useState<MetadataDraft>(() => ({
      prefs: all<PrefValue>('auto'),
      manual: all(''),
    })),
    [ids, setIds] = useState<SourceIds>({ vndb: work.vndb_id || '', bangumi: '', dlsite: '', steam: '' });
  const [applyEmpty, setApplyEmpty] = useState(true),
    [fetching, setFetching] = useState<ProviderKey | null>(null),
    [uploading, setUploading] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  // Fields the user changed since the editor opened; a source fetch keeps these as they are.
  const edited = useRef(new Set<Field>()),
    latest = useRef(draft);
  latest.current = draft;
  const change = (field: Field, pref: PrefValue, text?: string) => {
    edited.current.add(field);
    setDraftState(old => ({
      prefs: { ...old.prefs, [field]: pref },
      manual: text === undefined ? old.manual : { ...old.manual, [field]: text },
    }));
  };
  const hydrate = (s: MetadataSnapshot) => {
    setSnapshot(s);
    setDraftState(draftFromSnapshot(s, latest.current, edited.current));
    setIds({
      vndb: s.ids?.vndb_id || work.vndb_id || '',
      bangumi: s.ids?.bangumi_id ? String(s.ids.bangumi_id) : '',
      dlsite: s.ids?.dlsite_code || '',
      steam: s.ids?.steam_app_id ? String(s.ids.steam_app_id) : '',
    });
  };
  const path = `/works/${encodeURIComponent(work.id)}`;
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const load = () => {
    setError('');
    api<MetadataSnapshot>(path + '/metadata')
      .then(hydrate)
      .catch(fail);
  };
  useEffect(load, [work.id]);

  const fetchSource = async (source: ProviderKey) => {
    if (!snapshot || !ids[source].trim()) return;
    setFetching(source);
    setError('');
    setNotice('');
    try {
      const updated = await api<MetadataSnapshot>(path + '/metadata/fetch-source', {
        source,
        id: ids[source].trim(),
        revision: snapshot.revision,
        apply_empty: applyEmpty,
      });
      hydrate(updated);
      await onSaved();
      setNotice(t('metadataFetchedFrom', { source: t(`metadataProvider_${source}`) }));
    } catch (e) {
      fail(e);
    } finally {
      setFetching(null);
    }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setNotice('');
    const problem = coverFileProblem(file, t);
    if (problem) {
      setError(problem);
      return;
    }
    setUploading(true);
    setError('');
    try {
      const { url } = await api<{ url: string }>(path + '/cover', { data_base64: await fileToBase64(file) });
      change('cover', 'manual', url);
      setNotice(t('metadataCoverUploaded'));
    } catch (e) {
      fail(e);
    } finally {
      setUploading(false);
    }
  };
  const followSources = () => {
    for (const f of fields) edited.current.add(f);
    setDraftState({ prefs: all<PrefValue>('auto'), manual: all('') });
  };

  const pending = uploading || fetching !== null;
  const guard = useDiscardGuard(!!snapshot && draftChanged(draft, snapshot), onClose);
  const save = async () => {
    if (!snapshot || pending) return;
    setBusy(true);
    setError('');
    try {
      const send = (what: MetadataDraft, revision: number) =>
        api<{ revision?: number }>(path + '/metadata', saveBody(what, revision));
      const saved = await send(draft, snapshot.revision).catch(async (error: unknown) => {
        if (!(error instanceof ApiRequestError) || error.code !== 'revision_conflict') throw error;
        // Core may have filled in something else since the editor opened. Only a change to the same field is a conflict.
        const now = await api<MetadataSnapshot>(path + '/metadata');
        if (changedSince(snapshot, now, edited.current)) throw error;
        return send(draftFromSnapshot(now, draft, edited.current), now.revision);
      });
      // Keep the saved revision even if refreshing the collection fails, so Save again does not conflict with itself.
      if (typeof saved?.revision === 'number') {
        const revision = saved.revision;
        setSnapshot(old => old && { ...old, revision });
      }
      await onSaved();
      toast(t('changesSaved'));
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      wide
      title={t('editMetadata')}
      subtitle={work.title}
      locked={busy || pending}
      onClose={guard.close}
      footer={guard.footer(
        <>
          <Button
            variant="quiet"
            className="footer-start"
            icon={<RotateCcw size={14} />}
            disabled={busy || !snapshot || fields.every(f => draft.prefs[f] === 'auto')}
            onClick={followSources}
          >
            {t('metadataFollowAll')}
          </Button>
          <Button disabled={busy || pending} onClick={guard.close}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={pending || !snapshot}
            onClick={() => void save()}
          >
            {t('save')}
          </Button>
        </>,
      )}
    >
      <Segmented
        label={t('editMetadata')}
        value={tab}
        options={[
          { value: 'edit', label: t('metadataTabEdit') },
          { value: 'sources', label: t('metadataTabSources') },
        ]}
        onChange={setTab}
      />
      {notice && <Notice>{notice}</Notice>}
      {error && (
        <Notice
          tone="danger"
          action={
            !snapshot && (
              <Button size="s" onClick={load}>
                {t('retry')}
              </Button>
            )
          }
        >
          {error}
        </Notice>
      )}
      {!snapshot ? (
        !error && <Skeleton className="skeleton-line" count={9} />
      ) : tab === 'sources' ? (
        <MetadataSources
          snapshot={snapshot}
          searchFor={work.original_title || work.title}
          ids={ids}
          fetching={fetching}
          applyEmpty={applyEmpty}
          onApplyEmpty={setApplyEmpty}
          onId={(source, id) => setIds(old => ({ ...old, [source]: id }))}
          onFetch={source => void fetchSource(source)}
        />
      ) : (
        <MetadataFields
          work={work}
          snapshot={snapshot}
          draft={draft}
          uploading={uploading}
          onChange={change}
          onUpload={file => void upload(file)}
        />
      )}
    </Drawer>
  );
}
