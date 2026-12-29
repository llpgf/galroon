import { useState } from 'react';
import { Copy, FolderOpen, Shuffle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isDesktop, type Work } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Ambient, Cover, titleLang } from '../../ui/Cover';
import { pass } from '../../ui/motion';
import { StatusLabel } from '../../ui/Status';
import { useTerms } from '../../ui/terms';
import { tagNames, titleFor } from '../library/library';
import { plainDescription } from '../work/exploration';

const SHOWN = 7;
/** Up to SHOWN ids in random order, taking ids that are not on screen first so a new batch looks new. */
export function randomBatch(ids: string[], current: string[]) {
  const shuffle = (list: string[]) => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return [
    ...shuffle(ids.filter(id => !current.includes(id))),
    ...shuffle(ids.filter(id => current.includes(id))),
  ].slice(0, SHOWN);
}

/**
 * One recent work, large, lit by its own cover, with the others beside it to pick from.
 * The newest additions come first; shuffling draws from everything on the recent page.
 */
export function HomeHero({
  works,
  safe,
  titleMode,
  onOpen,
  onFiles,
}: {
  works: Work[];
  safe: boolean;
  titleMode: 'display' | 'original';
  onOpen: (work: Work) => void;
  onFiles?: (work: Work) => void;
}) {
  const { t } = useTranslation();
  const terms = useTerms();
  const [batch, setBatch] = useState<string[] | null>(null),
    [chosen, setChosen] = useState<string | null>(null);
  const drawn = batch?.map(id => works.find(work => work.id === id)).filter((work): work is Work => !!work);
  const shown = drawn?.length ? drawn : works.slice(0, SHOWN);
  const work = shown.find(item => item.id === chosen) || shown[0];
  const title = titleFor(work, titleMode),
    other = titleMode === 'original' ? work.title : work.original_title;
  const facts = [work.developer, work.released, ...tagNames(work.tags).slice(0, 3).map(terms.tag)].filter(
    Boolean,
  );
  const description = plainDescription(work.description || '');
  const shuffle = () => {
    const next = randomBatch(
      works.map(item => item.id),
      shown.map(item => item.id),
    );
    pass('swap', () => {
      setBatch(next);
      setChosen(next[0]);
    });
  };
  return (
    <section className="home-hero" aria-labelledby="home-hero-title">
      <Ambient source={work.cover} hidden={safe} />
      <button
        type="button"
        className="home-hero-cover"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => onOpen(work)}
      >
        <Cover
          key={work.id}
          id={work.id}
          title={work.original_title || work.title}
          studio={work.developer}
          source={work.cover}
          hidden={safe}
        />
      </button>
      <div className="home-hero-copy" key={work.id}>
        <p className="home-hero-eyebrow">
          {t(batch ? 'homePickRandom' : 'homeRecent')}
          <StatusLabel status={work.status} quiet />
        </p>
        <h2 id="home-hero-title" lang={titleLang(title)}>
          {title}
        </h2>
        {other && other !== title && (
          <p className="home-hero-other" lang={titleLang(other)}>
            {other}
          </p>
        )}
        <p className="home-hero-facts">{facts.join(' · ')}</p>
        {description && <p className="home-hero-description">{description}</p>}
        <div className="home-hero-actions">
          <Button variant="primary" size="l" onClick={() => onOpen(work)}>
            {t('homeViewWork')}
          </Button>
          {onFiles && work.resources > 0 && (
            <Button
              size="l"
              icon={isDesktop ? <FolderOpen size={18} /> : <Copy size={18} />}
              onClick={() => onFiles(work)}
            >
              {t(isDesktop ? 'openFolder' : 'copyPath')}
            </Button>
          )}
        </div>
      </div>
      {shown.length > 1 && (
        <div className="home-hero-strip" role="group" aria-label={t('homeHeroPicker')}>
          {shown.map(item => (
            <button
              type="button"
              key={item.id}
              aria-label={titleFor(item, titleMode)}
              title={titleFor(item, titleMode)}
              aria-pressed={item.id === work.id}
              onClick={() => item.id !== work.id && pass('swap', () => setChosen(item.id), item.id)}
            >
              <Cover
                id={item.id}
                title={item.original_title || item.title}
                source={item.cover}
                hidden={safe}
              />
            </button>
          ))}
          {works.length > SHOWN && (
            <IconButton label={t('homeRandomAnother')} className="home-hero-shuffle" onClick={shuffle}>
              <Shuffle size={18} />
            </IconButton>
          )}
        </div>
      )}
    </section>
  );
}
