import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { usePreferences } from '../../app/preferences';
import { Button } from '../../ui/Button';
import { Cover } from '../../ui/Cover';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { useReceipts, useWorksByKey } from './lists';
import { SmartRuleEditor } from './SmartRuleEditor';
import { isComplete, newDefinition, type Definition, type SmartList } from './smartLists';
import { useRuleOptions } from './useRuleOptions';
import { useRulePreview } from './useRulePreview';

const ORDERS = [
  ['smartOrderTitle', 'title', false],
  ['smartOrderTitleBack', 'title', true],
  ['smartOrderNewest', 'year', true],
  ['smartOrderOldest', 'year', false],
] as const;

/** Writes the rules of a smart list, counting what they find as they change. */
export function SmartListDrawer({
  list,
  start,
  onClose,
  onSaved,
}: {
  /** Without a list, a new one is made. */
  list?: SmartList;
  /** What a new list starts with. `dropped` names conditions of the page it comes from that rules can't say. */
  start?: { name: string; definition: Definition; dropped?: string[] };
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { generation } = useCatalog(),
    { safe } = usePreferences();
  const post = useReceipts();
  const [draft, setDraft] = useState(() => ({
    id: list?.id || crypto.randomUUID(),
    revision: list?.revision || 0,
    name: list?.name || start?.name || '',
    description: list?.description || '',
    pinned: !!list?.pinned,
    definition: structuredClone(list?.definition || start?.definition) || newDefinition(),
  }));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { definition } = draft;
  const define = (change: Partial<Definition>) =>
    setDraft(old => ({ ...old, definition: { ...old.definition, ...change } }));
  const { options, ready } = useRuleOptions(generation);
  const { preview, counting, error: previewError, retry } = useRulePreview(definition);
  const sample = preview?.sample || [];
  const { works } = useWorksByKey(
    sample.map(row => row.work_key),
    generation,
  );
  const complete = isComplete(definition.rule);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const { id, revision, name, description, pinned } = draft;
      await post(`/smart-lists/${encodeURIComponent(id)}`, {
        revision,
        edit: { action: 'save', name: name.trim(), description, pinned, definition },
      });
      onSaved(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      wide
      title={t(list ? 'smartEdit' : 'listNewSmart')}
      eyebrow={list?.name}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <p className="rule-count" role="status" data-stale={counting || undefined}>
            {!complete ? (
              t('smartIncomplete')
            ) : preview ? (
              <>
                <strong>{t('smartMatches', { count: preview.total })}</strong>
                {preview.unknown_count > 0 && ' · ' + t('smartUnknown', { count: preview.unknown_count })}
              </>
            ) : previewError ? null : (
              t('smartPreviewLoading')
            )}
          </p>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="smart-list"
            loading={busy}
            disabled={!draft.name.trim() || !complete}
          >
            {t(list ? 'save' : 'listCreate')}
          </Button>
        </>
      }
    >
      <form
        id="smart-list"
        className="list-form"
        onSubmit={e => {
          e.preventDefault();
          if (draft.name.trim() && complete) void save();
        }}
      >
        {!!start?.dropped?.length && (
          <Notice tone="warn">
            {t('filterDropped', { conditions: start.dropped.join(t('listSeparator')) })}
          </Notice>
        )}
        <fieldset disabled={busy}>
          <div className="rule-names">
            <label>
              {t('listName')}
              <input
                data-autofocus={list ? undefined : true}
                required
                maxLength={80}
                value={draft.name}
                onChange={e => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              {t('listDescription')}
              <input
                maxLength={2000}
                value={draft.description}
                onChange={e => setDraft({ ...draft, description: e.target.value })}
              />
            </label>
          </div>
          <h3>{t('smartRules')}</h3>
          <SmartRuleEditor
            rule={definition.rule}
            options={options}
            ready={ready}
            onChange={rule => define({ rule })}
          />
          <h3>{t('smartResultOptions')}</h3>
          <div className="rule-options">
            <label>
              {t('smartScope')}
              <select
                value={definition.scope}
                onChange={e => define({ scope: e.target.value as Definition['scope'] })}
              >
                <option value="collection">{t('smartCollection')}</option>
                <option value="stored_references">{t('smartReferences')}</option>
              </select>
            </label>
            <label>
              {t('smartSort')}
              <select
                value={ORDERS.findIndex(
                  ([, sort, back]) => sort === definition.sort && back === definition.descending,
                )}
                onChange={e => {
                  const [, sort, descending] = ORDERS[Number(e.target.value)];
                  define({ sort, descending });
                }}
              >
                {ORDERS.map(([label], index) => (
                  <option key={label} value={index}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={draft.pinned}
                onChange={e => setDraft({ ...draft, pinned: e.target.checked })}
              />
              {t('listPin')}
            </label>
          </div>
        </fieldset>
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
      {previewError && (
        <Notice
          tone="warn"
          action={
            <Button size="s" onClick={retry}>
              {t('retry')}
            </Button>
          }
        >
          {previewError}
        </Notice>
      )}
      {!!preview && (
        <section className="rule-preview" aria-label={t('smartPreview')} data-stale={counting || undefined}>
          <h3>{t('smartPreview')}</h3>
          {sample.length > 0 && (
            <ul>
              {sample.map(row => {
                const work = works.get(row.work_key);
                return (
                  <li key={row.work_key} title={row.title}>
                    <Cover
                      id={work?.id || row.work_key}
                      title={work?.original_title || row.title}
                      source={work?.cover}
                      hidden={safe}
                    />
                    <span>{row.title}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {!preview.total && <p className="hint">{t('smartNoMatches')}</p>}
          {preview.unknown_count > 0 && <p className="hint">{t('smartUnknownWhy')}</p>}
        </section>
      )}
    </Drawer>
  );
}
