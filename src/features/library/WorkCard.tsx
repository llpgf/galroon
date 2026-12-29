import { Check, Copy, FolderOpen, Gift, Heart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isDesktop, type Work } from '../../core/api';
import { IconButton } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Popover, MenuItem } from '../../ui/Menu';
import { ALL_STATUSES, StatusLabel } from '../../ui/Status';
import { useTerms } from '../../ui/terms';
import { tagNames, titleFor } from './library';
import { useChoosing } from './useSelection';
import { plainDescription } from '../work/exploration';

export type WorkCardActions = {
  onOpen: (work: Work) => void;
  /** Straight to the files: the folder in the desktop app, its path in a browser. */
  onFiles?: (work: Work) => void;
  onStatus?: (work: Work, status: string) => void;
  onStudio?: (work: Work, studio: string) => void;
};
const studiosOf = (developer: string) => [
  ...new Set(
    developer
      .split(/,\s*/)
      .map(name => name.trim())
      .filter(Boolean),
  ),
];

/**
 * A work as its cover. Nothing sits on the artwork at rest: status, favourite and facts are written under it,
 * and the two things people do from a grid (get to the files, change the status) appear on hover or focus.
 */
export function WorkCard({
  work,
  safe,
  titleMode,
  detailed,
  selected,
  onSelect,
  onOpen,
  onFiles,
  onStatus,
  onStudio,
}: WorkCardActions & {
  work: Work;
  safe: boolean;
  titleMode: 'display' | 'original';
  /** The list view: one row per work with its description. */
  detailed?: boolean;
  /** Present only while choosing several works. */
  selected?: boolean;
  /** Chooses it or takes it back; with Shift everything since the last one. Without it nothing can be chosen. */
  onSelect?: (range: boolean) => void;
}) {
  const { t } = useTranslation();
  const terms = useTerms();
  const title = titleFor(work, titleMode);
  const choosing = selected !== undefined;
  const choose = useChoosing(onSelect);
  const press = (event: { shiftKey: boolean }) =>
    onSelect && (choosing || event.shiftKey) ? onSelect(event.shiftKey) : onOpen(work);
  const year = work.released?.slice(0, 4);
  return (
    <article className="work-card" data-work-id={work.id} data-selected={selected || undefined} {...choose}>
      <div className="work-card-art">
        <button
          type="button"
          className="work-card-open"
          aria-label={choosing ? t('listSelectNamed', { title }) : t('openWorkNamed', { name: title })}
          aria-pressed={choosing ? selected : undefined}
          aria-keyshortcuts={onSelect ? 'X' : undefined}
          data-choose=""
          onClick={press}
        >
          <Cover
            id={work.id}
            title={work.original_title || work.title}
            studio={work.developer}
            source={work.cover}
            hidden={safe}
          />
        </button>
        {onSelect && (
          // For the pointer. The keyboard has X, and while choosing the cover itself says all of this.
          <button
            type="button"
            tabIndex={-1}
            className="work-card-check"
            aria-hidden={choosing || undefined}
            aria-label={t('listSelectNamed', { title })}
            onClick={event => onSelect(event.shiftKey)}
          >
            {selected && <Check size={15} strokeWidth={3} />}
          </button>
        )}
        {!choosing && (onStatus || onFiles) && (
          <div className="work-card-tools">
            {onStatus && (
              <Popover
                align="start"
                label={t('status') + ': ' + t(work.status)}
                icon={<StatusLabel status={work.status} />}
                text=""
              >
                {close =>
                  ALL_STATUSES.map(status => (
                    <MenuItem
                      key={status}
                      onSelect={() => {
                        if (status !== work.status) onStatus(work, status);
                        close();
                      }}
                    >
                      <StatusLabel status={status} />
                    </MenuItem>
                  ))
                }
              </Popover>
            )}
            {onFiles && work.resources > 0 && (
              <IconButton
                label={t(isDesktop ? 'openNamedFolder' : 'copyNamedPath', { name: title })}
                onClick={() => onFiles(work)}
              >
                {isDesktop ? <FolderOpen size={17} /> : <Copy size={17} />}
              </IconButton>
            )}
          </div>
        )}
      </div>
      <div className="work-card-text">
        <h3 lang={titleLang(title)}>
          <button type="button" tabIndex={-1} onClick={press}>
            {title}
          </button>
        </h3>
        <p className="work-card-facts">
          {work.status !== 'none' && (
            <i className="status-dot" data-status={work.status} title={t(work.status)}>
              <span className="visually-hidden">{t(work.status)}</span>
            </i>
          )}
          <span className="work-card-by">
            {onStudio && work.developer ? (
              studiosOf(work.developer).map((studio, index) => (
                <span key={studio}>
                  {index > 0 && ', '}
                  <button type="button" tabIndex={-1} onClick={() => onStudio(work, studio)}>
                    {studio}
                  </button>
                </span>
              ))
            ) : (
              <span className="work-card-studio">{work.developer || t('unknownStudio')}</span>
            )}
          </span>
          {year && !detailed && <span>{year}</span>}
          {work.bonus_only && (
            <span title={t('bonusOnly')} className="work-card-mark">
              <Gift size={13} aria-label={t('bonusOnly')} />
            </span>
          )}
          {work.favorite && (
            <span title={t('favorite')} className="work-card-mark favorite">
              <Heart size={13} fill="currentColor" aria-label={t('favorite')} />
            </span>
          )}
        </p>
        {detailed && (
          <>
            <p className="work-card-description">{plainDescription(work.description || '')}</p>
            <p className="work-card-tags">{tagNames(work.tags).slice(0, 5).map(terms.tag).join(' · ')}</p>
          </>
        )}
      </div>
      {detailed && (
        <div className="work-card-side">
          <StatusLabel status={work.status} quiet />
          <span>{work.released}</span>
          {!!work.personal_rating && <strong>★ {(work.personal_rating / 10).toFixed(1)}</strong>}
        </div>
      )}
    </article>
  );
}
