// What a picture does not show: controls without a name, fields without a label, text that is hard to read, targets too
// small for a finger. It runs inside the page and answers with one line for each thing found.
export function audit(phone: boolean): string[] {
  const found = new Set<string>();
  const shown = (e: Element) => {
    const box = e.getBoundingClientRect();
    return (
      box.width > 1 &&
      box.height > 1 &&
      e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      !e.closest('[inert], [aria-hidden="true"], .visually-hidden, .skip-link')
    );
  };
  const which = (e: Element) => {
    const name = (n: Element) =>
      n.tagName.toLowerCase() + [...n.classList].map(c => '.' + c).join('') + (n.id ? '#' + n.id : '');
    const above = [e.parentElement?.parentElement, e.parentElement].filter(n => !!n);
    return [...above, e].map(name).join(' > ');
  };
  const byIds = (ids: string | null) =>
    (ids || '')
      .split(/\s+/)
      .map(id => (id && document.getElementById(id)?.textContent?.trim()) || '')
      .join('');
  const named = (e: Element) =>
    e.getAttribute('aria-label')?.trim() ||
    byIds(e.getAttribute('aria-labelledby')) ||
    e.getAttribute('title')?.trim() ||
    [...((e as HTMLInputElement).labels || [])].map(l => l.textContent?.trim()).join('') ||
    (e.matches('input, select, textarea') ? '' : e.textContent?.trim()) ||
    [...e.querySelectorAll('img[alt], svg[aria-label], [aria-label]')]
      .map(n => n.getAttribute('alt') || n.getAttribute('aria-label'))
      .join('');
  // A sheet covers the rest of the page.
  const root = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  const controls = root.querySelectorAll(
    'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="checkbox"], [role="radio"], [role="option"], [role="tab"]',
  );
  for (const e of controls) {
    if (!shown(e)) continue;
    if (!named(e)) found.add('no name: ' + which(e));
    if (!phone || e.closest('label')) continue;
    // What takes the press can reach further than what is drawn.
    const more = getComputedStyle(e, '::after'),
      drawn = e.getBoundingClientRect(),
      reach = more.content !== 'none' && more.position === 'absolute';
    const width = Math.max(drawn.width, (reach && parseFloat(more.width)) || 0),
      height = Math.max(drawn.height, (reach && parseFloat(more.height)) || 0);
    if (width < 20 || height < 20) found.add(`small ${Math.round(width)}x${Math.round(height)}: ${which(e)}`);
  }
  const ids = new Map<string, number>();
  for (const e of document.querySelectorAll('[id]')) ids.set(e.id, (ids.get(e.id) || 0) + 1);
  for (const [id, count] of ids) if (count > 1) found.add(`id used ${count} times: ${id}`);
  for (const e of root.querySelectorAll('img:not([alt])'))
    if (shown(e)) found.add('picture without alt: ' + which(e));

  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  paint.canvas.width = paint.canvas.height = 1;
  type Color = [number, number, number, number];
  const cache = new Map<string, Color>();
  const read = (css: string): Color => {
    const known = cache.get(css);
    if (known) return known;
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = css;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    const color: Color = [r, g, b, a / 255];
    cache.set(css, color);
    return color;
  };
  const over = (top: Color, under: Color): Color => [
    top[0] * top[3] + under[0] * (1 - top[3]),
    top[1] * top[3] + under[1] * (1 - top[3]),
    top[2] * top[3] + under[2] * (1 - top[3]),
    1,
  ];
  const light = ([r, g, b]: Color) => {
    const part = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
  };
  /** The colour behind an element, or null when it lies over a picture or a gradient. */
  const behind = (e: Element): Color | null => {
    const layers: Color[] = [];
    for (let n: Element | null = e; n; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (style.backgroundImage !== 'none') return null;
      const color = read(style.backgroundColor);
      if (color[3] > 0) layers.push(color);
      if (color[3] === 1) return layers.reduceRight((under, top) => over(top, under));
      // It floats over something that is not its parent.
      if (n !== root && ['absolute', 'fixed'].includes(style.position)) return null;
    }
    return null;
  };
  const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = words.nextNode(); node; node = words.nextNode()) {
    const e = node.parentElement;
    if (
      !e ||
      !node.textContent?.trim() ||
      !shown(e) ||
      e.closest(':disabled, [aria-disabled="true"], .drawn-cover')
    )
      continue;
    const style = getComputedStyle(e),
      size = parseFloat(style.fontSize);
    if (!size) continue;
    let faded = false;
    for (let n: Element | null = e; n; n = n.parentElement) faded ||= getComputedStyle(n).opacity !== '1';
    const under = faded ? null : behind(e);
    if (!under) continue;
    const [a, b] = [light(over(read(style.color), under)), light(under)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05),
      large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) found.add(`contrast ${ratio.toFixed(1)}: ${which(e)}`);
  }
  return [...found];
}
