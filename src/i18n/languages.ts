/** The languages of the interface, each by its own name. */
export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'zh-TW', name: '繁體中文' },
  { code: 'zh-CN', name: '简体中文' },
  { code: 'ja', name: '日本語' },
] as const;
export type Language = (typeof LANGUAGES)[number]['code'];

/** The interface language that serves what a device asks for, such as zh-Hant-HK or ja-JP, if one does. */
function served(value: string): Language | undefined {
  let wanted: Intl.Locale;
  try {
    // Fills in the script, which tells the two ways to write Chinese apart: zh-HK is Hant, zh-SG is Hans.
    wanted = new Intl.Locale(value.replaceAll('_', '-')).maximize();
  } catch {
    return;
  }
  if (wanted.language === 'zh') return wanted.script === 'Hant' ? 'zh-TW' : 'zh-CN';
  return LANGUAGES.find(language => language.code === wanted.language)?.code;
}
export const resolveLanguage = (value: string): Language => served(value) || 'en';
/** The language to show: the one chosen here, else the first the system asks for that the interface has. */
export function shownLanguage(chosen: string | null): Language {
  if (chosen) return resolveLanguage(chosen);
  const wanted = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const value of wanted) {
    const language = served(value);
    if (language) return language;
  }
  return 'en';
}

const WORDS: Record<string, () => Promise<{ default: Record<string, string> }>> = {
  'zh-TW': () => import('./locales/zh-TW'),
  'zh-CN': () => import('./locales/zh-CN'),
  ja: () => import('./locales/ja'),
};
/** Fetches the words of a language for i18next. Over a weak connection it asks twice before it settles for English. */
export function loadWords(
  language: string,
  _namespace: string,
  done: (error: Error | null, words: Record<string, string> | null) => void,
) {
  const load = WORDS[language];
  if (!load) return done(new Error(`No words for ${language}`), null);
  load()
    .catch(() => new Promise(again => setTimeout(again, 1000)).then(load))
    .then(
      words => done(null, words.default),
      (error: Error) => done(error, null),
    );
}

/** A language by its own name, or as the interface calls it when it is none of ours. */
export function languageName(code: string, locale: string) {
  const own = LANGUAGES.find(language => language.code === code)?.name;
  if (own) return own;
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
}
