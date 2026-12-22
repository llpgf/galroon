import type { ReactNode } from 'react';
import { Glide } from './motion';

/** One choice out of a few, all visible. Arrow keys move the choice, as in a native radio group. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className = '',
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      className={'segmented ' + className}
      role="radiogroup"
      aria-label={label}
      onKeyDown={event => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const index = options.findIndex(o => o.value === value);
        const next = (index + step + options.length) % options.length;
        onChange(options[next].value);
        (event.currentTarget.children[next] as HTMLElement | undefined)?.focus();
      }}
    >
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          aria-label={option.title}
          title={option.title}
          tabIndex={option.value === value ? 0 : -1}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
      <Glide chosen='[aria-checked="true"]' value={value} />
    </div>
  );
}
