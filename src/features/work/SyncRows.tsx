import { useState } from 'react';
import { ExternalLink, EyeOff, Eye, Link2, MoreHorizontal, RefreshCw, Unlink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, type Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { WorkSection } from './WorkSection';

type Provider = {
  key: 'vndb' | 'bangumi';
  name: string;
  /** Prefix of this account's texts and of its routes in Core. */
  texts: 'vns' | 'bgm';
  route: string;
  placeholder: string;
  read: (work: Work) => { id?: number | null; hidden?: boolean };
  page: (id: number) => string;
  /** The entry this work is already identified as, which can be synced without asking for it again. */
  known: (work: Work) => number | null;
};
const PROVIDERS: Provider[] = [
  {
    key: 'vndb',
    name: 'VNDB',
    texts: 'vns',
    route: '/vndb_sync',
    placeholder: 'https://vndb.org/v…',
    read: work => ({ id: work.vndb_sync_id, hidden: work.vndb_sync_hidden }),
    page: id => `https://vndb.org/v${id}`,
    known: work => Number(/^v(\d+)$/.exec(work.vndb_id || '')?.[1]) || null,
  },
  {
    key: 'bangumi',
    name: 'Bangumi',
    texts: 'bgm',
    route: '/bangumi',
    placeholder: 'https://bgm.tv/subject/…',
    read: work => ({ id: work.bangumi_id, hidden: work.bangumi_hidden }),
    page: id => `https://bgm.tv/subject/${id}`,
    known: () => null,
  },
];

/** The entries on VNDB and Bangumi whose status and rating follow this work. */
export function SyncSection(props: {
  work: Work;
  onChanged: () => Promise<void>;
  /** Hiding a card without files takes it out of the collection, so the page has nothing left to show. */
  onHidden: () => void;
}) {
  const { t } = useTranslation();
  return (
    <WorkSection id="work-sync" title={t('syncTitle')}>
      <ul className="link-rows">
        {PROVIDERS.map(provider => (
          <SyncRow
            key={`${provider.key}:${props.work.id}:${provider.read(props.work).id ?? ''}`}
            provider={provider}
            {...props}
          />
        ))}
      </ul>
    </WorkSection>
  );
}
function SyncRow({
  provider,
  work,
  onChanged,
  onHidden,
}: {
  provider: Provider;
  work: Work;
  onChanged: () => Promise<void>;
  onHidden: () => void;
}) {
  const { t } = useTranslation();
  const { id, hidden } = provider.read(work),
    known = id ? null : provider.known(work),
    entry = id || known;
  const text = (key: string) => t(provider.texts + key);
  const [linking, setLinking] = useState(false),
    [subject, setSubject] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function run(path: string, body: object, leaves = false) {
    setBusy(true);
    setError('');
    try {
      await api(provider.route + path, body);
      await onChanged();
      if (leaves) onHidden();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const link = (value: string) => run('/link', { work_id: work.id, revision: work.revision, subject: value });
  return (
    <li>
      <div className="link-row">
        <strong>{provider.name}</strong>
        {entry ? (
          <span className="sync-state" data-linked={(!!id && !hidden) || undefined}>
            <a href={provider.page(entry)} target="_blank" rel="noreferrer">
              {provider.key === 'vndb' ? 'v' : '#'}
              {entry} <ExternalLink size={12} aria-hidden="true" />
            </a>
            {t(!id ? 'syncIdle' : hidden ? 'syncPaused' : 'syncOn')}
          </span>
        ) : (
          <span className="sync-state">{t('syncOff')}</span>
        )}
        {id ? (
          <Popover label={t('syncOptions', { name: provider.name })} icon={<MoreHorizontal size={16} />}>
            {close => (
              <>
                {work.resources === 0 && (
                  <MenuItem
                    icon={hidden ? <Eye size={16} /> : <EyeOff size={16} />}
                    disabled={busy}
                    onSelect={() => {
                      close();
                      void run('/hide', { work_id: work.id, hidden: !hidden }, !hidden);
                    }}
                  >
                    {text(hidden ? 'Restore' : 'Hide')}
                  </MenuItem>
                )}
                <MenuItem
                  icon={<Unlink size={16} />}
                  disabled={busy}
                  danger
                  onSelect={() => {
                    close();
                    void link('');
                  }}
                >
                  {text('Unlink')}
                </MenuItem>
              </>
            )}
          </Popover>
        ) : known ? (
          <Button
            size="s"
            variant="quiet"
            icon={<RefreshCw size={14} />}
            loading={busy}
            onClick={() => void link(`v${known}`)}
          >
            {t('syncStart')}
          </Button>
        ) : (
          !linking && (
            <Button size="s" variant="quiet" icon={<Link2 size={14} />} onClick={() => setLinking(true)}>
              {t('syncLink')}
            </Button>
          )
        )}
      </div>
      {!entry && linking && (
        <form
          className="sync-link"
          onSubmit={e => {
            e.preventDefault();
            void link(subject);
          }}
        >
          <input
            autoFocus
            aria-label={text('Subject')}
            value={subject}
            onChange={e => setSubject(e.target.value)}
            placeholder={provider.placeholder}
            disabled={busy}
          />
          <Button type="submit" loading={busy} disabled={!subject.trim()}>
            {t('syncLink')}
          </Button>
          <Button variant="quiet" disabled={busy} onClick={() => setLinking(false)}>
            {t('cancel')}
          </Button>
          <p className="hint">{text('LinkHint')}</p>
        </form>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </li>
  );
}
