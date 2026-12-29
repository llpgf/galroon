import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useArtworkState } from '../core/useArtwork';
import { useTranslation } from 'react-i18next';
import { useVisibility } from './display';
import { imageAllowed, type Artwork } from '../features/work/exploration';
import { fitPicture } from './picture';

/** Small, stable hash: a work keeps the same drawn cover everywhere and across sessions. */
function hash(text: string) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  return h >>> 0;
}
const HUES = [208, 232, 262, 292, 330, 352, 18, 36, 158, 184];
/** Kana or a CJK title is Japanese here; naming the language picks Japanese glyph shapes over Chinese ones. */
export const titleLang = (title: string) => (/[\u3040-\u30ff]/.test(title) ? 'ja' : undefined);

/** A typeset cover for a work without artwork: its title on a quiet two-tone ground with one large shape. */
export function DrawnCover({ id, title, studio }: { id: string; title: string; studio?: string }) {
  const h = hash(id);
  const long = [...title].length;
  return (
    <span
      className={`drawn-cover motif-${(h >> 5) % 4}`}
      style={{ '--h': HUES[h % HUES.length] } as CSSProperties}
      aria-hidden="true"
    >
      <span
        className={long > 26 ? 'drawn-title s' : long > 12 ? 'drawn-title m' : 'drawn-title'}
        lang={titleLang(title)}
      >
        {title}
      </span>
      {studio && <span className="drawn-studio">{studio}</span>}
    </span>
  );
}

/** How long artwork takes to come up over the drawn cover (ui.css). */
const FADE = 180;
/**
 * Cover art in a 5:7 frame. The drawn cover is on the page from the first paint and the artwork fades in over it,
 * so nothing is ever blank. Wide artwork (store banners) is shown whole over a blurred copy instead of cropped.
 */
export function Cover({
  id,
  title,
  studio,
  source,
  artwork,
  hidden,
  still,
  className = '',
}: {
  id: string;
  title: string;
  studio?: string;
  source?: string | null;
  artwork?: Artwork | null;
  /** Artwork is switched off in the preferences. */
  hidden?: boolean;
  /** A small copy that stands for something else, such as a list: it never travels when a work is opened. */
  still?: boolean;
  className?: string;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const { t } = useTranslation();
  const { hideRated } = useVisibility();
  const rated = artwork && (!source || source === artwork.url) ? artwork : undefined;
  const wanted = rated
    ? imageAllowed(rated, !!hidden, hideRated)
      ? rated.url
      : undefined
    : source && !hidden
      ? source
      : undefined;
  const { url, broken, failed } = useArtworkState(wanted, frame);
  // Kept with the picture it was measured on: a cached picture can load before an effect would run.
  const [measured, setMeasured] = useState<{ url: string; shape: 'tall' | 'wide' } | null>(null);
  const shape = measured && measured.url === url ? measured.shape : null;
  // A picture that was already here stands there at once; one that had to be fetched comes up over the drawn cover.
  const [ready] = useState(url);
  const instant = !!url && url === ready;
  const [covered, setCovered] = useState<string | null>(null);
  useEffect(() => {
    if (!shape || !url || instant) return;
    const timer = setTimeout(() => setCovered(url), FADE);
    return () => clearTimeout(timer);
  }, [shape, url, instant]);
  const drawn = !url || (!instant && covered !== url);
  return (
    <span
      ref={frame}
      title={
        hidden
          ? t('safeMode')
          : failed
            ? t('artFailed')
            : wanted
              ? undefined
              : rated?.url
                ? t('artRated')
                : t('artAbsent')
      }
      className={`cover-frame ${className}`}
      data-cover={still ? undefined : id}
      data-shape={shape || undefined}
      data-instant={instant || undefined}
    >
      {drawn && <DrawnCover id={id} title={title} studio={studio} />}
      {url && shape === 'wide' && <img className="cover-bleed" src={url} alt="" aria-hidden="true" />}
      {url && (
        <img
          className="cover-art"
          src={url}
          alt=""
          draggable={false}
          onLoad={e => {
            fitPicture(e);
            setMeasured({
              url,
              shape: e.currentTarget.naturalWidth > e.currentTarget.naturalHeight * 1.05 ? 'wide' : 'tall',
            });
          }}
          onError={() => broken()}
        />
      )}
    </span>
  );
}

/**
 * The same artwork as light: a heavily blurred copy that tints the page around the work being looked at. The light of
 * the work before stays until the new one has come up over it, so the page never goes dark in between.
 */
export function Ambient({
  source,
  hidden,
  className = '',
}: {
  source?: string | null;
  hidden?: boolean;
  className?: string;
}) {
  const wanted = source && !hidden ? source : undefined;
  const { url } = useArtworkState(wanted);
  const [lit, setLit] = useState<string[]>([]);
  useEffect(() => {
    if (!wanted) setLit([]);
    else if (url) setLit(old => (old.at(-1) === url ? old : [...old.slice(-1), url]));
  }, [wanted, url]);
  return (
    <div className={'ambient ' + className} aria-hidden="true">
      {lit.map(light => (
        <img key={light} src={light} alt="" onAnimationEnd={() => setLit(old => old.slice(-1))} />
      ))}
    </div>
  );
}
