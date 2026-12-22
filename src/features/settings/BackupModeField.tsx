import { useTranslation } from 'react-i18next';
import { Notice } from '../../ui/Feedback';
import type { BackupMode } from './backup';

/** Portable or full. A full backup carries credentials, so only the owner may choose it and it always says so. */
export function BackupModeField({
  value,
  isOwner,
  disabled,
  onChange,
}: {
  value: BackupMode;
  isOwner: boolean;
  disabled?: boolean;
  onChange: (mode: BackupMode) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <fieldset className="set-choices" disabled={disabled}>
        <legend>{t('backupMode')}</legend>
        {(['portable', 'full'] as const).map(mode => (
          <label key={mode}>
            <input
              type="radio"
              name="backup-mode"
              value={mode}
              checked={value === mode}
              disabled={mode === 'full' && !isOwner}
              onChange={() => {
                if (mode === 'full' && !isOwner) return;
                onChange(mode);
              }}
            />
            <span>
              <strong>{t('backupMode_' + mode)}</strong>
              <small>
                {t(mode === 'full' && !isOwner ? 'backupFullOwnerOnly' : 'backupModeHint_' + mode)}
              </small>
            </span>
          </label>
        ))}
      </fieldset>
      {value === 'full' && <Notice tone="warn">{t('backupFullWarning')}</Notice>}
    </>
  );
}
