import { useId } from 'react';
import { FolderOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { folder, isLocalDesktop } from '../../core/api';
import { Button } from '../../ui/Button';
import { messageOf } from './parts';

/** A folder on the Core computer. Only a desktop on that same computer can offer its folder picker. */
export function FolderField({
  label,
  hint,
  value,
  placeholder,
  disabled,
  onChange,
  onError,
}: {
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  disabled?: boolean;
  onChange: (path: string) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="set-folder">
      <label>
        {label}
        <input
          className="mono"
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          spellCheck={false}
          aria-describedby={hint ? id : undefined}
          onChange={e => onChange(e.target.value)}
        />
      </label>
      {isLocalDesktop() && (
        <Button
          icon={<FolderOpen size={16} />}
          disabled={disabled}
          onClick={() =>
            void folder().then(
              path => path && onChange(path),
              e => onError(messageOf(e)),
            )
          }
        >
          {t('browse')}
        </Button>
      )}
      {hint && <small id={id}>{hint}</small>}
    </div>
  );
}
