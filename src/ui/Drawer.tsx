import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconButton } from './Button';
import { leave } from './motion';

/**
 * A side sheet for one task. It is a modal <dialog>, so the page behind is inert, focus stays inside and returns
 * to the control that opened it. `locked` keeps it open while something can't be interrupted.
 */
export function Drawer({
  title,
  eyebrow,
  subtitle,
  wide,
  locked,
  footer,
  onClose,
  children,
}: {
  title: string;
  eyebrow?: string;
  subtitle?: ReactNode;
  wide?: boolean;
  locked?: boolean;
  footer?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    // The browser would pick the close button; a sheet that starts with a field marks it.
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog) return () => leave(dialog, document.body, 180);
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'sheet sheet-wide' : 'sheet'}
      aria-labelledby={id}
      onCancel={event => {
        event.preventDefault();
        if (!locked) onClose();
      }}
    >
      <header>
        <div>
          {eyebrow && <p className="sheet-eyebrow">{eyebrow}</p>}
          <h2 id={id}>{title}</h2>
          {subtitle && <div className="sheet-subtitle">{subtitle}</div>}
        </div>
        <IconButton label={t('close')} disabled={locked} onClick={onClose}>
          <X size={18} />
        </IconButton>
      </header>
      <div className="sheet-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  );
}
