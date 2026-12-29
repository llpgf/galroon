// A fictional collection used for screenshots, accessibility checks and UI smoke tests.
// Every title, studio, character and person here is invented.
import type { SceneName } from './art.ts';

export type DemoCharacter = {
  id: string;
  name: string;
  original: string;
  role: string;
  staff: string;
  hair: string;
  /** VNDB has no picture of this one. */
  faceless?: boolean;
  /** What VNDB adds to the voice credit. */
  voiceNote?: string;
};
export type DemoWork = {
  id: string;
  title: string;
  /** Where these are not the title itself and a painted cover. */
  original?: string;
  cover?: string;
  latin: string;
  studio: string;
  released: string;
  tags: string[];
  scene: SceneName;
  hue: number;
  status: 'none' | 'playing' | 'backlog' | 'completed' | 'on_hold' | 'dropped';
  favorite?: boolean;
  rating?: number;
  description: string;
  /** Folders and archives on the "NAS": [path, kind, role, size in MiB]. */
  files: [string, 'dir' | 'file', string, number][];
  /** Works without provider artwork, the way doujin titles often arrive. */
  bare?: boolean;
};

const STUDIOS = [
  'Lumière Soft',
  '星屑工房',
  'Koharu Works',
  'NOCTURNE',
  'あおぞらソフト',
  'Clover Garden',
  '白百合館',
  'Parallel Lab',
];
const TAGS = [
  'Romance',
  'School',
  'Drama',
  'Fantasy',
  'Mystery',
  'Comedy',
  'Science Fiction',
  'Nakige',
  'Slice of Life',
  'Time Travel',
  'Magic',
  'Summer',
  'Winter',
  'Multiple Endings',
  'Kinetic Novel',
];
type Row = [string, string, SceneName, number, DemoWork['status'], string];
const ROWS: Row[] = [
  [
    '夏空のアステリズム',
    'Natsuzora no Asterism',
    'stars',
    215,
    'playing',
    '天文部最後の夏，五個人約好在流星雨來臨前找回一顆被遺忘的星星。',
  ],
  [
    '硝子の街のソナタ',
    'Garasu no Machi no Sonata',
    'city',
    275,
    'playing',
    '雨停不下來的城市裡，調音師收到一封沒有寄件人的樂譜。',
  ],
  [
    'さよなら、海鳴りの駅',
    'Sayonara, Uminari no Eki',
    'sea',
    195,
    'playing',
    '即將廢站的海邊車站，每天傍晚都會有同一位少女下車。',
  ],
  [
    '雪待ちアルバム',
    'Yukimachi Album',
    'snow',
    210,
    'completed',
    '雪國小鎮的照相館，保存著一卷從未沖洗的底片。',
  ],
  [
    '千年桜と狐の嫁入り',
    'Sennen-zakura to Kitsune no Yomeiri',
    'sakura',
    340,
    'completed',
    '守護千年櫻的狐狸，在婚禮前夜弄丟了自己的名字。',
  ],
  [
    'ノクターン・レゾナンス',
    'Nocturne Resonance',
    'moon',
    255,
    'completed',
    '聽得見死者音樂的偵探，與沒有影子的鋼琴家。',
  ],
  [
    'ひまわり畑でつかまえて',
    'Himawari-batake de Tsukamaete',
    'field',
    45,
    'backlog',
    '回到鄉下過暑假的少年，與向日葵田裡的四位少女。',
  ],
  [
    '灯籠流しの夜に',
    'Tourou Nagashi no Yoru ni',
    'lantern',
    25,
    'backlog',
    '一年一度的燈籠祭，能讓人與逝者說上一句話。',
  ],
  [
    '機械仕掛けのアリア',
    'Kikaijikake no Aria',
    'gears',
    30,
    'on_hold',
    '不會唱歌的歌姬，與想讓她哭泣的鐘錶匠。',
  ],
  ['放課後クロニクル', 'Houkago Chronicle', 'school', 20, 'backlog', '每到放學後，時間就會倒轉三十分鐘。'],
  ['月下のカンパネラ', 'Gekka no Campanella', 'moon', 235, 'completed', '修道院的鐘只在滿月時響起。'],
  ['白昼夢ラジオ', 'Hakuchuumu Radio', 'city', 325, 'none', '深夜頻率裡，傳來十年後自己的聲音。'],
  ['蒼穹のリベリオン', 'Soukyuu no Rebellion', 'sky', 205, 'dropped', '浮空都市的末代機師與她的反抗軍。'],
  [
    'コトリの森の魔女',
    'Kotori no Mori no Majo',
    'forest',
    145,
    'completed',
    '森林裡的魔女要收一位什麼都不會的學徒。',
  ],
  ['風鈴堂綺譚', 'Fuurindou Kitan', 'lantern', 175, 'backlog', '舊書店的風鈴，會替客人說出真心話。'],
  [
    'Re:Start 桜色の約束',
    'Re:Start Sakura-iro no Yakusoku',
    'sakura',
    350,
    'completed',
    '轉學第一天，她說「好久不見」。',
  ],
  [
    '深海のプラネタリウム',
    'Shinkai no Planetarium',
    'sea',
    225,
    'playing',
    '沉在海底的天象館，仍有人每天售票。',
  ],
  ['終電のアリス', 'Shuuden no Alice', 'train', 285, 'on_hold', '末班車的終點站，不在任何一張路線圖上。'],
  ['夕凪カレンダー', 'Yuunagi Calendar', 'sea', 15, 'completed', '日曆上被撕掉的那一天，發生了什麼？'],
  [
    '星降る丘の天文台',
    'Hoshifuru Oka no Tenmondai',
    'stars',
    245,
    'backlog',
    '修復舊天文台的半年，與四段告白。',
  ],
  ['ましろ色シンドローム', 'Mashiro-iro Syndrome', 'snow', 320, 'none', '她的記憶會隨著第一場雪重置。'],
  ['黄昏のアーカイブ', 'Tasogare no Archive', 'train', 35, 'completed', '保存世界最後一座圖書館的兩個人。'],
  [
    'お隣さんは吸血鬼！？',
    'Otonari-san wa Kyuuketsuki!?',
    'moon',
    350,
    'playing',
    '新搬來的鄰居不曬太陽，還總是盯著你的脖子。',
  ],
  ['紫陽花の咲くころに', 'Ajisai no Saku Koro ni', 'rain', 250, 'completed', '梅雨季裡，她只在下雨天出現。'],
  ['エメラルドの羅針盤', 'Emerald no Rashinban', 'sky', 165, 'none', '少年船長與會說話的羅盤。'],
  [
    '真夜中のパティスリー',
    'Mayonaka no Patisserie',
    'city',
    340,
    'backlog',
    '只在凌晨營業的甜點店，收下的是客人的祕密。',
  ],
  ['夢見鳥は二度鳴く', 'Yumemidori wa Nido Naku', 'forest', 95, 'completed', '第二次鳴叫時，夢就會成真。'],
  ['ゼロ番線の彼女', 'Zero-bansen no Kanojo', 'train', 200, 'backlog', '不存在的月台上，站著不存在的她。'],
  [
    'お嬢様は推理がお好き',
    'Ojousama wa Suiri ga Osuki',
    'school',
    0,
    'completed',
    '名門女校的千金偵探社，今天也沒有案件。',
  ],
  ['小夜時雨', 'Sayoshigure', 'rain', 225, 'none', '江戶末年，一把傘與兩個人的故事。'],
  [
    '花鳥風月ものがたり',
    'Kachou Fuugetsu Monogatari',
    'sakura',
    15,
    'completed',
    '四位神明，四個季節，一間神社。',
  ],
  [
    'アトリエ・ミモザの休日',
    'Atelier Mimosa no Kyuujitsu',
    'field',
    55,
    'none',
    '畫不出黃色的畫家，與黃色圍裙的女孩。',
  ],
  [
    '冬の終わりのシンフォニア',
    'Fuyu no Owari no Sinfonia',
    'snow',
    190,
    'backlog',
    '冬季音樂廳的最後一場演出。',
  ],
  [
    '電脳少女は眠らない',
    'Dennou Shoujo wa Nemuranai',
    'gears',
    290,
    'dropped',
    '她在伺服器裡活了七年，今天第一次說想睡。',
  ],
  [
    'あの夏、君がいた教室',
    'Ano Natsu, Kimi ga Ita Kyoushitsu',
    'school',
    205,
    'completed',
    '三十三人的教室，照片上有三十四個人。',
  ],
  ['ルナティック・ガーデン', 'Lunatic Garden', 'moon', 295, 'backlog', '月光下才會開花的溫室。'],
];
const BARE: Row[] = [
  ['路地裏ねこ喫茶', 'Rojiura Neko Kissa', 'city', 20, 'none', 'DLsite RJ990101'],
  ['まいにち麻雀倶楽部', 'Mainichi Mahjong Club', 'field', 140, 'none', 'DLsite RJ990102'],
  ['Tiny Dungeon Maid', 'Tiny Dungeon Maid', 'gears', 260, 'none', ''],
];
const ROMAN = ['一', '二', '三'];
function make([title, latin, scene, hue, status, description]: Row, i: number, bare: boolean): DemoWork {
  const studio = STUDIOS[(i * 5) % STUDIOS.length];
  const released =
    i < 7
      ? `2026-${String(12 - (i % 3)).padStart(2, '0')}-${String(28 - i * 3).padStart(2, '0')}`
      : `${2025 - (i % 14)}-${String((i * 7) % 12 || 12).padStart(2, '0')}-${String(((i * 11) % 27) + 1).padStart(2, '0')}`;
  // A folder on a share for Windows cannot have the title's colon in its name.
  const named = title.replaceAll(':', '：');
  const base = `${named} (${released.slice(0, 7)})`;
  const main = bare ? `${named}.zip` : `[${studio}] ${base}`;
  const files: DemoWork['files'] = [[main, bare ? 'file' : 'dir', 'main', 1200 + ((i * 773) % 6200)]];
  if (!bare && i % 2 === 0) files.push([`${named} 店舗特典`, 'dir', 'extra', 180 + i * 7]);
  if (!bare && i % 3 === 0)
    files.push([`${named} オリジナルサウンドトラック [FLAC]`, 'dir', 'soundtrack', 640 + i * 5]);
  if (!bare && i % 4 === 0) files.push([`${named} 修正パッチ v1.0${i % 9}.zip`, 'file', 'patch', 42 + i]);
  if (!bare && i % 5 === 0) files.push([`${named} 全CGセーブデータ.zip`, 'file', 'save', 2]);
  if (!bare && i % 6 === 0) files.push([`${named} ドラマCD ${ROMAN[i % 3]}`, 'dir', 'drama', 310]);
  return {
    id: `v${900001 + i}`,
    title,
    latin,
    studio,
    released,
    scene,
    hue,
    status,
    description,
    files,
    bare,
    tags: [0, 1, 2, 3].map(n => TAGS[(i * 3 + n * 4) % TAGS.length]),
    favorite: i % 5 === 0 && !bare,
    rating: status === 'completed' ? 70 + ((i * 7) % 28) : undefined,
  };
}
export const works: DemoWork[] = [
  ...ROWS.map((r, i) => make(r, i, false)),
  ...BARE.map((r, i) => make(r, ROWS.length + i, true)),
];

/** Newly arrived folders that nothing has matched yet: this month's batch. */
export const inbox: [string, 'dir' | 'file', number][] = [
  ['聖夜のクラウンメイデン DL版', 'dir', 5200],
  ['聖夜のクラウンメイデン 予約特典ドラマCD', 'dir', 260],
  ['RJ990777', 'dir', 830],
  ['冬物語セット', 'dir', 2900],
  ['1368659', 'dir', 3100],
  ['硝子の街 初回限定版', 'dir', 4300],
  ['コトリの森 全CGセーブデータ', 'dir', 3],
];

/** Works only the stand-in VNDB knows: two that share a name, so a person has to choose. */
export const unowned = [
  {
    id: 'v800008',
    title: 'Seiya no Crown Maiden',
    alttitle: '聖夜のクラウンメイデン',
    released: '2026-12-25',
    studio: 'Lumière Soft',
    description: '平安夜失蹤的王冠，與自稱是聖誕老人學徒的少女。',
  },
  {
    id: 'v800021',
    title: 'Seiya no Crown Maiden (2019)',
    alttitle: '聖夜のクラウンメイデン',
    released: '2019-12-20',
    studio: 'NOCTURNE',
    description: '十年後的平安夜，王冠再次失蹤。',
  },
];

const NAMES: [string, string][] = [
  ['Hoshino Akari', '星野 明里'],
  ['Tsukishiro Yuzuha', '月城 柚葉'],
  ['Asagiri Shiori', '朝霧 栞'],
  ['Minase Koharu', '水瀬 小春'],
  ['Kisaragi Rei', '如月 玲'],
  ['Amamiya Nono', '雨宮 のの'],
  ['Shirakawa Iori', '白河 伊織'],
];
const MORE_NAMES: [string, string][] = [
  ['Shimada Jinpachi', '島田 陣八'],
  ['Soga Munemitsu', '曾我 宗光'],
  ['Takashima Hisami', '高島 久美'],
];
const UTANE = 's905';
/** The first of the voices, the only one Bangumi has a picture of. */
export const VOICE_WITH_PHOTO = 's900';
const VOICES: [string, string][] = [
  ['Kanzaki Mio', '神崎 澪'],
  ['Tachibana Yui', '橘 結衣'],
  ['Sakuraba Rin', '桜庭 凛'],
  ['Kujou Haruka', '九条 遥'],
  ['Mizuki Aoi', '水城 葵'],
  ['Moriya Utane', '森夜 うたね'],
];
/** The one work with as much around it as a big real release: a long cast, a crowd of staff, dozens of tags. */
export const CROWDED = 'v900036';
export const staff: { id: string; name: string; original: string; role: string; note?: string }[] = [
  ...VOICES.map(([name, original], i) => ({ id: `s${900 + i}`, name, original, role: 'voice' })),
  { id: 's950', name: 'Aizawa Kei', original: '相沢 圭', role: 'scenario' },
  { id: 's951', name: 'Mochizuki Ran', original: '望月 蘭', role: 'art' },
  { id: 's952', name: 'Kurosaki Jun', original: '黒崎 潤', role: 'music' },
  { id: 's953', name: 'Hanamori Sora', original: '花守 そら', role: 'songs', note: 'オープニング' },
  { id: 's954', name: 'Toono Makoto', original: '遠野 誠', role: 'director' },
  { id: 's955', name: 'Nishikawa Emi', original: '西川 恵美', role: 'scenario', note: '共通ルート' },
  { id: 's956', name: 'Fujisaki Yuu', original: '藤崎 悠', role: 'staff', note: '背景' },
];
const HELPERS: [string, string, string][] = [
  ['Nishizawa Kenji', '西沢 健司', 'CG supervision'],
  ['Tada Hiroshi', '多田 浩', 'Special thanks'],
  ['Suga Munemitsu', '須賀 宗光', 'Special thanks'],
  ['Morioka Tadaaki', '森岡 忠明', 'Program'],
  ['Yokota Shigeru', '横田 茂', 'Program'],
  ['Asakawa Shouichi', '浅川 正一', 'Program'],
  ['Spirit Orchard', '', 'Main theme lyrics'],
  ['Shimoda Atsushi', '下田 敦', 'CG supervision'],
  ['Aizawa Kei', '相沢 圭', 'Planning, game design'],
  ['Oguchi Kazuhito', '小口 和仁', 'Special thanks'],
];
export const crowdedStaff: typeof staff = [
  ...staff.filter(s => ['s950', 's952'].includes(s.id)),
  { id: 's951', name: 'Mochizuki Ran', original: '望月 蘭', role: 'chardesign' },
  { id: 's960', name: 'Ueda Metao', original: '上田 メタヲ', role: 'chardesign' },
  { id: 's951', name: 'Mochizuki Ran', original: '望月 蘭', role: 'art' },
  { id: 's960', name: 'Ueda Metao', original: '上田 メタヲ', role: 'art' },
  { id: 's961', name: 'Tomaru Ryouta', original: '都丸 椋太', role: 'music', note: 'Main theme' },
  {
    id: 's953',
    name: 'Hanamori Sora',
    original: '花守 そら',
    role: 'songs',
    note: 'Main theme "THE LAST TRAIN"',
  },
  ...HELPERS.map(([name, original, note], i) => ({
    id: name === 'Aizawa Kei' ? 's950' : `s${970 + i}`,
    name,
    original,
    role: 'staff',
    note,
  })),
];
export const crowdedTags =
  `ADV,School,Kuudere Heroine,Male Protagonist,Murder Mystery,Life and Death Drama,Teacher Heroine,
Multiple Endings,Bad Endings,Enclosed Space,Puzzle,Item Search,Protagonist with a Face,Student Heroine,Ensemble Cast,
Ghosts,Greenhouse,Moon,Night Setting,Amnesia,Unreliable Narrator,Twins,Locked Room,Library,Piano,Detective Work,Rivalry,
Friendship,Coming of Age,Rural Setting,Festival,Rain,Secret Passage,Diary,Photography,Letters,Time Limit,Route Lock,
Nonlinear Plot,Voiced Protagonist,Low Fantasy,Tragic Past`
    .split(',')
    .map(tag => tag.trim());
export const crowdedDescription = `Unlike the stories that follow it, you take on the role of Kenta, a student trapped on the top floor of an abandoned botanical institute together with his classmates and a teacher.

The aim of the game is to lead everyone out of the locked greenhouse before the moon sets. Rooms have to be searched, notes compared and doors opened in the right order, and whoever is left behind stays behind.

Each night the garden changes its shape. What was found yesterday may be gone, and what was lost may be waiting on a table as though nobody had ever moved it. Only the head gardener seems to know why, and he is not telling.`;
export function charactersOf(work: DemoWork): DemoCharacter[] {
  const n = Number(work.id.slice(1)) - 900001;
  const crowded = work.id === CROWDED;
  const cast = crowded ? [...NAMES, ...MORE_NAMES] : NAMES;
  return Array.from({ length: crowded ? 10 : 5 }, (_, k) => {
    const [name, original] = cast[(crowded ? k : n + k) % cast.length];
    return {
      id: `c${(n + 1) * 10 + k}`,
      name,
      original,
      role: k < 1 ? 'main' : k < 4 ? 'primary' : 'side',
      // One of the voices has only a few roles.
      staff:
        (crowded && k === 1) || (n % 13 === 6 && k === 4)
          ? UTANE
          : `s${900 + ((n + k) % (VOICES.length - 1))}`,
      ...(crowded && {
        faceless: k === 0,
        voiceNote: k % 3 === 1 ? 'Remake' : k % 3 === 2 ? 'uncredited' : '',
      }),
      hair: `hsl(${(work.hue + k * 67) % 360} 45% ${38 + k * 7}%)`,
    };
  });
}

/** With their ids on VNDB, which Core knows translations by. Those above 90000 are not on VNDB and have none. */
export const traits = [
  ['i22', 'Hair', 'Long'],
  ['i90002', 'Hair', 'Ribbon'],
  ['i110', 'Eyes', 'Blue'],
  ['i515', 'Personality', 'Kind'],
  ['i1159', 'Personality', 'Curious'],
  ['i90006', 'Role', 'Astronomy Club Member'],
  ['i3439', 'Engages in', 'Stargazing'],
].map(([id, group_name, name]) => ({ id, group_name, name, spoiler: 0, lie: false, sexual: false }));

/** One work comes in two editions; the bonus belongs to the limited one. */
export const twoEditions = { work: 'v900005', limited: '初回限定版', holds: /特典|ドラマCD/ };

export const calendarTitles = [
  '冬空のレクイエム',
  '恋するパティシエール',
  'ミステリア号の七日間',
  'ねこみみ図書館',
  '竜と眠る姫',
  'アクアリウムの君',
  '蜜柑色の放課後',
  '無人駅のマーメイド',
  '聖夜のクラウンメイデン',
  'オーロラの約束',
  '妖精郷の訪問者',
  '時計塔のロンド',
];
