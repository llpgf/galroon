# Translating VNDB tag and trait names

Names are labels on small chips and in charts of a visual novel library: short, neutral, instantly understood by players of galgames. `en` is only the source; output `zh-TW`, `zh-CN` and `ja`.

- Use the word that the community of each language really uses (萌屬性, 攻略對象, 声優, 前戯), not a word-for-word rendering. Read the category and the short description: `Short` is a hair length under Hair and a body height under Body.
- As short as is clear: usually 2 to 8 characters in Chinese. No explanations, no trailing punctuation, no English in brackets. Proper names and abbreviations that players use stay (ADV, NVL, BGM, Live2D, RPG).
- `zh-TW` is Taiwanese usage in Traditional characters: 程式, 影片, 軟體, 螢幕, 滑鼠, 網路, 計程車, 品質. `zh-CN` is mainland usage in Simplified characters: 程序, 视频, 软件, 屏幕, 鼠标, 网络, 出租车, 质量. Never mix the character sets.
- `ja` uses the Japanese term, in kanji and kana as players write it (金髪, ツンデレ, 処女). Japanese terms are the originals of many VNDB names.
- Brackets, where needed, are full width in all three: （）.
- Names within one list must differ from each other within each language, unless the English is a plain synonym.
- Sexual names get the ordinary, matter-of-fact term. Not coarser than the English, not a euphemism that hides the meaning.

## Fixed words

| en | zh-TW | zh-CN | ja |
| --- | --- | --- | --- |
| Protagonist | 主角 | 主角 | 主人公 |
| Heroine (female love interest) | 女主角 | 女主角 | ヒロイン |
| Hero (male love interest) | 男主角 | 男主角 | ヒーロー |
| Support Character | 配角 | 配角 | サブキャラ |
| X Protagonist / Heroine / Hero / Support Character | X主角 / X女主角 / X男主角 / X配角 | X主角 / X女主角 / X男主角 / X配角 | X主人公 / Xヒロイン / Xヒーロー / Xサブキャラ |
| Protagonist's X as a Heroine | 女主角是主角的X | 女主角是主角的X | ヒロインが主人公のX |
| Only X Heroines | 女主角全是X | 女主角全是X | ヒロインが全員X |
| Male / Female Protagonist | 男性主角 / 女性主角 | 男性主角 / 女性主角 | 男性主人公 / 女性主人公 |
| Ending | 結局 | 结局 | エンド |
| Route | 路線 | 路线 | ルート |
| Student | 學生 | 学生 | 学生 |
| High School | 高中 | 高中 | 高校 |
| Middle School | 國中 | 初中 | 中学校 |
| Elementary School | 小學 | 小学 | 小学校 |
| University | 大學 | 大学 | 大学 |
| Club | 社團 | 社团 | 部活 |
| Student Council | 學生會 | 学生会 | 生徒会 |
| Kouhai / Senpai | 後輩 / 前輩 | 后辈 / 前辈 | 後輩 / 先輩 |
| Younger Sister / Older Sister | 妹妹 / 姊姊 | 妹妹 / 姐姐 | 妹 / 姉 |
| Younger Brother / Older Brother | 弟弟 / 哥哥 | 弟弟 / 哥哥 | 弟 / 兄 |
| Childhood Friend | 青梅竹馬 | 青梅竹马 | 幼馴染 |
| Shrine Maiden / Maid / Nun | 巫女 / 女僕 / 修女 | 巫女 / 女仆 / 修女 | 巫女 / メイド / シスター |
| Tsundere, Yandere, Kuudere, Dandere | 傲嬌、病嬌、冷嬌、默嬌 | 傲娇、病娇、冷娇、默娇 | ツンデレ、ヤンデレ、クーデレ、ダンデレ |
| Loli / Shota (body type) | 蘿莉 / 正太 | 萝莉 / 正太 | ロリ / ショタ |
| Small / Medium / Big / Huge Breasts | 貧乳 / 普通胸部 / 巨乳 / 爆乳 | 贫乳 / 普通胸部 / 巨乳 / 爆乳 | 貧乳 / 普乳 / 巨乳 / 爆乳 |
| Rape | 強姦 | 强奸 | レイプ |
| Incest | 近親相姦 | 近亲相奸 | 近親相姦 |
| Threesome | 3P | 3P | 3P |
| Group Sex | 群交 | 群交 | 乱交 |
| Blowjob / Boobjob / Handjob / Footjob | 口交 / 乳交 / 手交 / 足交 | 口交 / 乳交 / 手交 / 足交 | フェラ / パイズリ / 手コキ / 足コキ |
| Cowgirl / Missionary / Doggy Style / Sitting Sex | 騎乘位 / 正常位 / 後背位 / 坐位 | 骑乘位 / 正常位 / 后背位 / 坐位 | 騎乗位 / 正常位 / 後背位 / 座位 |
| Defloration | 破處 | 破处 | 処女喪失 |
| Nukige / Moege / Nakige / Utsuge | 拔作 / 萌作 / 催淚作 / 鬱作 | 拔作 / 萌作 / 催泪作 / 郁作 | 抜きゲー / 萌えゲー / 泣きゲー / 鬱ゲー |
| Engages in / Subject of | 主動 / 承受 | 主动 / 承受 | する側 / される側 |

## The table

`crates/core/src/translation/terms.tsv` holds one line per name: VNDB's id, VNDB's name, `zh-TW`, `zh-CN`, `ja`, separated by tabs. Core builds it in. `python3 tools/term-names/fetch.py` lists what VNDB has added or renamed since.

## Original names from stores and older imports

`store-tags.tsv` uses three tab-separated fields. They are the original key (`n:` followed by the Japanese name), Traditional Chinese and Simplified Chinese. The Japanese interface shows the original. Match the exact genre strings Core imports, including punctuation.

- Run `python3 tools/term-names/dlsite.py` to compare the Japanese genre lists for maniax, home, pro and soft. Keep older labels such as 陵辱 for previously imported works.
- Steam supplies Japanese genre descriptions through `appdetails?l=japanese`. The table includes game genres observed there. スポーツ shares the DLsite entry and RPG already has a VNDB entry.
- When VNDB renames a tag, retain the old spelling in `FORMER_TAGS` in `terms.rs` under the same ID. A collection can contain both spellings.
