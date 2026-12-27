// The demo collection is described partly in Chinese and partly in English. The pictures of the guides use one
// language each, so what they show is replaced on its way to the page. Longer sentences come first.
import { crowdedDescription, works } from './demo/catalog.ts';

const inJson = (text: string) => JSON.stringify(text).slice(1, -1);
/** The stand-in VNDB gives this work the long English text of another one. */
const second = works[1].description;
export const CHINESE: [string, string][] = [
  [inJson(crowdedDescription), second],
  ['天文部最後の夏', '天文部最後的夏天'],
];

export const ENGLISH: [string, string][] = [
  [
    inJson(crowdedDescription),
    'In a city where the rain never stops, a piano tuner receives a score with no sender.',
  ],
  [second, 'In a city where the rain never stops, a piano tuner receives a score with no sender.'],
  [
    works[0].description,
    'The last summer of the astronomy club: five friends promise to find a forgotten star before the meteors come.',
  ],
  [works[2].description, 'A seaside station about to close, and the girl who gets off there every evening.'],
  [works[3].description, 'A photo studio in a town of snow keeps one roll of film that was never developed.'],
  [
    works[4].description,
    'The fox who guards a thousand-year cherry tree loses her name on the eve of her wedding.',
  ],
  [works[8].description, 'A songstress who cannot sing, and the clockmaker who wants to make her cry.'],
  [works[13].description, 'The witch of the forest takes on an apprentice who cannot do anything.'],
  [works[25].description, 'A patisserie that only opens after midnight, and takes secrets as payment.'],
  [works[5].description, 'A detective who hears the music of the dead, and a pianist without a shadow.'],
  [
    works[6].description,
    'A boy back in the countryside for the summer, and four girls among the sunflowers.',
  ],
  [
    works[7].description,
    'Once a year, the lantern festival lets you say one sentence to someone who has died.',
  ],
  [works[9].description, 'Every day after school, time turns back by thirty minutes.'],
  [works[10].description, 'The bell of the monastery rings only when the moon is full.'],
  [works[11].description, 'Late at night, the radio carries your own voice from ten years on.'],
  [works[12].description, 'The last pilot of a floating city, and her resistance.'],
  [works[14].description, 'The wind chime of an old bookshop says what its customers really think.'],
  [works[15].description, 'On the first day at a new school, she says: long time no see.'],
  [works[16].description, 'A planetarium on the seabed, where someone still sells tickets every day.'],
  [works[17].description, 'The last train ends at a station that is on no map.'],
  [works[18].description, 'What happened on the day that was torn off the calendar?'],
  [works[19].description, 'Half a year of repairing an old observatory, and four confessions.'],
  [works[20].description, 'Her memory starts over with the first snow.'],
  [works[21].description, 'Two people who look after the last library in the world.'],
  [works[22].description, 'The new neighbour avoids the sun and keeps looking at your neck.'],
  [works[23].description, 'In the rainy season, she appears only on days when it rains.'],
  [works[24].description, 'A young captain and a compass that talks.'],
  [works[26].description, 'When it sings for the second time, the dream comes true.'],
  [works[27].description, 'On a platform that does not exist stands a girl who does not exist.'],
  [works[28].description, 'A detective agency of young ladies, and once again no case today.'],
  [works[29].description, 'The last years of Edo, one umbrella, and the story of two people.'],
  [works[30].description, 'Four gods, four seasons, one shrine.'],
  [works[31].description, 'A painter who cannot paint yellow, and a girl in a yellow apron.'],
  [works[32].description, 'The last performance at a concert hall of winter.'],
  [
    works[33].description,
    'After seven years in the servers, she says for the first time that she is sleepy.',
  ],
  [works[34].description, 'A class of thirty-three, and thirty-four people in the photograph.'],
  [works[35].description, 'A greenhouse whose flowers open only in moonlight.'],
  [
    '平安夜失蹤的王冠，與自稱是聖誕老人學徒的少女。',
    'A crown that went missing on Christmas Eve, and a girl who calls herself an apprentice of Santa.',
  ],
  ['十年後的平安夜，王冠再次失蹤。', 'Ten years later, on Christmas Eve, the crown is gone again.'],
  ['總是笑著說「沒關係」的人。', 'Always smiles and says it is fine.'],
  ['虛構的製作人員。', 'A made-up member of staff.'],
  ['虛構的品牌。', 'A made-up studio.'],
  ['序章稍慢，過了第二天就停不下來。', 'A slow prologue, then impossible to put down.'],
  ['光聽原聲帶就值得收藏。', 'Worth it for the soundtrack alone.'],
  ['蟬聲、海邊與天台。', 'Cicadas, the sea and the school roof.'],
  ['推薦給新手的第一部', 'A first one for newcomers'],
  ['短篇，一個晚上讀完', 'Short, read in one evening'],
  ['今年想玩的', 'To play this year'],
  ['夏天要玩的', 'For the summer'],
  ['通關又喜歡', 'Finished and loved'],
  ['音樂神作', 'Great music'],
  ['等特價', 'Waiting for a sale'],
  ['年度最愛', 'Best of the year'],
  ['等中文化', 'Waiting for a translation'],
  ['書房的桌機', 'Study PC'],
  ['客廳的平板', 'Living-room tablet'],
  ['朋友的筆電', 'A friend’s laptop'],
  ['臥室的筆電', 'Bedroom laptop'],
];
