import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { OrganizeStage } from '../../app/navigation';
import { useGlide } from '../../ui/motion';

export type StageTab = { value: OrganizeStage; label: string; count?: ReactNode; waiting?: boolean };

/** The way a batch moves, left to right, with how much is at each stage. */
export function StageBar({
  stages,
  value,
  onChange,
}: {
  stages: StageTab[];
  value: OrganizeStage;
  onChange: (stage: OrganizeStage) => void;
}) {
  const { t } = useTranslation();
  const bar = useGlide<HTMLDivElement>('[aria-selected="true"]', value);
  return (
    <div
      ref={bar}
      className="stage-bar"
      role="tablist"
      aria-label={t('organizeTitle')}
      onKeyDown={event => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = (stages.findIndex(s => s.value === value) + step + stages.length) % stages.length;
        onChange(stages[next].value);
        bar.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
      }}
    >
      {stages.map((stage, i) => (
        <span key={stage.value} className="stage" role="presentation">
          {i > 0 && <ChevronRight size={15} aria-hidden="true" />}
          <button
            type="button"
            role="tab"
            id={'stage-' + stage.value}
            aria-selected={stage.value === value}
            aria-controls="organize-stage"
            tabIndex={stage.value === value ? 0 : -1}
            onClick={() => onChange(stage.value)}
          >
            {stage.label}
            {stage.count !== undefined && <small data-waiting={stage.waiting}>{stage.count}</small>}
          </button>
        </span>
      ))}
    </div>
  );
}
