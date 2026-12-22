import {
  EditionWorkPicker,
  membershipCount,
  type MembershipDelta,
  type EditionMembershipBase,
} from './EditionWorkPicker';
import { useWorkAssets, type WorkAssets, type WorkEditionSummary } from './useWorkAssets';
import { EditionComparison } from './EditionComparison';
import { resourceStates } from './editionAvailability';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, Check, Copy, FolderOpen, HardDriveDownload, Plus, X } from 'lucide-react';
import { LocalCopyPanel } from './LocalCopyPanel';
import {
  api,
  bytes,
  isDesktop,
  isLocalDesktop,
  type Work,
  type Resource,
  type Root,
  type WorkPreference,
} from '../../core/api';
import {
  copyText,
  localFolder,
  resolveResourcePath,
  revealInFolder,
  saveLocalRoot,
  type ResolvedResourcePath,
} from './localFolder';

type AssetsHandle = { data: WorkAssets | null; error: string; loading: boolean; reload: () => void };

export function EditionsPanel({
  readOnly = false,
  work,
  roots,
  assets: sharedAssets,
  mapVersion = 0,
  onMapChanged,
  onChanged,
  onPreferenceChanged,
  onReferences,
  onAcquire,
  onOrganize,
  request,
  onRequestDone,
}: {
  readOnly?: boolean;
  work: Work;
  roots: Root[];
  assets?: AssetsHandle;
  mapVersion?: number;
  onMapChanged?: () => void;
  onChanged: () => Promise<void>;
  onPreferenceChanged: (value: WorkPreference) => Promise<void>;
  onReferences: (r: Resource) => void;
  onAcquire: (r: Resource) => void;
  onOrganize: (r: Resource) => void;
  /** Asked from the top of the page: set up a source folder on this computer, or start copying to it. */
  request?: { kind: 'map'; resource: Resource } | { kind: 'copy' } | null;
  onRequestDone?: () => void;
}) {
  const { t } = useTranslation();
  const [platforms, setPlatforms] = useState(''),
    [origin, setOrigin] = useState(''),
    [editionNotes, setEditionNotes] = useState('');
  const [editing, setEditing] = useState<WorkEditionSummary | null | undefined>(undefined),
    [base, setBase] = useState<EditionMembershipBase | null>(null),
    [delta, setDelta] = useState<MembershipDelta>({}),
    [pickerReady, setPickerReady] = useState(false),
    [label, setLabel] = useState(''),
    [languages, setLanguages] = useState(''),
    [type, setType] = useState(''),
    [date, setDate] = useState(''),
    [external, setExternal] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState(''),
    [folderError, setFolderError] = useState('');
  const [localMapVersion, setLocalMapVersion] = useState(0);
  const [mapping, setMapping] = useState<{ resolved: ResolvedResourcePath; resource: Resource } | null>(null);
  const [mapInput, setMapInput] = useState('');
  const [copying, setCopying] = useState(false);
  useEffect(() => {
    if (!request) return;
    if (request.kind === 'copy') setCopying(true);
    else {
      const resolved = resolveResourcePath(request.resource, roots);
      setMapInput(resolved.mappedRoot);
      setMapping({ resolved, resource: request.resource });
    }
    onRequestDone?.();
  }, [request]);
  const fallbackAssets = useWorkAssets(work, !sharedAssets);
  const assets = sharedAssets || fallbackAssets;
  const editions = assets.data?.editions || [],
    resources = assets.data?.resources || [];
  const reload = assets.reload;
  const members = resources.filter(r => r.bindings.some(b => b.work_id === work.id));
  const related = editions.filter(e => e.work_id === work.id);
  const unassigned = members.filter(r => r.bindings.some(b => b.work_id === work.id && !b.release_id));
  const open = (edition: WorkEditionSummary | null) => {
    if (!assets.data) return;
    setError('');
    setPickerReady(false);
    setEditing(edition);
    setBase(
      edition
        ? {
            id: edition.id,
            revision: edition.revision,
            work_count: edition.work_count,
            collection_revision: assets.data.revision,
            library_id: assets.data.library_id,
          }
        : null,
    );
    setDelta(edition ? {} : { [work.id]: { title: work.title, selected: true } });
    setPlatforms(edition?.platforms?.join(', ') || '');
    setOrigin(edition?.origin || '');
    setEditionNotes(edition?.notes || '');
    setLabel(edition?.label || '');
    setLanguages(edition?.languages.join(', ') || '');
    setType(edition?.edition_type || '');
    setDate(edition?.released_date || '');
    setExternal(edition?.vndb_id || '');
  };
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const edition = {
        label,
        platforms: platforms
          .split(',')
          .map(s => s.trim())
          .filter(Boolean),
        origin,
        notes: editionNotes,
        languages: languages
          .split(',')
          .map(s => s.trim())
          .filter(Boolean),
        edition_type: type,
        released_date: date,
        vndb_id: external || null,
        work_ids: [] as string[],
        revision: editing?.revision,
      };
      const added = Object.keys(delta).filter(id => delta[id].selected),
        removed = Object.keys(delta).filter(id => !delta[id].selected);
      if (editing && base)
        await api(`/releases/${encodeURIComponent(editing.id)}/membership`, {
          edition,
          add_work_ids: added,
          remove_work_ids: removed,
          collection_revision: base.collection_revision,
          library_id: base.library_id,
        });
      else await api('/releases', { ...edition, work_ids: added });
      await reload();
      await onChanged();
      setEditing(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  async function openFolder(r: Resource, resolved: ResolvedResourcePath) {
    setFolderError('');
    if (resolved.openPath) {
      try {
        await revealInFolder(resolved.openPath);
      } catch (err) {
        setFolderError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (resolved.needsMapping) {
      setMapInput(resolved.mappedRoot);
      setMapping({ resolved, resource: r });
    }
  }

  async function copyResourcePath(r: Resource, resolved: ResolvedResourcePath) {
    const text = resolved.copyPath;
    if (!text) return;
    setFolderError('');
    if (await copyText(text)) {
      setCopiedId(r.id);
      setTimeout(() => setCopiedId(old => (old === r.id ? '' : old)), 1800);
    } else {
      setFolderError(t('copyFailed'));
    }
  }

  async function saveMapping(openAfter: boolean) {
    if (!mapping) return;
    saveLocalRoot(mapping.resolved.rootId, mapInput);
    setLocalMapVersion(v => v + 1);
    onMapChanged?.();
    const next = resolveResourcePath(mapping.resource, roots);
    setMapping(null);
    if (openAfter && next.openPath) {
      try {
        await revealInFolder(next.openPath);
      } catch (err) {
        setFolderError(err instanceof Error ? err.message : String(err));
      }
    }
  }

  const row = (r: Resource) => {
    void mapVersion;
    void localMapVersion;
    const binding = r.bindings.find(b => b.work_id === work.id)!;
    const resolved = resolveResourcePath(r, roots);
    const fullPath = resolved.copyPath || r.path;
    const isCopied = copiedId === r.id;
    return (
      <div className="edition-resource" key={r.id}>
        <Archive size={20} />
        <div>
          <strong>{r.title}</strong>{' '}
          {new Set(r.bindings.map(b => b.work_id)).size > 1 && (
            <span className="pill collection-resource">{t('resourceCollection')}</span>
          )}
          <p className="path" title={fullPath}>
            {fullPath}
          </p>
          <small>
            {roots.find(root => root.id === r.root_id)?.label || t('unknown')} ·{' '}
            {resourceStates(r, roots)
              .map(state => t('resourceState_' + state))
              .join(' · ')}
          </small>
          <small>
            {t('role_' + binding.role)} · {bytes(r.bytes)}
            {r.bindings.length > 1 && ` · ${t('sharedResource', { count: r.bindings.length })}`}
          </small>
          {r.work_id !== work.id && (
            <small>{t('primaryReview', { work: r.primary_work_title || r.work_id })}</small>
          )}
        </div>
        <div className="inline edition-resource-actions">
          {isDesktop && (
            <button type="button" className="primary" onClick={() => void openFolder(r, resolved)}>
              <FolderOpen size={15} />
              {t('openFolder')}
            </button>
          )}
          {!isLocalDesktop() && (resolved.mappedRoot || !isDesktop) && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setMapInput(resolved.mappedRoot);
                setMapping({ resolved, resource: r });
              }}
            >
              {t('localFolderMapEdit')}
            </button>
          )}
          <button type="button" onClick={() => void copyResourcePath(r, resolved)}>
            {isCopied ? <Check size={14} /> : <Copy size={14} />}
            {t(isCopied ? 'copied' : 'copyPath')}
          </button>
          {!readOnly && (
            <>
              <button onClick={() => onReferences(r)}>{t('editReferences')}</button>
              <button disabled={!resourceStates(r, roots).includes('available')} onClick={() => onAcquire(r)}>
                {t('acquire')}
              </button>
              <button onClick={() => onOrganize(r)}>{t('preview')}</button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <section className="section editions-panel">
      <div className="edition-heading">
        <h2>{t('resourcesTitle')}</h2>
        {isDesktop && members.length > 0 && (
          <button
            type="button"
            disabled={assets.loading || !!assets.error}
            onClick={() => setCopying(v => !v)}
          >
            <HardDriveDownload size={16} />
            {t('localCopyOpen')}
          </button>
        )}
        {!readOnly && (
          <button disabled={busy || assets.loading || !!assets.error} onClick={() => void open(null)}>
            <Plus size={16} />
            {t('addEdition')}
          </button>
        )}
      </div>
      {folderError && (
        <p className="error-text" role="alert">
          {folderError}
        </p>
      )}
      {copying && isDesktop && (
        <LocalCopyPanel
          work={work}
          resources={members}
          roots={roots}
          onClose={() => setCopying(false)}
          onNeedsMapping={r => {
            const resolved = resolveResourcePath(r, roots);
            setMapInput(resolved.mappedRoot);
            setMapping({ resolved, resource: r });
          }}
        />
      )}
      {mapping && (
        <div className="local-map-bar" role="region" aria-label={t('localFolderMapTitle')}>
          <p>
            <strong>{t('localFolderMapTitle')}</strong> ·{' '}
            {t('localFolderMapHint', {
              root: mapping.resolved.rootLabel || mapping.resolved.rootCorePath,
              path: mapping.resolved.rootCorePath,
            })}
          </p>
          <div className="inline">
            <input
              value={mapInput}
              onChange={e => setMapInput(e.target.value)}
              placeholder={t('localFolderMapPlaceholder')}
              aria-label={t('localFolderMapTitle')}
            />
            <button
              type="button"
              onClick={() =>
                void localFolder().then(p => {
                  if (p) setMapInput(p);
                })
              }
            >
              <FolderOpen size={15} />
              {t('browse')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={!mapInput.trim()}
              onClick={() => void saveMapping(true)}
            >
              {t('localFolderMapSaveOpen')}
            </button>
            {mapping.resolved.mappedRoot && (
              <button
                type="button"
                onClick={() => {
                  setMapInput('');
                  saveLocalRoot(mapping.resolved.rootId, '');
                  setLocalMapVersion(v => v + 1);
                  onMapChanged?.();
                  setMapping(null);
                }}
              >
                {t('localFolderMapClear')}
              </button>
            )}
            <button type="button" onClick={() => setMapping(null)}>
              {t('cancel')}
            </button>
          </div>
        </div>
      )}
      {assets.loading && <p role="status">{t('loading')}</p>}
      {assets.error && (
        <div role="alert">
          <p>{assets.error}</p>
          <button onClick={assets.reload}>{t('retry')}</button>
        </div>
      )}
      {!assets.loading && !assets.error && (
        <>
          {related.length > 0 && (
            <EditionComparison
              work={work}
              editions={editions}
              resources={resources}
              roots={roots}
              readOnly={readOnly}
              onPreferenceChanged={onPreferenceChanged}
            />
          )}
          {[...related]
            .sort(
              (a, b) =>
                Number(b.id === work.preferred_release_id) - Number(a.id === work.preferred_release_id),
            )
            .map(e => (
              <section className="edition-group" key={e.id}>
                <div className="edition-heading">
                  <div>
                    <h3>
                      {e.label}{' '}
                      {e.id === work.preferred_release_id && (
                        <span className="pill">{t('preferredEdition')}</span>
                      )}
                    </h3>
                    <p>
                      {[
                        e.languages.join(', '),
                        e.edition_type ? t('editionType_' + e.edition_type) : '',
                        e.released_date,
                        e.vndb_id,
                      ]
                        .filter(Boolean)
                        .join(' · ') || t('unknown')}
                    </p>
                  </div>
                  {!readOnly && (
                    <button disabled={busy} onClick={() => void open(e)}>
                      {t('editEdition')}
                    </button>
                  )}
                </div>
                {members
                  .filter(r => r.bindings.some(b => b.work_id === work.id && b.release_id === e.id))
                  .map(row)}
              </section>
            ))}
          {(unassigned.length > 0 || members.length === 0) && (
            <section className="edition-group">
              <h3>{t('noEdition')}</h3>
              {unassigned.map(row)}
              {members.length === 0 && <p>{t(readOnly ? 'noLinkedResources' : 'noEditionResources')}</p>}
            </section>
          )}
        </>
      )}
      {error && editing === undefined && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {editing !== undefined && (
        <div className="scrim">
          <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="edition-title">
            <button
              className="drawer-close"
              disabled={busy}
              aria-label={t('close')}
              onClick={() => {
                setEditing(undefined);
                reload();
              }}
            >
              <X size={18} />
            </button>
            <h2 id="edition-title">{t(editing ? 'editEdition' : 'addEdition')}</h2>
            <p>{t('editionHint')}</p>
            <label>
              {t('edition')}
              <input value={label} onChange={e => setLabel(e.target.value)} />
            </label>
            <label>
              {t('editionLanguages')}
              <input
                placeholder="ja, en, zh-Hant"
                value={languages}
                onChange={e => setLanguages(e.target.value)}
              />
            </label>
            <label>
              {t('editionPlatforms')}
              <input placeholder="Windows" value={platforms} onChange={e => setPlatforms(e.target.value)} />
            </label>
            <label>
              {t('editionOrigin')}
              <select value={origin} onChange={e => setOrigin(e.target.value)}>
                {['', 'official', 'community'].map(value => (
                  <option key={value} value={value}>
                    {t(value ? 'editionOrigin_' + value : 'unknown')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('editionNotes')}
              <textarea
                value={editionNotes}
                maxLength={10000}
                onChange={e => setEditionNotes(e.target.value)}
              />
            </label>
            <label>
              {t('editionType')}
              <select value={type} onChange={e => setType(e.target.value)}>
                {['', 'original', 'translated', 'remaster', 'bundle', 'other'].map(v => (
                  <option key={v} value={v}>
                    {t(v ? 'editionType_' + v : 'unknown')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('editionDate')}
              <input placeholder="YYYY-MM-DD" value={date} onChange={e => setDate(e.target.value)} />
            </label>
            <label>
              {t('releaseVndb')}
              <input placeholder="r12345" value={external} onChange={e => setExternal(e.target.value)} />
            </label>
            <h3>{t('editionWorks')}</h3>
            <EditionWorkPicker
              key={editing?.id || 'new'}
              base={base}
              delta={delta}
              onChange={setDelta}
              onReady={setPickerReady}
              disabled={busy}
            />
            <footer>
              <button
                className="primary"
                disabled={busy || !pickerReady || !label.trim() || membershipCount(base, delta) <= 0}
                onClick={() => void save()}
              >
                {t(busy ? 'editionSaving' : 'save')}
              </button>
            </footer>
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
