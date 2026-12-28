import { useEffect, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  Combine,
  Eye,
  EyeOff,
  Heart,
  ListPlus,
  MoreHorizontal,
  PencilLine,
  RefreshCw,
  Star,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Work } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { MenuItem, Popover } from '../../ui/Menu';
import { ALL_STATUSES, StatusLabel } from '../../ui/Status';
import { AddToList, type ListMember } from '../lists/AddToList';

/** Your own view of a work: status, favourite, rating and lists, each one press away. */
export function WorkActions({
  work,
  busy,
  canWrite,
  spoilers,
  onSpoilers,
  onUpdate,
  onRate,
  onEdit,
  onGroup,
  onRefresh,
  onRemove,
}: {
  work: Work;
  busy: boolean;
  canWrite: boolean;
  spoilers: boolean;
  onSpoilers: () => void;
  onUpdate: (patch: Partial<Pick<Work, 'status' | 'favorite'>>) => void;
  onRate: (rating: number | null) => void;
  onEdit: () => void;
  onGroup: () => void;
  onRefresh?: () => void;
  /** Missing when Core is too old for it. */
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState<ListMember[] | null>(null);
  const spoilerItem = (close: () => void) => (
    <MenuItem
      icon={spoilers ? <EyeOff size={16} /> : <Eye size={16} />}
      onSelect={() => {
        onSpoilers();
        close();
      }}
    >
      {t(spoilers ? 'noSpoilers' : 'showingSpoilers')}
    </MenuItem>
  );
  if (!canWrite)
    return (
      <div className="work-actions">
        <StatusLabel status={work.status} />
        <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />}>
          {spoilerItem}
        </Popover>
      </div>
    );
  return (
    <div className="work-actions">
      <Popover
        className="status-picker"
        align="start"
        label={t('status') + ': ' + t(work.status)}
        icon={<StatusLabel status={work.status} />}
        text={<ChevronDown size={14} />}
      >
        {close =>
          ALL_STATUSES.map(status => (
            <MenuItem
              key={status}
              disabled={busy}
              onSelect={() => {
                if (status !== work.status) onUpdate({ status });
                close();
              }}
            >
              <StatusLabel status={status} />
            </MenuItem>
          ))
        }
      </Popover>
      <RatingControl value={work.personal_rating ?? null} busy={busy} onRate={onRate} />
      <IconButton
        label={t('favorite')}
        aria-pressed={work.favorite}
        className="favorite-toggle"
        disabled={busy}
        onClick={() => onUpdate({ favorite: !work.favorite })}
      >
        <Heart size={18} fill={work.favorite ? 'currentColor' : 'none'} />
      </IconButton>
      <IconButton
        label={t('listAdd')}
        onClick={() => setAdding([{ work_key: 'local:' + work.id, title: work.title }])}
      >
        <ListPlus size={18} />
      </IconButton>
      <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />}>
        {close => (
          <>
            <MenuItem
              icon={<PencilLine size={16} />}
              onSelect={() => {
                close();
                onEdit();
              }}
            >
              {t('editMetadata')}
            </MenuItem>
            {onRefresh && (
              <MenuItem
                icon={<RefreshCw size={16} />}
                disabled={busy}
                onSelect={() => {
                  close();
                  onRefresh();
                }}
              >
                {t('refreshMetadata')}
              </MenuItem>
            )}
            <MenuItem
              icon={<Combine size={16} />}
              onSelect={() => {
                close();
                onGroup();
              }}
            >
              {t('groupingTitle')}
            </MenuItem>
            {spoilerItem(close)}
            {onRemove && (
              <>
                <hr />
                <MenuItem
                  icon={<Trash2 size={16} />}
                  danger
                  disabled={busy}
                  onSelect={() => {
                    close();
                    onRemove();
                  }}
                >
                  {t('worksRemoveTitle')}
                </MenuItem>
              </>
            )}
          </>
        )}
      </Popover>
      {adding && <AddToList members={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

/** Core stores 10–100 in steps of one; people think in 1–10, sometimes with a decimal. */
function RatingControl({
  value,
  busy,
  onRate,
}: {
  value: number | null;
  busy: boolean;
  onRate: (rating: number | null) => void;
}) {
  const { t } = useTranslation();
  const [exact, setExact] = useState('');
  useEffect(() => setExact(value === null ? '' : String(value / 10)), [value]);
  return (
    <Popover
      className="rating-picker"
      align="start"
      label={t('myRating') + ': ' + (value === null ? t('vnsUnrated') : value / 10)}
      icon={<Star size={16} fill={value === null ? 'none' : 'currentColor'} />}
      text={value === null ? t('rate') : (value / 10).toFixed(value % 10 ? 1 : 0)}
    >
      {close => {
        const save = (next: number | null) => {
          if (next !== value) onRate(next);
          close();
        };
        const submit = (event: FormEvent) => {
          event.preventDefault();
          const typed = Math.round(Number(exact) * 10);
          if (exact.trim() === '') save(null);
          else if (typed >= 10 && typed <= 100) save(typed);
        };
        return (
          <form className="rating-form" onSubmit={submit}>
            <div className="rating-scale" role="group" aria-label={t('myRating')}>
              {Array.from({ length: 10 }, (_, i) => (i + 1) * 10).map(score => (
                <button
                  key={score}
                  type="button"
                  disabled={busy}
                  aria-pressed={value !== null && score <= value}
                  onClick={() => save(score)}
                >
                  {score / 10}
                </button>
              ))}
            </div>
            <div className="row">
              <input
                type="number"
                min="1"
                max="10"
                step="0.1"
                aria-label={t('ratingExact')}
                placeholder={t('ratingExact')}
                value={exact}
                onChange={e => setExact(e.target.value)}
              />
              <Button type="submit" size="s" disabled={busy}>
                {t('save')}
              </Button>
              {value !== null && (
                <Button variant="quiet" size="s" disabled={busy} onClick={() => save(null)}>
                  {t('ratingClear')}
                </Button>
              )}
            </div>
          </form>
        );
      }}
    </Popover>
  );
}
