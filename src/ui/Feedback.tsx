import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, CircleAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconButton } from './Button';

/** What a page shows when there is nothing: what this place is for, and the one thing to do next. */
export function EmptyState({
  icon,
  title,
  children,
  action,
  compact,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={compact ? 'empty-state compact' : 'empty-state'}>
      {icon && <span className="empty-icon">{icon}</span>}
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
/** A quiet shape in place of content that is on its way. It fades in late, so fast reads never flash it. */
export function Skeleton({ className = '', count = 1 }: { className?: string; count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={'skeleton ' + className} aria-hidden="true" />
      ))}
    </>
  );
}
export function Notice({
  tone = 'info',
  children,
  action,
}: {
  tone?: 'info' | 'warn' | 'danger';
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={'notice notice-' + tone} role={tone === 'danger' ? 'alert' : 'status'}>
      {tone !== 'info' && <CircleAlert size={16} aria-hidden="true" />}
      <div>{children}</div>
      {action}
    </div>
  );
}

/** One thing that can still be done about it, such as taking it back. */
export type ToastAction = { label: string; run: () => void };
type Toast = { id: number; text: string; action?: ToastAction };
const ToastContext = createContext<(text: string, action?: ToastAction) => void>(() => {});
/** Confirms something that worked. Failures are never toasts: they stay on the page until dealt with. */
export const useToast = () => useContext(ToastContext);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const drop = useCallback((id: number) => setToasts(list => list.filter(toast => toast.id !== id)), []);
  const show = useCallback((text: string, action?: ToastAction) => {
    const id = next.current++;
    setToasts(list => [...list.slice(-2), { id, text, action }]);
  }, []);
  // The button is at the end of the page and soon gone; the keyboard has the usual key for it.
  const latest = toasts.filter(toast => toast.action).at(-1);
  useEffect(() => {
    if (!latest) return;
    const key = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'z' || !(event.ctrlKey || event.metaKey) || event.shiftKey) return;
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
      // In a field it takes back what was typed.
      if (event.target instanceof Element && event.target.matches('input, select, textarea')) return;
      event.preventDefault();
      drop(latest.id);
      latest.action?.run();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [latest, drop]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status">
        {toasts.map(toast => (
          <ToastRow key={toast.id} toast={toast} onDrop={drop} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}
const TOAST_MS = 3200,
  ACTION_MS = 10000;
/** It goes by itself, but never from under a pointer or the keyboard. */
function ToastRow({ toast, onDrop }: { toast: Toast; onDrop: (id: number) => void }) {
  const { t } = useTranslation();
  const [held, setHeld] = useState(false);
  const { id, text, action } = toast;
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => onDrop(id), action ? ACTION_MS : TOAST_MS);
    return () => clearTimeout(timer);
  }, [held, id, action, onDrop]);
  return (
    <div
      className="toast"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <Check size={16} aria-hidden="true" />
      <span>{text}</span>
      {action && (
        <button
          type="button"
          className="toast-action"
          aria-keyshortcuts="Control+Z Meta+Z"
          onClick={() => {
            onDrop(id);
            action.run();
          }}
        >
          {action.label}
        </button>
      )}
      <IconButton size="s" label={t('close')} onClick={() => onDrop(id)}>
        <X size={14} />
      </IconButton>
    </div>
  );
}
