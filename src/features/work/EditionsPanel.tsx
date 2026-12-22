import { useEffect, useState, type ReactNode } from 'react';
import {
  Bookmark,
  ChevronRight,
  Columns3,
  ExternalLink,
  HardDriveDownload,
  MoreHorizontal,
  PencilLine,
  Plus,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, bytes, type Resource, type Root, type Work, type WorkPreference } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Notice, Skeleton } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { editionResources, resourceStates } from './editionAvailability';
import { EditionComparison } from './EditionComparison';
import { EditionEditor } from './EditionEditor';
import { FileRow, type FileActions } from './FileRow';
import type { useWorkAssets, WorkEditionSummary } from './useWorkAssets';
import { WorkSection } from './WorkSection';

const UNSORTED = '';

/**
 * Every edition with its files. The panel beside the title already covers the usual "open the folder", so one
 * healthy edition stays folded here; several editions, or files that need attention, are open from the start.
 */
export function EditionsPanel({
  readOnly,
  work,
  roots,
  assets,
  unfold,
  onChanged,
  onCopy,
  ...actions
}: FileActions & {
  readOnly: boolean;
  work: Work;
  roots: Root[];
  assets: ReturnType<typeof useWorkAssets>;
  /** Changes when something else on the page leads here; everything is then opened. */
  unfold: number;
  onChanged: () => Promise<void>;
  /** Only where files can be copied to this computer. */
  onCopy?: () => void;
}) {
  const { t } = useTranslation();
  const [toggled, setToggled] = useState<Record<string, boolean>>({}),
    [editing, setEditing] = useState<WorkEditionSummary | null | undefined>(undefined),
    [comparing, setComparing] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { data } = assets;
  const editions = (data?.editions || [])
    .filter(e => e.work_id === work.id)
    .sort((a, b) => Number(b.id === work.preferred_release_id) - Number(a.id === work.preferred_release_id));
  const files = (data?.resources || []).filter(r => r.bindings.some(b => b.work_id === work.id));
  const filesOf = (edition: string) =>
    files.filter(r => r.bindings.some(b => b.work_id === work.id && (b.release_id || UNSORTED) === edition));
  const unsorted = filesOf(UNSORTED);
  const groups = [...editions.map(e => e.id), ...(unsorted.length ? [UNSORTED] : [])];
  useEffect(() => {
    if (unfold) setToggled(Object.fromEntries(groups.map(id => [id, true])));
  }, [unfold]);
  const isOpen = (id: string) =>
    toggled[id] ??
    (groups.length > 1 || filesOf(id).some(r => !resourceStates(r, roots).includes('available')));
  const prefer = async (release_id: string | null) => {
    setBusy(true);
    setError('');
    try {
      await api<WorkPreference>(`/works/${encodeURIComponent(work.id)}/preferred-edition`, {
        revision: work.revision,
        release_id,
      });
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const preferredMissing =
    !!data &&
    !!work.preferred_release_id &&
    !editionResources(work.id, work.preferred_release_id, files, roots).available;
  const group = (id: string, title: string, facts: ReactNode, tools?: ReactNode) => {
    const rows = filesOf(id),
      open = isOpen(id);
    return (
      <section className="edition" key={id} data-open={open || undefined}>
        <header>
          <h3>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setToggled(old => ({ ...old, [id]: !open }))}
            >
              <ChevronRight size={16} aria-hidden="true" />
              {title}
            </button>
          </h3>
          <span className="edition-facts">{facts}</span>
          <span className="edition-size">
            {t('editionFiles', { count: rows.length, size: bytes(rows.reduce((n, r) => n + r.bytes, 0)) })}
          </span>
          {tools}
        </header>
        {open && rows.length > 0 && (
          <ul className="part-rows">
            {rows.map(r => (
              <FileRow
                key={r.id}
                resource={r}
                work={work}
                roots={roots}
                readOnly={readOnly}
                onError={setError}
                {...actions}
              />
            ))}
          </ul>
        )}
      </section>
    );
  };
  return (
    <WorkSection
      id="work-files"
      title={t('editionsFiles')}
      tools={
        <>
          {onCopy && files.length > 0 && (
            <Button size="s" variant="quiet" icon={<HardDriveDownload size={15} />} onClick={onCopy}>
              {t('localCopyShort')}
            </Button>
          )}
          {editions.length > 1 && (
            <Button size="s" variant="quiet" icon={<Columns3 size={15} />} onClick={() => setComparing(true)}>
              {t('compareEditions')}
            </Button>
          )}
          {!readOnly && (
            <Button
              size="s"
              variant="quiet"
              icon={<Plus size={15} />}
              disabled={!data}
              onClick={() => setEditing(null)}
            >
              {t('addEdition')}
            </Button>
          )}
        </>
      }
    >
      {assets.error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" onClick={assets.reload}>
              {t('retry')}
            </Button>
          }
        >
          {assets.error}
        </Notice>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {preferredMissing && <Notice tone="warn">{t('preferredUnavailable')}</Notice>}
      {assets.loading && <Skeleton className="skeleton-line" count={2} />}
      {editions.map(e => {
        const preferred = e.id === work.preferred_release_id;
        return group(
          e.id,
          e.label,
          <EditionFacts edition={e} />,
          !readOnly && (
            <span className="edition-tools">
              {(editions.length > 1 || preferred) && (
                <IconButton
                  label={t(preferred ? 'clearPreferredEdition' : 'preferNamedEdition', { edition: e.label })}
                  className="prefer-toggle"
                  aria-pressed={preferred}
                  disabled={busy}
                  onClick={() => void prefer(preferred ? null : e.id)}
                >
                  <Bookmark size={16} fill={preferred ? 'currentColor' : 'none'} />
                </IconButton>
              )}
              <Popover label={t('editionOptions', { edition: e.label })} icon={<MoreHorizontal size={17} />}>
                {close => (
                  <>
                    <MenuItem
                      icon={<PencilLine size={16} />}
                      onSelect={() => {
                        close();
                        setEditing(e);
                      }}
                    >
                      {t('editEdition')}
                    </MenuItem>
                    <MenuItem
                      icon={<Bookmark size={16} />}
                      disabled={busy}
                      onSelect={() => {
                        close();
                        void prefer(preferred ? null : e.id);
                      }}
                    >
                      {t(preferred ? 'clearPreferredEdition' : 'usePreferredEdition')}
                    </MenuItem>
                  </>
                )}
              </Popover>
            </span>
          ),
        );
      })}
      {unsorted.length > 0 && group(UNSORTED, t('noEdition'), null)}
      {data && !files.length && (
        <p className="hint">{t(readOnly ? 'noLinkedResources' : 'noEditionResources')}</p>
      )}
      {comparing && (
        <EditionComparison
          work={work}
          editions={editions}
          resources={files}
          roots={roots}
          busy={busy}
          onPrefer={readOnly ? undefined : id => void prefer(id)}
          onClose={() => setComparing(false)}
        />
      )}
      {editing !== undefined && data && (
        <EditionEditor
          work={work}
          edition={editing}
          revision={data.revision}
          libraryId={data.library_id}
          onClose={() => {
            setEditing(undefined);
            assets.reload();
          }}
          onSaved={async () => {
            assets.reload();
            await onChanged();
          }}
        />
      )}
    </WorkSection>
  );
}

export function EditionFacts({ edition: e }: { edition: WorkEditionSummary }) {
  const { t, i18n } = useTranslation();
  const facts = [
    languageNames(e.languages, i18n.language),
    e.platforms?.join(', '),
    e.edition_type && t('editionType_' + e.edition_type),
    e.origin && t('editionOrigin_' + e.origin),
    e.released_date,
    e.work_count > 1 && t('sharedEdition', { count: e.work_count }),
  ].filter(Boolean);
  return (
    <>
      {facts.map(fact => (
        <span key={String(fact)}>{fact}</span>
      ))}
      {e.vndb_id && (
        <a href={`https://vndb.org/${e.vndb_id}`} target="_blank" rel="noreferrer">
          {e.vndb_id} <ExternalLink size={11} aria-hidden="true" />
        </a>
      )}
      {e.notes && <span title={e.notes}>{e.notes}</span>}
    </>
  );
}
/** Language codes as words; anything that is not a code stays as it was written. */
export function languageNames(codes: string[], locale: string) {
  return codes
    .map(code => {
      try {
        return new Intl.DisplayNames([locale], { type: 'language' }).of(code) || code;
      } catch {
        return code;
      }
    })
    .join(', ');
}
