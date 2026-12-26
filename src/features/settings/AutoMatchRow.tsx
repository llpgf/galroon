import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api } from '../../core/api';
import { Notice } from '../../ui/Feedback';
import { SettingsRow, Switch, messageOf } from './parts';

/** Whether Core matches new files by itself. It belongs to the collection, so every device sees the same choice. */
export function AutoMatchRow() {
  const { t } = useTranslation();
  const { generation, refresh } = useCatalog();
  const [on, setOn] = useState<boolean | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<{ enabled: boolean }>('/matching')
      .then(status => {
        if (!active) return;
        setOn(status.enabled);
        setError('');
      })
      .catch(e => active && setError(messageOf(e)));
    return () => {
      active = false;
    };
  }, [generation]);
  const change = async (enabled: boolean) => {
    setBusy(true);
    setError('');
    try {
      setOn((await api<{ enabled: boolean }>('/matching', { enabled })).enabled);
      await refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsRow
      id="auto-match"
      title={t('autoMatch')}
      hint={t(on === false ? 'autoMatchOffHint' : 'autoMatchHint')}
      below={error && <Notice tone="danger">{error}</Notice>}
    >
      <Switch
        aria-label={t('autoMatch')}
        checked={on ?? true}
        disabled={on === null || busy}
        onChange={enabled => void change(enabled)}
      />
    </SettingsRow>
  );
}
