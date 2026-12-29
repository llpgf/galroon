import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';

/** A text cut after a few lines, with a way to the rest when there is more. Another `about` starts closed again. */
export function Description({
  text,
  about,
  collapsible = true,
  lang,
}: {
  text: string;
  about: string;
  collapsible?: boolean;
  lang?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(''),
    [overflows, setOverflows] = useState(false);
  const target = useRef<HTMLParagraphElement>(null);
  const expanded = open === about;
  useEffect(() => {
    const element = target.current;
    if (!collapsible || expanded || !element || typeof ResizeObserver === 'undefined') return;
    // Also tells when a page that was hidden while something else was open comes back.
    const observer = new ResizeObserver(() => setOverflows(element.scrollHeight > element.clientHeight + 2));
    observer.observe(element);
    return () => observer.disconnect();
  }, [collapsible, expanded, text]);
  return (
    <>
      <p ref={target} lang={lang} className={'description' + (collapsible && expanded ? ' expanded' : '')}>
        {text}
      </p>
      {collapsible && (expanded || overflows) && (
        <Button
          variant="link"
          size="s"
          className="description-toggle"
          aria-expanded={expanded}
          onClick={() => setOpen(expanded ? '' : about)}
        >
          {t(expanded ? 'showLess' : 'readMore')}
        </Button>
      )}
    </>
  );
}
