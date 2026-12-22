import { useTranslation } from 'react-i18next';
import { usePreferences } from '../../app/preferences';
import type { Work } from '../../core/api';
import { WorkPicker } from './WorkPicker';

/** One work out of the collection, chosen by name. The choice stays named while the search moves on. */
export function ListWorkChoice({
  value,
  onChange,
  disabled,
  excludeId,
}: {
  value: Work | null;
  onChange: (work: Work | null) => void;
  disabled: boolean;
  excludeId?: string;
}) {
  const { t } = useTranslation();
  const { safe } = usePreferences();
  return (
    <section className="work-choice" aria-label={t('listChooseWork')}>
      {value && (
        <p className="work-choice-value" role="status">
          {t('listChosenWork', { title: value.title })}
        </p>
      )}
      <WorkPicker
        single
        safe={safe}
        disabled={disabled}
        excludeId={excludeId}
        picked={work => work.id === value?.id}
        onPick={work => onChange(work.id === value?.id ? null : work)}
      />
    </section>
  );
}
