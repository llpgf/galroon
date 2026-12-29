import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { IconButton } from './Button';
import { leave } from './motion';

/** A button that opens a small panel. Closes on Escape, on an outside press, and after a menu action. */
export function Popover({
  label,
  icon,
  text,
  badge,
  align = 'end',
  floating,
  disabled,
  shortcut,
  children,
  className = '',
}: {
  label: string;
  icon: ReactNode;
  /** Visible text beside the icon; without it the button is icon-only. */
  text?: ReactNode;
  badge?: number;
  align?: 'start' | 'end';
  /** For a button inside something that scrolls and would cut the panel off: it is placed on the window instead. */
  floating?: boolean;
  disabled?: boolean;
  /** The key that opens it, for those who can't see a hint. */
  shortcut?: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    id = useId();
  useLayoutEffect(() => {
    if (!open) return;
    if (floating && root.current) {
      // Kept on the anchor, so the copy that fades out on closing stands in the same place.
      const box = root.current.getBoundingClientRect();
      root.current.style.setProperty('--float-x', `${box.left}px`);
      root.current.style.setProperty('--float-y', `${box.bottom + 6}px`);
    }
    root.current?.querySelector(':scope > [data-leaving]')?.remove();
    const panel = root.current?.querySelector<HTMLElement>(':scope > .popover');
    const anchor = root.current;
    // Beside the edge of a narrow window, or with long words, it moves in as far as it must.
    if (panel && anchor) {
      const left = floating ? panel.offsetLeft : anchor.getBoundingClientRect().left + panel.offsetLeft,
        most = document.documentElement.clientWidth - panel.offsetWidth - 8;
      const move = Math.round(Math.max(8, Math.min(left, most)) - left);
      if (move) panel.style.translate = `${move}px 0`;
    }
    return () => {
      if (panel) leave(panel, anchor, 110);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const press = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      root.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', press);
    document.addEventListener('keydown', key, true);
    if (floating) window.addEventListener('resize', close);
    root.current
      ?.querySelector<HTMLElement>('.popover [data-autofocus], .popover button, .popover input')
      ?.focus();
    // A sheet scrolls by itself and would cut off a panel opened near its lower edge.
    if (root.current?.closest('.sheet-body'))
      root.current.querySelector('.popover')?.scrollIntoView({ block: 'nearest' });
    return () => {
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('keydown', key, true);
      if (floating) window.removeEventListener('resize', close);
    };
  }, [open]);
  const trigger = { 'aria-expanded': open, 'aria-controls': id, onClick: () => setOpen(!open) };
  const close = () => setOpen(false);
  return (
    <div className={'popover-anchor ' + className} ref={root}>
      {text === undefined ? (
        <IconButton label={label} {...trigger}>
          {icon}
        </IconButton>
      ) : (
        <button
          type="button"
          className="btn btn-secondary btn-m"
          aria-label={label}
          disabled={disabled}
          aria-keyshortcuts={shortcut}
          {...trigger}
        >
          {icon}
          {text}
          {!!badge && <span className="count-badge">{badge}</span>}
        </button>
      )}
      {open && (
        <div id={id} className={`popover popover-${floating ? 'floating' : align}`}>
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  );
}
export function MenuItem({
  icon,
  children,
  onSelect,
  disabled,
  danger,
  checked,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Turns the item into a switch that shows its state. */
  checked?: boolean;
}) {
  return (
    <button
      type="button"
      className={danger ? 'menu-item danger' : 'menu-item'}
      disabled={disabled}
      aria-pressed={checked}
      onClick={onSelect}
    >
      {icon}
      <span>{children}</span>
      {checked && <Check className="menu-check" size={15} aria-hidden="true" />}
    </button>
  );
}
