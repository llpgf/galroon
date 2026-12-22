// Procedural cover and portrait art for the demo collection: flat landscapes, no real artwork.
export type SceneName =
  | 'stars'
  | 'city'
  | 'sea'
  | 'snow'
  | 'sakura'
  | 'moon'
  | 'field'
  | 'lantern'
  | 'gears'
  | 'school'
  | 'sky'
  | 'forest'
  | 'train'
  | 'rain';

function rng(seed: number) {
  let s = seed * 9301 + 49297;
  return () => (s = (s * 9301 + 49297) % 233280) / 233280;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const W = 500,
  H = 700;

function ridge(r: () => number, base: number, amp: number, fill: string) {
  const pts = range(9).map(i => `${(i * W) / 8},${base - r() * amp}`);
  return `<path d="M0,${H} L${pts.join(' L')} L${W},${H} Z" fill="${fill}"/>`;
}
function girl(x: number, y: number, s: number, hair: string, dress: string) {
  // A small back-view silhouette: long hair, dress, looking into the scene.
  return `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-30,150 Q-40,60 -16,40 L16,40 Q40,60 30,150 Z" fill="${dress}"/><rect x="-11" y="146" width="7" height="58" rx="3" fill="#f3d9c9"/><rect x="5" y="146" width="7" height="58" rx="3" fill="#f3d9c9"/><path d="M-26,8 Q-28,-30 0,-32 Q28,-30 26,8 Q34,70 24,104 Q0,116 -24,104 Q-34,70 -26,8 Z" fill="${hair}"/><path d="M-26,-6 Q0,-18 26,-6" stroke="#ffffff55" stroke-width="3" fill="none"/></g>`;
}
function scene(name: SceneName, hue: number, r: () => number): string {
  const c = (h: number, s: number, l: number, a = 1) => `hsl(${(hue + h + 360) % 360} ${s}% ${l}% / ${a})`;
  const dots = (n: number, y0: number, y1: number, max: number, fill: string) =>
    range(n)
      .map(
        () =>
          `<circle cx="${r() * W}" cy="${y0 + r() * (y1 - y0)}" r="${0.6 + r() * max}" fill="${fill}" opacity="${0.35 + r() * 0.65}"/>`,
      )
      .join('');
  const petals = (n: number, fill: string) =>
    range(n)
      .map(
        () =>
          `<ellipse cx="${r() * W}" cy="${r() * H}" rx="${4 + r() * 9}" ry="${3 + r() * 4}" fill="${fill}" opacity="${0.4 + r() * 0.6}" transform="rotate(${r() * 180} ${W / 2} ${H / 2})"/>`,
      )
      .join('');
  const sky = (a: string, b: string, d: string) =>
    `<linearGradient id="g" x1="0" y1="0" x2="0.2" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${d}"/></linearGradient><rect width="${W}" height="${H}" fill="url(#g)"/>`;
  const cloud = (x: number, y: number, s: number, o: number) =>
    `<g transform="translate(${x} ${y}) scale(${s})" fill="#fff" opacity="${o}"><circle r="40"/><circle cx="45" cy="8" r="52"/><circle cx="100" cy="14" r="36"/><circle cx="-38" cy="18" r="26"/><rect x="-60" y="18" width="190" height="32" rx="16"/></g>`;
  switch (name) {
    case 'stars':
      return (
        sky(c(20, 70, 10), c(10, 60, 28), c(-30, 70, 62)) +
        dots(170, 0, 480, 2, '#fff') +
        `<path d="M60,90 L170,150 L240,110 L330,190 L420,150" stroke="#ffffff88" fill="none" stroke-width="1.4"/><path d="M380,40 L230,180" stroke="url(#t)" stroke-width="4"/><linearGradient id="t"><stop stop-color="#fff0"/><stop offset="1" stop-color="#fff"/></linearGradient>` +
        ridge(r, 560, 60, c(20, 50, 16)) +
        ridge(r, 620, 40, c(20, 60, 9)) +
        girl(250, 430, 0.9, c(180, 40, 22), '#f4f1ea')
      );
    case 'city':
      return (
        sky(c(0, 55, 12), c(20, 60, 34), c(50, 85, 68)) +
        range(18)
          .map(i => {
            const h = 120 + r() * 260,
              x = i * 30 - 10;
            return (
              `<rect x="${x}" y="${H - h - 90}" width="${24 + r() * 14}" height="${h + 90}" fill="${c(5, 45, 12 + (i % 3) * 5)}"/>` +
              range(10)
                .map(
                  () =>
                    `<rect x="${x + 4 + r() * 16}" y="${H - h - 80 + r() * h}" width="4" height="6" fill="${c(40, 95, 76)}" opacity="${r()}"/>`,
                )
                .join('')
            );
          })
          .join('') +
        `<rect y="640" width="${W}" height="60" fill="${c(5, 40, 7)}"/>` +
        girl(140, 450, 0.95, c(150, 45, 30), c(180, 40, 92))
      );
    case 'sea':
      return (
        sky(c(0, 70, 62), c(-160, 80, 80), c(-175, 90, 72)) +
        `<circle cx="340" cy="372" r="64" fill="#fff6e0"/>` +
        `<rect y="430" width="${W}" height="270" fill="${c(0, 60, 38)}"/>` +
        range(40)
          .map(
            () =>
              `<rect x="${r() * W}" y="${440 + r() * 240}" width="${20 + r() * 90}" height="2.4" rx="1" fill="#fff" opacity="${r() * 0.6}"/>`,
          )
          .join('') +
        `<path d="M0,640 Q150,600 500,660 L500,700 L0,700Z" fill="${c(-170, 55, 84)}"/>` +
        girl(180, 440, 0.95, c(190, 45, 24), '#ffffff')
      );
    case 'snow':
      return (
        sky(c(0, 45, 40), c(10, 40, 66), c(20, 50, 88)) +
        ridge(r, 470, 130, c(5, 30, 78)) +
        ridge(r, 560, 70, c(5, 35, 88)) +
        `<path d="M0,610 Q250,570 500,620 L500,700 L0,700Z" fill="#fff"/>` +
        girl(290, 430, 0.95, c(170, 30, 28), c(150, 60, 48)) +
        dots(130, 0, H, 4, '#fff')
      );
    case 'sakura':
      return (
        sky(c(-140, 55, 78), c(0, 75, 88), c(10, 80, 92)) +
        `<path d="M430,700 Q400,480 440,340 Q460,240 360,180 M425,430 Q330,360 270,300 M440,350 Q490,290 500,220" stroke="${c(0, 25, 26)}" stroke-width="22" fill="none" stroke-linecap="round"/>` +
        range(60)
          .map(
            () =>
              `<circle cx="${180 + r() * 360}" cy="${40 + r() * 300}" r="${18 + r() * 34}" fill="${c(-6 + r() * 16, 80, 80 + r() * 10)}" opacity=".85"/>`,
          )
          .join('') +
        `<path d="M0,630 Q200,590 500,640 L500,700 L0,700Z" fill="${c(-220, 35, 62)}"/>` +
        girl(150, 440, 0.95, c(-10, 40, 34), c(-130, 40, 34)) +
        petals(46, c(0, 85, 86))
      );
    case 'moon':
      return (
        sky(c(0, 60, 9), c(10, 55, 24), c(30, 50, 46)) +
        dots(90, 0, 420, 1.5, '#fff') +
        `<circle cx="250" cy="250" r="150" fill="#fff8e4"/><circle cx="250" cy="250" r="176" fill="#fff8e4" opacity=".16"/><circle cx="205" cy="215" r="20" fill="#e9dfc4"/><circle cx="300" cy="290" r="30" fill="#ece2c8"/>` +
        ridge(r, 580, 90, c(0, 45, 11)) +
        `<path d="M390,700 V500 L425,450 L460,500 V700Z M405,540 h40 v30 h-40z" fill="${c(0, 45, 7)}"/>` +
        girl(230, 420, 1, c(0, 30, 10), c(160, 60, 30))
      );
    case 'field':
      return (
        sky(c(160, 80, 58), c(155, 85, 78), c(10, 90, 84)) +
        cloud(90, 150, 1.1, 0.95) +
        cloud(300, 90, 0.8, 0.8) +
        ridge(r, 470, 40, c(70, 45, 46)) +
        range(120)
          .map(i => {
            const y = 480 + (i / 120) * 220,
              s = 5 + (y - 470) / 12;
            return `<circle cx="${r() * W}" cy="${y}" r="${s}" fill="${c(0, 95, 58)}"/><circle cx="${r() * W}" cy="${y}" r="${s / 2.4}" fill="${c(-15, 60, 26)}"/>`;
          })
          .join('') +
        girl(300, 390, 0.95, c(-15, 50, 26), '#fff')
      );
    case 'lantern':
      return (
        sky(c(210, 55, 10), c(230, 50, 20), c(0, 65, 34)) +
        ridge(r, 470, 90, c(210, 45, 9)) +
        range(34)
          .map(() => {
            const y = 60 + r() * 560,
              s = 0.35 + r() * 0.9;
            return `<g transform="translate(${r() * W} ${y}) scale(${s})"><circle r="46" fill="${c(0, 100, 60)}" opacity=".22"/><rect x="-14" y="-18" width="28" height="36" rx="8" fill="${c(5, 100, 66)}"/><rect x="-9" y="-10" width="18" height="22" rx="6" fill="#fff3cf"/></g>`;
          })
          .join('') +
        girl(360, 450, 0.95, c(210, 30, 12), c(-20, 65, 48))
      );
    case 'gears':
      return (
        sky(c(0, 35, 14), c(0, 45, 28), c(10, 60, 56)) +
        range(9)
          .map(i => {
            const x = r() * W,
              y = r() * 560,
              R = 40 + r() * 100;
            return `<g transform="translate(${x} ${y})"><circle r="${R}" fill="none" stroke="${c(i * 8, 50, 30 + r() * 40)}" stroke-width="${R / 5}" stroke-dasharray="${R / 6} ${R / 9}"/><circle r="${R * 0.72}" fill="none" stroke="${c(i * 8, 50, 40)}" stroke-width="5"/></g>`;
          })
          .join('') +
        girl(250, 400, 1.15, c(20, 20, 88), c(0, 40, 12))
      );
    case 'school':
      return (
        sky(c(0, 75, 60), c(-170, 85, 80), c(-165, 95, 86)) +
        cloud(330, 130, 1, 0.8) +
        `<rect y="560" width="${W}" height="140" fill="${c(-170, 40, 38)}"/>` +
        range(4)
          .map(
            i =>
              `<rect x="${20 + i * 122}" y="230" width="104" height="250" fill="#ffffff44" stroke="${c(-170, 30, 30)}" stroke-width="8"/>`,
          )
          .join('') +
        range(3)
          .map(
            i =>
              `<rect x="${40 + i * 160}" y="560" width="110" height="14" fill="${c(-170, 40, 58)}"/><rect x="${50 + i * 160}" y="574" width="8" height="90" fill="${c(-170, 20, 26)}"/><rect x="${130 + i * 160}" y="574" width="8" height="90" fill="${c(-170, 20, 26)}"/>`,
          )
          .join('') +
        girl(300, 390, 1, c(-180, 45, 24), c(0, 50, 28))
      );
    case 'sky':
      return (
        sky(c(0, 85, 46), c(-5, 80, 66), c(-15, 80, 88)) +
        cloud(80, 520, 2, 0.95) +
        cloud(320, 600, 2.1, 1) +
        cloud(300, 180, 1, 0.8) +
        `<path d="M110,380 q140,-60 290,0 l-60,70 q-90,34 -170,0z" fill="${c(80, 30, 38)}"/><path d="M200,360 v-90 l34,-34 l34,34 v80z" fill="${c(-160, 50, 78)}"/>` +
        girl(250, 410, 0.55, c(170, 60, 40), '#fff')
      );
    case 'forest':
      return (
        sky(c(20, 50, 70), c(0, 45, 46), c(-10, 50, 22)) +
        range(4)
          .map(k =>
            range(9)
              .map(() => {
                const x = r() * W,
                  h = 260 + r() * 200,
                  y = 420 + k * 70;
                return `<path d="M${x},${y - h} L${x + 60},${y} L${x - 60},${y}Z" fill="${c(k * 4, 42, 46 - k * 10)}"/>`;
              })
              .join(''),
          )
          .join('') +
        `<rect y="620" width="${W}" height="80" fill="${c(-10, 45, 12)}"/>` +
        range(26)
          .map(
            () =>
              `<circle cx="${r() * W}" cy="${380 + r() * 280}" r="${2 + r() * 4}" fill="${c(-60, 95, 78)}"/>`,
          )
          .join('') +
        girl(240, 430, 0.95, c(-110, 65, 52), c(150, 30, 22))
      );
    case 'train':
      return (
        sky(c(0, 60, 26), c(-160, 65, 58), c(-170, 90, 76)) +
        `<circle cx="120" cy="330" r="54" fill="#fff2d6"/>` +
        ridge(r, 470, 60, c(0, 40, 24)) +
        `<rect y="470" width="${W}" height="130" fill="${c(10, 25, 86)}"/><rect y="486" width="${W}" height="16" fill="${c(-160, 75, 56)}"/>` +
        range(7)
          .map(
            i => `<rect x="${12 + i * 72}" y="514" width="54" height="50" rx="5" fill="${c(-165, 95, 84)}"/>`,
          )
          .join('') +
        `<rect y="600" width="${W}" height="100" fill="${c(0, 20, 20)}"/>` +
        girl(370, 440, 0.95, c(0, 30, 14), c(-160, 55, 56))
      );
    case 'rain':
      return (
        sky(c(0, 30, 40), c(0, 34, 58), c(20, 40, 76)) +
        range(26)
          .map(
            () =>
              `<circle cx="${r() * W}" cy="${520 + r() * 180}" r="${26 + r() * 30}" fill="${c(-20 + r() * 50, 55, 50 + r() * 26)}"/>`,
          )
          .join('') +
        range(80)
          .map(() => {
            const x = r() * W,
              y = r() * H;
            return `<path d="M${x},${y} l-6,30" stroke="#fff" stroke-width="1.6" opacity=".45"/>`;
          })
          .join('') +
        `<path d="M160,380 Q250,280 340,380 Q250,350 160,380Z" fill="${c(150, 70, 56)}"/>` +
        girl(250, 390, 0.95, c(0, 30, 20), '#fdfbff')
      );
  }
}
export function coverSvg(work: {
  title: string;
  latin: string;
  studio: string;
  scene: SceneName;
  hue: number;
  id: string;
}): string {
  const seed = Number(work.id.replace(/\D/g, ''));
  const r = rng(seed);
  const vertical = seed % 3 === 0;
  const size = vertical ? Math.min(58, 560 / work.title.length) : Math.min(54, 440 / work.title.length);
  const text = vertical
    ? `<text x="440" y="50" font-size="${size}" writing-mode="vertical-rl" class="t">${work.title}</text>`
    : `<text x="250" y="${seed % 2 ? 96 : 612}" font-size="${size}" text-anchor="middle" class="t">${work.title}</text><text x="250" y="${seed % 2 ? 124 : 640}" font-size="13" text-anchor="middle" class="s">${work.latin}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><style>.t{font-family:'Noto Serif CJK JP',serif;font-weight:900;fill:#fff;paint-order:stroke;stroke:#0006;stroke-width:7px}.s{font-family:sans-serif;letter-spacing:3px;fill:#fff;paint-order:stroke;stroke:#0005;stroke-width:3px}</style>${scene(work.scene, work.hue, r)}${text}<text x="24" y="682" font-size="13" class="s">${work.studio}</text></svg>`;
}
export function portraitSvg(id: string, hair: string): string {
  const r = rng(Number(id.replace(/\D/g, '')));
  const hue = Math.floor(r() * 360),
    eye = `hsl(${(hue + 160) % 360} 60% 38%)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 420" width="300" height="420"><rect width="300" height="420" fill="hsl(${hue} 45% 90%)"/><circle cx="150" cy="150" r="130" fill="#ffffff66"/><path d="M62,160 Q50,40 150,36 Q250,40 238,160 Q262,300 226,350 L74,350 Q38,300 62,160Z" fill="${hair}"/><path d="M60,420 Q66,320 124,306 L176,306 Q234,320 240,420Z" fill="hsl(${(hue + 200) % 360} 35% 34%)"/><path d="M128,300 L150,344 L172,300 L172,262 L128,262Z" fill="#f7dccd"/><path d="M88,150 Q90,262 150,280 Q210,262 212,150 Q200,92 150,90 Q100,92 88,150Z" fill="#fde8dc"/><path d="M80,170 Q84,70 150,66 Q216,70 220,170 Q206,136 192,118 Q196,148 186,160 Q170,120 146,112 Q138,146 112,164 Q114,138 106,126 Q90,144 80,170Z" fill="${hair}"/><ellipse cx="121" cy="196" rx="11" ry="16" fill="${eye}"/><ellipse cx="179" cy="196" rx="11" ry="16" fill="${eye}"/><circle cx="125" cy="189" r="4" fill="#fff"/><circle cx="183" cy="189" r="4" fill="#fff"/><path d="M106,180 Q120,170 134,180 M166,180 Q180,170 194,180" stroke="#3a2a2a" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M142,240 Q150,247 158,240" stroke="#c0625c" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="104" cy="224" r="9" fill="#f7a59a88"/><circle cx="196" cy="224" r="9" fill="#f7a59a88"/><path d="M120,330 L150,350 L180,330 L172,366 L150,352 L128,366Z" fill="hsl(${hue} 70% 58%)"/></svg>`;
}
