import { Check, ChevronDown, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Work } from '../../core/api';
import { Cover } from '../../ui/Cover';
import { Popover } from '../../ui/Menu';
import {
  autoField,
  effectiveField,
  format,
  providerField,
  providerOrder,
  type Field,
  type MetadataDraft,
  type MetadataSnapshot,
  type PrefValue,
} from './metadataDraft';

const LINES: Partial<Record<Field, number>> = { description: 7, tags: 4, aliases: 4 };
const TEXTS: Exclude<Field, 'cover'>[] = [
  'title',
  'original_title',
  'developer',
  'released',
  'description',
  'tags',
  'aliases',
];

/** The work's fields as they will show, each with the source it follows. Typing in one makes it your own. */
export function MetadataFields({
  work,
  snapshot,
  draft,
  uploading,
  onChange,
  onUpload,
}: {
  work: Work;
  snapshot: MetadataSnapshot;
  draft: MetadataDraft;
  uploading: boolean;
  onChange: (field: Field, pref: PrefValue, text?: string) => void;
  onUpload: (file: File | undefined) => void;
}) {
  const { t } = useTranslation();
  const covers = (['auto', ...providerOrder] as const)
    .map(source => ({
      source,
      url: source === 'auto' ? autoField(snapshot, 'cover').value : providerField(snapshot, source, 'cover'),
    }))
    .filter(({ source, url }) => url || source === 'auto' || draft.prefs.cover === source);
  const cover = effectiveField(snapshot, 'cover', draft.prefs.cover, draft.manual.cover);
  return (
    <div className="metadata-form">
      <fieldset className="metadata-cover">
        <legend>{t('field_cover')}</legend>
        <Cover
          id={work.id}
          title={work.original_title || work.title}
          studio={work.developer}
          source={cover}
        />
        <div className="cover-choices">
          {covers.map(({ source, url }) => (
            <label key={source} title={url ? undefined : t('metadataNoImage')}>
              <input
                type="radio"
                name="cover-choice"
                checked={draft.prefs.cover === source}
                onChange={() => onChange('cover', source)}
              />
              {t(source === 'auto' ? 'metadataAuto' : `metadataProvider_${source}`)}
            </label>
          ))}
          <label>
            <input
              type="radio"
              name="cover-choice"
              checked={draft.prefs.cover === 'manual'}
              onChange={() => onChange('cover', 'manual')}
            />
            {t('metadataOwn')}
          </label>
        </div>
        <label className="btn btn-secondary btn-m upload" aria-disabled={uploading || undefined}>
          <Upload size={15} aria-hidden="true" />
          {t(uploading ? 'loading' : 'metadataUploadCover')}
          <input
            type="file"
            className="visually-hidden"
            accept="image/png,image/jpeg,image/webp"
            disabled={uploading}
            onChange={e => {
              onUpload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        <input
          type="text"
          aria-label={t('metadataCoverUrlPlaceholder')}
          value={draft.manual.cover}
          placeholder={t('metadataCoverUrlPlaceholder')}
          onChange={e => onChange('cover', 'manual', e.target.value)}
        />
      </fieldset>
      <div className="metadata-texts">
        {TEXTS.map(field => {
          const pref = draft.prefs[field],
            value = effectiveField(snapshot, field, pref, draft.manual[field]);
          const shared = {
            'aria-label': t('field_' + field),
            value,
            placeholder: format(work[field]) || t('unknown'),
            onChange: (e: { target: { value: string } }) => onChange(field, 'manual', e.target.value),
          };
          return (
            <div className="sourced-field" key={field}>
              <div className="sourced-head">
                <span>{t('field_' + field)}</span>
                <SourcePicker
                  field={field}
                  snapshot={snapshot}
                  draft={draft}
                  onChange={(next, text) => onChange(field, next, text)}
                />
              </div>
              {LINES[field] ? <textarea {...shared} rows={LINES[field]} /> : <input {...shared} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Says where a field's value comes from; opens to what every other source says instead. */
export function SourcePicker({
  field,
  snapshot,
  draft,
  onChange,
}: {
  field: Field;
  snapshot: MetadataSnapshot;
  draft: MetadataDraft;
  onChange: (pref: PrefValue, text?: string) => void;
}) {
  const { t } = useTranslation();
  const pref = draft.prefs[field],
    auto = autoField(snapshot, field);
  const from = (source: typeof auto.from) =>
    source === 'source' || !source ? t('metadataCatalog') : t(`metadataProvider_${source}`);
  const missing = pref !== 'auto' && pref !== 'manual' && !providerField(snapshot, pref, field);
  const label =
    pref === 'manual'
      ? t('metadataOwn')
      : pref === 'auto'
        ? t('metadataAutoFrom', { source: from(auto.from) })
        : missing
          ? t('metadataFallback', { source: from(pref), used: from(auto.from) })
          : from(pref);
  const options: { value: PrefValue; name: string; text: string }[] = [
    { value: 'auto', name: t('metadataAutoFrom', { source: from(auto.from) }), text: auto.value },
    ...providerOrder.map(source => ({
      value: source,
      name: t(`metadataProvider_${source}`),
      text: providerField(snapshot, source, field),
    })),
    { value: 'manual', name: t('metadataOwn'), text: draft.manual[field] },
  ];
  return (
    <Popover
      className="source-picker"
      label={t('metadataSourceOf', { field: t('field_' + field), source: label })}
      icon={
        <span className="source-now" data-own={pref === 'manual' || undefined}>
          {label}
        </span>
      }
      text={<ChevronDown size={13} />}
    >
      {close =>
        options.map(option => (
          <button
            key={option.value}
            type="button"
            className="source-option"
            aria-pressed={pref === option.value}
            onClick={() => {
              close();
              // Your own version starts from what is there now, unless you already wrote one.
              if (option.value === 'manual' && !draft.manual[field])
                onChange('manual', effectiveField(snapshot, field, pref, ''));
              else onChange(option.value);
            }}
          >
            <span>
              <strong>{option.name}</strong>
              <small>
                {option.text || t(option.value === 'manual' ? 'metadataOwnHint' : 'metadataNothing')}
              </small>
            </span>
            {pref === option.value && <Check size={15} aria-hidden="true" />}
          </button>
        ))
      }
    </Popover>
  );
}
