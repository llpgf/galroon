import i18n from 'i18next';
import { useState, type ChangeEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';

/** A headed block of rows on one surface. */
export function SettingsGroup({
  title,
  hint,
  actions,
  className = '',
  children,
}: {
  title?: string;
  hint?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={'set-group ' + className} aria-label={title}>
      {title && (
        <header>
          <h2>{title}</h2>
          {actions}
        </header>
      )}
      {hint && <p className="hint">{hint}</p>}
      <div className="set-rows">{children}</div>
    </section>
  );
}

/** One setting: its name, at most one line of help, and its control on the right. `id` lets settings search find it. */
export function SettingsRow({
  id,
  title,
  hint,
  below,
  className = '',
  children,
}: {
  id?: string;
  title: ReactNode;
  hint?: ReactNode;
  /** Sits under the row at full width: a confirmation, an error, progress. */
  below?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={'set-row ' + className} id={id && 'setting-' + id}>
      <div className="set-text">
        <strong>{title}</strong>
        {hint && <div className="set-hint">{hint}</div>}
      </div>
      {children && <div className="set-control">{children}</div>}
      {below && <div className="set-below">{below}</div>}
    </div>
  );
}

export function Switch({
  onChange,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & { onChange: (on: boolean) => void }) {
  return (
    <input
      {...rest}
      type="checkbox"
      role="switch"
      className="switch"
      onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.checked)}
    />
  );
}

/** Asks once more, in place, before something that can't be taken back. */
export function Confirm({
  question,
  action,
  danger = true,
  busy,
  onConfirm,
  onCancel,
}: {
  question: string;
  action: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="set-confirm" role="group" aria-label={question}>
      <span>{question}</span>
      <Button variant="quiet" autoFocus disabled={busy} onClick={onCancel}>
        {t('cancel')}
      </Button>
      <Button variant={danger ? 'danger' : 'secondary'} loading={busy} onClick={onConfirm}>
        {action}
      </Button>
    </div>
  );
}

export function CopyButton({
  text,
  label,
  onError,
}: {
  text: string;
  label?: string;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      icon={copied ? <Check size={15} /> : <Copy size={15} />}
      onClick={async () => {
        try {
          if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
          await navigator.clipboard.writeText(text);
          setCopied(true);
        } catch {
          onError(t('copyFailed'));
        }
      }}
    >
      {copied ? t('copied') : label || t('copy')}
    </Button>
  );
}

/** Label and value pairs. Empty values are left out. */
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="set-facts">
      {items
        .filter(([, value]) => value !== null && value !== undefined && value !== '')
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

export const when = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' });
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
