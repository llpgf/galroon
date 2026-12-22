import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type CollectionContext } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice, useToast } from '../../ui/Feedback';
import { SettingsGroup, SettingsRow, messageOf } from './parts';

export function CollectionPanel({
  context,
  onChanged,
}: {
  context: CollectionContext;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [name, setName] = useState(context.library.name),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const changed = !!name.trim() && name.trim() !== context.library.name;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/context', { revision: context.library.revision, name });
      await onChanged();
      toast(t('collectionNameSaved'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsGroup title={t('collectionContext')}>
      <SettingsRow
        id="name"
        title={t('collectionName')}
        hint={context.capabilities.edit_catalog ? t('collectionNameHint') : undefined}
        below={error && <Notice tone="danger">{error}</Notice>}
      >
        {context.capabilities.edit_catalog ? (
          <form className="set-inline" onSubmit={e => void save(e)}>
            <input
              aria-label={t('collectionName')}
              value={name}
              maxLength={80}
              onChange={e => setName(e.target.value)}
            />
            {changed && (
              <Button type="submit" variant="primary" loading={busy}>
                {t('save')}
              </Button>
            )}
          </form>
        ) : (
          <span>{context.library.name}</span>
        )}
      </SettingsRow>
    </SettingsGroup>
  );
}
