import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Ellipsis } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { leave } from '../ui/motion';

/** The last place in a phone's navigation bar: everything that has none of its own there, in a sheet from below. */
export function MoreButton({
  current,
  waiting,
  open,
  onOpen,
}: {
  /** The page being looked at is one of those in the sheet. */
  current: boolean;
  /** Something in there wants attention. */
  waiting: boolean;
  open: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="nav-item"
      aria-current={current || undefined}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onOpen}
    >
      <Ellipsis size={18} aria-hidden="true" />
      <span>{t('navMore')}</span>
      {waiting && <i className="nav-dot" aria-hidden="true" />}
    </button>
  );
}

export function MoreSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    return () => {
      // Going to another page takes the sheet along (motion.css).
      if (!document.documentElement.dataset.passage) leave(dialog, document.body, 180);
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="more-sheet"
      aria-labelledby={id}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      // The dialog itself has no padding: a press that lands on it came from the shade around the sheet.
      onClick={event => event.target === event.currentTarget && onClose()}
    >
      <div>
        <h2 id={id} className="visually-hidden">
          {t('navMore')}
        </h2>
        {children}
      </div>
    </dialog>
  );
}
