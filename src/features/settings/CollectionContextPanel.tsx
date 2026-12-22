import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type CollectionContext } from '../../core/api';
export function CollectionContextPanel({
  context,
  onChanged,
}: {
  context: CollectionContext;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(context.library.name),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <section className="section collection-context">
      <h2>{t('collectionContext')}</h2>
      {context.capabilities.edit_catalog && (
        <form
          onSubmit={e => {
            e.preventDefault();
            setBusy(true);
            setError('');
            void api('/context', { revision: context.library.revision, name })
              .then(onChanged)
              .catch(e => setError(e.message))
              .finally(() => setBusy(false));
          }}
        >
          <label>
            {t('collectionName')}
            <input value={name} maxLength={80} onChange={e => setName(e.target.value)} />
          </label>
          <button disabled={busy || !name.trim() || name.trim() === context.library.name}>
            {t('saveCollectionName')}
          </button>
        </form>
      )}
      {!context.capabilities.edit_catalog && <p>{context.library.name}</p>}
      <p className="settings-core-summary">
        {t('coreComputer')}: <strong>{context.core.device.name}</strong> · {context.core.device.platform}
      </p>
      <details className="connection-details">
        <summary>{t('connectionDetails')}</summary>
        <dl className="context-facts">
          <div>
            <dt>{t('collectionId')}</dt>
            <dd>{context.library.id}</dd>
          </div>
          <div>
            <dt>{t('coreComputer')}</dt>
            <dd>
              {context.core.device.name} · {context.core.device.platform}
            </dd>
          </div>
          <div>
            <dt>{t('deviceId')}</dt>
            <dd>{context.core.device.id}</dd>
          </div>
          <div>
            <dt>{t('coreConnection')}</dt>
            <dd>
              {t('localComputerConnection')} · {context.core.version}
            </dd>
          </div>
          <div>
            <dt>{t('supportedApi')}</dt>
            <dd>
              {context.api.min}–{context.api.max}
            </dd>
          </div>
        </dl>
        <p>{t('contextSourceHint')}</p>
        <p>{t('contextProviderHint')}</p>
        <p>{t('contextTaskHint', { device: context.core.device.name })}</p>
      </details>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </section>
  );
}
