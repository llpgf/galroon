import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, readApi } from '../../core/api';
import { Button } from '../../ui/Button';
import { useNames } from '../../ui/display';
import { Drawer } from '../../ui/Drawer';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import type { Artwork } from '../work/exploration';
import type { FavouriteKind } from '../favourites/favourites';
import { SettingsRow, Switch, messageOf, when } from './parts';

type Entity = { id: string; kind: FavouriteKind; name: string; original?: string | null };
/** A favourite there that VNDB has no entry for, so there is nothing here to put a heart on. */
export type BangumiOnly = { kind: FavouriteKind; name: string; page: string; image?: Artwork | null };
type Action = 'add_there' | 'add_here' | 'remove_there' | 'remove_here';
export type FavouriteSyncState = {
  connected: boolean;
  enabled: boolean;
  confirmed?: boolean;
  fetched?: number | null;
  /** How many still have to be looked up on the other side. */
  comparing?: number;
  /** How many agreed changes are being made. */
  making?: number;
  /** How many changes wait because so many at once need a yes. */
  held?: number;
  changes?: { entity: Entity; action: Action; skipped: boolean; page: string }[];
  fingerprint?: string;
  alone?: { here: Entity[]; there: BangumiOnly[] };
  error?: string;
};
const PATH = '/bangumi/favourites';
const ACTIONS: Action[] = ['add_there', 'add_here', 'remove_there', 'remove_here'];

/** How the sync stands and what can be done about it, for as long as `active`. */
export function useFavouriteSync(active = true) {
  const { t } = useTranslation();
  const [state, setState] = useState<FavouriteSyncState | null>(null),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [unread, setUnread] = useState(''),
    [reviewing, setReviewing] = useState(false);
  const read = useCallback(async (signal: AbortSignal) => {
    try {
      const next = await readApi<FavouriteSyncState>(PATH, signal);
      if (signal.aborted) return;
      setState(next);
      setUnread('');
    } catch (e) {
      if (!signal.aborted) setUnread(messageOf(e));
    }
  }, []);
  const working = !!state?.enabled && (!!state.comparing || !!state.making);
  // What Core does by itself shows up here while it is at it, and now and then once it rests.
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void read(controller.signal);
    const timer = setInterval(() => void read(controller.signal), working ? 2000 : 20_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [active, read, working]);
  async function run(action: string, body: unknown = {}) {
    setBusy(action);
    setError('');
    try {
      setState(await api<FavouriteSyncState>(`${PATH}/${action}`, body));
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy('');
    }
  }
  const wanted = state?.changes?.filter(change => !change.skipped).length || 0,
    alone = (state?.alone?.here.length || 0) + (state?.alone?.there.length || 0);
  const asks = !!state?.enabled && !state.comparing && (!state.confirmed || !!state.held);
  const problem = error || unread || state?.error || '';
  const title = !state?.enabled
    ? ''
    : state.comparing
      ? t('favSyncComparing')
      : !state.confirmed
        ? t('favSyncReady', { count: wanted })
        : state.held
          ? t('favSyncHeld', { count: state.held })
          : state.making
            ? t('favSyncMaking', { count: state.making })
            : t('favSyncOn');
  const detail = !state?.enabled
    ? ''
    : state.comparing
      ? state.fetched
        ? t('favSyncLeft', { count: state.comparing })
        : t('favSyncReading')
      : [
          state.fetched && t('favSyncChecked', { time: when(state.fetched) }),
          alone > 0 && t('favSyncAlone', { count: alone }),
        ]
          .filter(Boolean)
          .join(' · ');
  return {
    state,
    busy,
    run,
    /** What went wrong, here or in Core. */
    problem,
    /** Nothing goes on until the user has looked through what would change. */
    asks,
    title,
    detail,
    reviewing,
    review: () => setReviewing(true),
    sheet: state && reviewing && (
      <FavouriteReview
        state={state}
        busy={busy}
        error={problem}
        run={run}
        onClose={() => {
          setReviewing(false);
          setError('');
        }}
      />
    ),
  };
}

/** Favourite characters, people and companies, kept the same on Bangumi. Off until asked for: the lists there are public. */
export function FavouriteSync() {
  const { t } = useTranslation();
  const { state, busy, run, problem, asks, title, detail, reviewing, review, sheet } = useFavouriteSync();
  if (!state) return problem ? null : <Skeleton className="set-row-skeleton" />;
  return (
    <>
      <SettingsRow
        id="favourite-sync"
        title={t('favSync')}
        hint={t('favSyncHint')}
        below={!reviewing && problem && <Notice tone="danger">{problem}</Notice>}
      >
        <Switch
          aria-label={t('favSync')}
          disabled={!!busy}
          checked={state.enabled}
          onChange={enabled => void run('settings', { enabled })}
        />
      </SettingsRow>
      {state.enabled && (
        <SettingsRow
          className={asks ? 'set-attention' : ''}
          title={title}
          hint={<span role="status">{detail}</span>}
        >
          <Button disabled={!state.fetched} onClick={review}>
            {t(asks ? 'syncReview' : 'favSyncShow')}
          </Button>
        </SettingsRow>
      )}
      {sheet}
    </>
  );
}

function FavouriteReview({
  state,
  busy,
  error,
  run,
  onClose,
}: {
  state: FavouriteSyncState;
  busy: string;
  error: string;
  run: (action: string, body?: unknown) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation(),
    names = useNames();
  const changes = state.changes || [],
    { here, there } = state.alone || { here: [], there: [] };
  const wanted = changes.filter(change => !change.skipped).length,
    asks = !state.confirmed || !!state.held;
  const nameOf = (entity: Entity) =>
    names.name({ name: entity.name, original: entity.original || undefined });
  const confirm = async () => {
    if (await run('confirm', { fingerprint: state.fingerprint })) onClose();
  };
  return (
    <Drawer
      wide
      title={t('favSyncTitle')}
      subtitle={changes.length ? t('syncReviewCount', { count: changes.length }) : undefined}
      onClose={onClose}
      footer={
        <>
          <Button
            variant="quiet"
            className="fav-again"
            disabled={!!busy || !!state.comparing}
            onClick={() => void run('check')}
          >
            {t('favSyncAgain')}
          </Button>
          {asks && (
            <Button
              variant="primary"
              loading={busy === 'confirm'}
              disabled={!!busy || !!state.comparing}
              onClick={() => void confirm()}
            >
              {t(wanted ? 'bgmApply' : 'favSyncStart', { count: wanted })}
            </Button>
          )}
        </>
      }
    >
      {error && <Notice tone="danger">{error}</Notice>}
      {state.comparing ? (
        <p className="hint" role="status">
          {t('favSyncComparing')} {state.fetched && t('favSyncLeft', { count: state.comparing })}
        </p>
      ) : (
        asks && <p className="hint">{t(state.confirmed ? 'favSyncHeldHint' : 'favSyncFirstHint')}</p>
      )}
      {!changes.length && !here.length && !there.length && !state.comparing && (
        <EmptyState compact title={t('bgmNoChanges')} />
      )}
      <div className="fav-sync">
        {ACTIONS.map(action => {
          const rows = changes.filter(change => change.action === action);
          return (
            rows.length > 0 && (
              <Group key={action} title={t('favSync_' + action)} count={rows.length}>
                {rows.map(({ entity, page, skipped }) => (
                  <li key={entity.id} data-skipped={skipped || undefined}>
                    <Named kind={entity.kind} name={nameOf(entity)}>
                      <Page href={`https://vndb.org/${entity.id}`}>VNDB</Page>
                      <Page href={page}>Bangumi</Page>
                    </Named>
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        aria-label={t('favSyncInclude', { name: nameOf(entity) })}
                        checked={!skipped}
                        disabled={!!busy}
                        onChange={e => void run('skip', { entity_id: entity.id, skipped: !e.target.checked })}
                      />
                      {t('favSyncThis')}
                    </label>
                  </li>
                ))}
              </Group>
            )
          );
        })}
        {here.length > 0 && (
          <Group title={t('favSyncAloneHere')} count={here.length} hint={t('favSyncAloneHereHint')}>
            {here.map(entity => (
              <li key={entity.id}>
                <Named kind={entity.kind} name={nameOf(entity)}>
                  <Page href={`https://vndb.org/${entity.id}`}>VNDB</Page>
                </Named>
                <Pair
                  label={t('favSyncPairBangumi', { name: nameOf(entity) })}
                  placeholder={`https://bgm.tv/${entity.kind === 'character' ? 'character' : 'person'}/…`}
                  disabled={!!busy}
                  onPair={bangumi => run('link', { vndb: entity.id, bangumi })}
                />
              </li>
            ))}
          </Group>
        )}
        {there.length > 0 && (
          <Group title={t('favSyncAloneThere')} count={there.length} hint={t('favSyncAloneThereHint')}>
            {there.map(entry => (
              <li key={entry.page}>
                <Named kind={entry.kind} name={entry.name}>
                  <Page href={entry.page}>Bangumi</Page>
                </Named>
                <Pair
                  label={t('favSyncPairVndb', { name: entry.name })}
                  placeholder={`https://vndb.org/${{ character: 'c', person: 's', company: 'p' }[entry.kind]}…`}
                  disabled={!!busy}
                  onPair={vndb => run('link', { vndb, bangumi: entry.page })}
                />
              </li>
            ))}
          </Group>
        )}
      </div>
    </Drawer>
  );
}

const PAGE = 50;
function Group({
  title,
  count,
  hint,
  children,
}: {
  title: string;
  count: number;
  hint?: string;
  children: ReactNode[];
}) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(PAGE);
  return (
    <section aria-label={title}>
      <h3>
        {title} <small>{count}</small>
      </h3>
      {hint && <p className="hint">{hint}</p>}
      <ul>{children.slice(0, limit)}</ul>
      {children.length > limit && (
        <Button size="s" onClick={() => setLimit(limit + PAGE)}>
          {t('bgmShowMore')}
        </Button>
      )}
    </section>
  );
}
function Named({ kind, name, children }: { kind: FavouriteKind; name: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="fav-name">
      <strong title={name}>{name}</strong>
      <small>
        {t('profile_' + kind)}
        {children}
      </small>
    </div>
  );
}
const Page = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children} <ExternalLink size={11} aria-hidden="true" />
  </a>
);
function Pair({
  label,
  placeholder,
  disabled,
  onPair,
}: {
  label: string;
  placeholder: string;
  disabled: boolean;
  onPair: (address: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [address, setAddress] = useState('');
  return (
    <form
      className="fav-pair"
      onSubmit={e => {
        e.preventDefault();
        void onPair(address.trim());
      }}
    >
      <input
        aria-label={label}
        placeholder={placeholder}
        value={address}
        spellCheck={false}
        onChange={e => setAddress(e.target.value)}
      />
      <Button type="submit" size="s" disabled={disabled || !address.trim()}>
        {t('favSyncPair')}
      </Button>
    </form>
  );
}
