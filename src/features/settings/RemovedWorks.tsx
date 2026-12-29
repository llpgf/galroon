import { useCallback, useEffect, useState } from 'react';
import { Trash2, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { api } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Notice } from '../../ui/Feedback';
import { dayName } from '../library/groups';
import { useRestoreWorks } from '../library/useRemoveWorks';
import { Confirm, SettingsGroup, SettingsRow, messageOf } from './parts';

type RemovedWork = { id: string; title: string; original_title: string; cover: string; removed: number };
const FIRST = 20;

/** Works without files, and the ones that were taken out of the collection. Each of those can still come back. */
export function RemovedWorks() {
  const { t, i18n } = useTranslation();
  const { generation } = useCatalog(),
    { openLibrary } = useNavigation(),
    { safe } = usePreferences(),
    restore = useRestoreWorks();
  const [items, setItems] = useState<RemovedWork[]>([]),
    [all, setAll] = useState(false),
    [asking, setAsking] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const read = useCallback(
    () => api<{ items: RemovedWork[] }>('/works/removed').then(({ items }) => items),
    [],
  );
  useEffect(() => {
    let active = true;
    read().then(
      found => active && setItems(found),
      e => active && setError(messageOf(e)),
    );
    return () => {
      active = false;
    };
  }, [read, generation]);
  const act = async (change: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await change();
      setItems(await read());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
      setAsking(null);
    }
  };
  return (
    <SettingsGroup title={t('removedTitle')} hint={t('removedHint')} className="care">
      {error && <Notice tone="danger">{error}</Notice>}
      <SettingsRow id="empty-works" title={t('emptyWorks')} hint={t('emptyWorksHint')}>
        <Button onClick={() => openLibrary('all', { availability: 'no_resources' })}>
          {t('emptyWorksShow')}
        </Button>
      </SettingsRow>
      <SettingsRow
        id="removed"
        title={items.length ? t('removedCount', { count: items.length }) : t('removedNone')}
        below={
          !!items.length && (
            <>
              <ul className="removed-works" aria-label={t('removedTitle')}>
                {items.slice(0, all ? undefined : FIRST).map(work => (
                  <li key={work.id}>
                    <Cover
                      still
                      id={work.id}
                      title={work.original_title || work.title}
                      source={work.cover}
                      hidden={safe}
                    />
                    <span>
                      <strong lang={titleLang(work.title)}>{work.title}</strong>
                      <small>{t('removedOn', { date: dayName(work.removed, i18n.language) })}</small>
                    </span>
                    {asking === work.id ? (
                      <Confirm
                        question={t('removedForgetAsk')}
                        action={t('removedForget')}
                        busy={busy}
                        onConfirm={() => void act(() => api('/works/removed/forget', { ids: [work.id] }))}
                        onCancel={() => setAsking(null)}
                      />
                    ) : (
                      <>
                        <Button
                          size="s"
                          icon={<Undo2 size={15} />}
                          disabled={busy}
                          onClick={() => void act(() => restore([work.id]))}
                        >
                          {t('restore')}
                        </Button>
                        <IconButton
                          size="s"
                          label={t('removedForgetNamed', { name: work.title })}
                          disabled={busy}
                          onClick={() => setAsking(work.id)}
                        >
                          <Trash2 size={15} />
                        </IconButton>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {!all && items.length > FIRST && (
                <Button variant="quiet" onClick={() => setAll(true)}>
                  {t('removedAll', { count: items.length })}
                </Button>
              )}
            </>
          )
        }
      />
    </SettingsGroup>
  );
}
