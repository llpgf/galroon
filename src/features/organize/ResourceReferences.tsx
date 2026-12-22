import { useCallback, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '../../app/preferences';
import { api, type Binding, type Resource } from '../../core/api';
import { coreText } from '../../core/coreText';
import { useCollectionPage } from '../../core/useCollectionPage';
import { OwnedWorksNotice, useOwnedWorks } from '../../core/useOwnedWorks';
import { Button, IconButton } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton } from '../../ui/Feedback';
import { emptyFilters } from '../library/library';
import { EditionChoice } from '../work/EditionChoice';
import { useEditionLabels } from '../work/useEditionLabels';
import { Pager } from './Pager';
import { ROLES } from './resourceKinds';

/** Which works, editions and roles a resource belongs to. One of them is where its files are filed. */
export function ResourceReferences({
  resource,
  onClose,
  onSaved,
}: {
  resource: Resource;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation(),
    { safe } = usePreferences();
  const [bindings, setBindings] = useState<Binding[]>(resource.bindings),
    [primary, setPrimary] = useState(resource.work_id || ''),
    [labels, setLabels] = useState<Record<string, string>>({}),
    [review, setReview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [query, setQuery] = useState('');
  const page = useCollectionPage(
    {
      filters: emptyFilters,
      query,
      status: 'all',
      sort: 'title',
      titleMode: 'display',
      locale: i18n.language,
    },
    0,
    12,
  );
  const works = page.data?.items || [];
  const selectedWorks = useOwnedWorks(
    bindings.map(b => b.work_id),
    true,
    true,
  );
  const selectedLabels = useEditionLabels(bindings.flatMap(b => (b.release_id ? [b.release_id] : [])));
  const receiveLabels = useCallback(
    (rows: { id: string; label: string }[]) =>
      setLabels(old => ({ ...old, ...Object.fromEntries(rows.map(r => [r.id, r.label])) })),
    [],
  );
  const change = (wid: string, patch: Partial<Binding>) =>
    setBindings(bindings.map(b => (b.work_id === wid ? { ...b, ...patch } : b)));
  const toggle = (wid: string, on: boolean) => {
    if (on) {
      setBindings([...bindings, { work_id: wid, release_id: null, role: 'unknown' }]);
      if (!primary) setPrimary(wid);
    } else {
      const next = bindings.filter(b => b.work_id !== wid);
      setBindings(next);
      if (primary === wid) setPrimary(next[0]?.work_id || '');
    }
  };
  const name = (id: string) =>
    selectedWorks.works.find(w => w.id === id)?.title || works.find(w => w.id === id)?.title || id;
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await api(`/resources/${encodeURIComponent(resource.id)}/references`, {
        revision: resource.revision,
        primary_work_id: primary || null,
        bindings,
      });
      await onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const waiting =
    selectedWorks.loading || !!selectedWorks.error || selectedLabels.loading || !!selectedLabels.error;
  const others = works.filter(w => !bindings.some(b => b.work_id === w.id));
  return (
    <Drawer
      wide
      title={t(review ? 'reviewReferences' : 'resourceReferences')}
      subtitle={<span className="mono">{resource.path}</span>}
      locked={busy}
      onClose={onClose}
      footer={
        review ? (
          <>
            <Button disabled={busy} onClick={() => setReview(false)}>
              {t('back')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void submit()}>
              {t('confirmReferences')}
            </Button>
          </>
        ) : (
          <Button variant="primary" disabled={busy || waiting} onClick={() => setReview(true)}>
            {t('reviewReferences')}
          </Button>
        )
      }
    >
      {error && <Notice tone="danger">{coreText(t, error)}</Notice>}
      {!review ? (
        <>
          <p className="hint">{t('referencesHint')}</p>
          <ul className="reference-list">
            {bindings.map(b => (
              <li key={b.work_id}>
                <header>
                  <strong>{name(b.work_id)}</strong>
                  <IconButton
                    size="s"
                    label={t('removeReference', { work: name(b.work_id) })}
                    onClick={() => toggle(b.work_id, false)}
                  >
                    <X size={15} />
                  </IconButton>
                </header>
                <div className="reference-fields">
                  <EditionChoice
                    workId={b.work_id}
                    value={b.release_id}
                    selectedLabel={b.release_id ? selectedLabels.labels[b.release_id] : undefined}
                    onChange={id => change(b.work_id, { release_id: id })}
                    onLabels={receiveLabels}
                  />
                  <label>
                    {t('resourceRole')}
                    <select
                      value={b.role}
                      onChange={e => change(b.work_id, { role: e.target.value as Binding['role'] })}
                    >
                      {ROLES.map(role => (
                        <option key={role} value={role}>
                          {t('role_' + role)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {bindings.length > 1 && (
                  <label className="choice-row">
                    <input
                      type="radio"
                      name="primaryWork"
                      checked={primary === b.work_id}
                      onChange={() => setPrimary(b.work_id)}
                    />
                    {t('physicalPrimary')}
                  </label>
                )}
              </li>
            ))}
            {!bindings.length && <li className="hint">{t('unmatched')}</li>}
          </ul>
          <OwnedWorksNotice state={selectedWorks} />
          {selectedLabels.error && (
            <Notice
              tone="danger"
              action={
                <Button size="s" onClick={selectedLabels.retry}>
                  {t('retry')}
                </Button>
              }
            >
              {selectedLabels.error}
            </Notice>
          )}
          <section className="reference-add">
            <h3>{t('addReference')}</h3>
            <span className="finder-field">
              <Search size={16} aria-hidden="true" />
              <input
                data-autofocus
                type="search"
                aria-label={t('findWorks')}
                placeholder={t('findWorks')}
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </span>
            {page.error && (
              <Notice
                tone="danger"
                action={
                  <Button size="s" onClick={page.reload}>
                    {t('retry')}
                  </Button>
                }
              >
                {page.error}
              </Notice>
            )}
            {page.loading && !page.data && <Skeleton className="skeleton-row" count={4} />}
            <ul className="finder-list">
              {others.map(w => (
                <li key={w.id}>
                  <Cover id={w.id} title={w.title} source={w.cover} hidden={safe} />
                  <span className="finder-text">
                    <strong lang={titleLang(w.title)}>{w.title}</strong>
                    <small>{[w.developer, w.released].filter(Boolean).join(' · ')}</small>
                  </span>
                  <Button
                    size="s"
                    icon={<Plus size={15} />}
                    aria-label={`${t('linkWork')}: ${w.title}`}
                    onClick={() => toggle(w.id, true)}
                  >
                    {t('linkWork')}
                  </Button>
                </li>
              ))}
            </ul>
            {page.data && !works.length && <p className="hint">{t('noResults')}</p>}
            <Pager page={page} label={t('addReference')} />
          </section>
        </>
      ) : (
        <>
          <p>{t('primaryReview', { work: primary ? name(primary) : t('unmatched') })}</p>
          {bindings.length === 0 ? (
            <Notice tone="warn">{t('removeReferencesHint')}</Notice>
          ) : (
            <ul className="group-result">
              {bindings.map(b => (
                <li key={b.work_id}>
                  <strong>{name(b.work_id)}</strong>
                  <small>
                    {b.release_id
                      ? selectedLabels.labels[b.release_id] || labels[b.release_id] || b.release_id
                      : t('noEdition')}{' '}
                    · {t('role_' + b.role)}
                  </small>
                </li>
              ))}
            </ul>
          )}
          <p className="hint">{t('referencesNoMoves')}</p>
        </>
      )}
    </Drawer>
  );
}
