import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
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

type Toast = { id: number; text: string };
const ToastContext = createContext<(text: string) => void>(() => {});
/** Confirms something that worked. Failures are never toasts: they stay on the page until dealt with. */
export const useToast = () => useContext(ToastContext);
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const drop = (id: number) => setToasts(list => list.filter(toast => toast.id !== id));
  const show = useCallback((text: string) => {
    const id = next.current++;
    setToasts(list => [...list.slice(-2), { id, text }]);
    setTimeout(() => setToasts(list => list.filter(toast => toast.id !== id)), 3200);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status">
        {toasts.map(toast => (
          <div className="toast" key={toast.id}>
            <Check size={16} aria-hidden="true" />
            <span>{toast.text}</span>
            <IconButton size="s" label={t('close')} onClick={() => drop(toast.id)}>
              <X size={14} />
            </IconButton>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
