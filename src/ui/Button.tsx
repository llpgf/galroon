import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { LoaderCircle } from 'lucide-react';

type Common = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { ref?: Ref<HTMLButtonElement> };
export type ButtonProps = Common & {
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger' | 'link';
  size?: 's' | 'm' | 'l';
  icon?: ReactNode;
  /** Shows a spinner and blocks repeat presses while the action runs. */
  loading?: boolean;
  children: ReactNode;
};
export function Button({
  variant = 'secondary',
  size = 'm',
  icon,
  loading,
  disabled,
  children,
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`btn btn-${variant} btn-${size} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <LoaderCircle className="spin" size={16} /> : icon}
      {children}
    </button>
  );
}
/** A button that is only a picture always needs a name: it is both the accessible label and the tooltip. */
export function IconButton({
  label,
  children,
  className = '',
  size = 'm',
  ...rest
}: Common & { label: string; children: ReactNode; size?: 's' | 'm' }) {
  return (
    <button
      type="button"
      className={`btn-icon btn-icon-${size} ${className}`}
      aria-label={label}
      title={label}
      {...rest}
    >
      {children}
    </button>
  );
}
