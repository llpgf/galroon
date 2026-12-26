import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice, useToast } from '../../ui/Feedback';
import { numberWords } from '../activity/jobs';
import { fields, format, providerOrder, type Field, type ProviderKey } from '../work/metadataDraft';
import { SettingsGroup, SettingsRow, messageOf } from './parts';

type Defaults = Partial<Record<Field, ProviderKey>>;
type Sample = { id: string; title: string; field: Field; before: string; after: string };
type Preview = { works: number; fields: Partial<Record<Field, number>>; samples: Sample[] };

/** Core keeps lists as JSON text. */
const readable = (field: Field, value: string) => {
  if (field !== 'tags' && field !== 'aliases') return value;
  try {
    return format(JSON.parse(value)).split('\n').join(', ');
  } catch {
    return value;
  }
};
/** The editor's names for these two also say how to type them. */
const nameKey = (field: Field) =>
  field === 'tags' || field === 'aliases' ? 'metadataDefaults_' + field : 'field_' + field;
const same = (a: Defaults, b: Defaults) => fields.every(f => a[f] === b[f]);

/** Which source the collection prefers for each field. Nothing changes before its effect was shown. */
export function MetadataDefaults() {
  const { t, i18n } = useTranslation(),
    language = i18n.language,
    toast = useToast();
  const { generation, refresh } = useCatalog();
  const [saved, setSaved] = useState<Defaults | null>(null),
    [draft, setDraft] = useState<Defaults | null>(null),
    [preview, setPreview] = useState<Preview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<{ defaults: Defaults }>('/metadata/defaults')
      .then(value => active && setSaved(value.defaults))
      .catch(e => active && setError(messageOf(e)));
    return () => {
      active = false;
    };
  }, [generation]);
  const shown = draft || saved;
  const changed = !!draft && !!saved && !same(draft, saved);
  const choose = (field: Field, source: string) => {
    const next = { ...shown };
    if (source) next[field] = source as ProviderKey;
    else delete next[field];
    setDraft(next);
    setPreview(null);
    setError('');
  };
  useEffect(() => {
    if (!changed) return;
    let active = true;
    api<Preview>('/metadata/defaults/preview', { defaults: draft })
      .then(value => active && setPreview(value))
      .catch(e => active && setError(messageOf(e)));
    return () => {
      active = false;
    };
  }, [draft, changed]);
  const cancel = () => {
    setDraft(null);
    setPreview(null);
    setError('');
  };
  const apply = async () => {
    setBusy(true);
    setError('');
    try {
      const done = await api<{ defaults: Defaults; works: number }>('/metadata/defaults', {
        defaults: draft,
      });
      setSaved(done.defaults);
      cancel();
      await refresh();
      toast(
        done.works
          ? numberWords(t, 'metadataDefaultsDone', done.works, language)
          : t('metadataDefaultsSaved'),
      );
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsGroup title={t('metadataDefaults')} hint={t('metadataDefaultsHint')}>
      {error && <Notice tone="danger">{error}</Notice>}
      {shown &&
        fields.map((field, index) => (
          <SettingsRow key={field} id={index ? undefined : 'metadata-defaults'} title={t(nameKey(field))}>
            <select
              aria-label={t(nameKey(field))}
              value={shown[field] || ''}
              disabled={busy}
              onChange={e => choose(field, e.target.value)}
            >
              <option value="">{t('metadataAuto')}</option>
              {providerOrder.map(source => (
                <option key={source} value={source}>
                  {t('metadataProvider_' + source)}
                </option>
              ))}
            </select>
          </SettingsRow>
        ))}
      {changed && (
        <SettingsRow
          className="set-attention"
          title={
            preview
              ? preview.works
                ? numberWords(t, 'metadataDefaultsWorks', preview.works, language)
                : t('metadataDefaultsNone')
              : error
                ? t('metadataDefaults')
                : t('metadataDefaultsLooking')
          }
          below={
            !!preview?.samples.length && (
              <ul className="care-list care-changes" aria-label={t('metadataDefaultsExamples')}>
                {preview.samples.map(sample => (
                  <li key={sample.id}>
                    <span>
                      <strong>{sample.title}</strong>
                      <small>{t(nameKey(sample.field))}</small>
                    </span>
                    <span>
                      <del>{readable(sample.field, sample.before) || t('metadataDefaultsEmpty')}</del>
                      <ins>{readable(sample.field, sample.after)}</ins>
                    </span>
                  </li>
                ))}
              </ul>
            )
          }
        >
          <Button variant="quiet" disabled={busy} onClick={cancel}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!preview} onClick={() => void apply()}>
            {t('metadataDefaultsApply')}
          </Button>
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
