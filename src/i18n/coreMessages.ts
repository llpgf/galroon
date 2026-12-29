// What the app says for each code Core sends with an error or a stored reason (crates/core/src/say.rs).
// A new code needs one line in every locales/core.*.ts; the type check names the ones that are missing.
import catalogue from '../core/coreMessages.json';

export type CoreCode = keyof typeof catalogue;

// English shows Core's own sentence, which can say more than the code, except where these read better in the app.
const en: Partial<Record<CoreCode, string>> = {
  device_identity_invalid:
    "This collection folder's device identity (device.json) belongs to another computer or operating system. To move a collection, use Settings → Backup & restore, or close the app, move device.json aside and reopen.",
  revision_conflict: 'This item was changed on another device. Reload it.',
};

const codes = Object.keys(catalogue) as CoreCode[];
/** The texts of the app together with those for Core's codes. */
export const withCore = <T extends object>(words: T, texts: Partial<Record<CoreCode, string>>) => ({
  ...words,
  ...Object.fromEntries(codes.map(code => [`core_${code}`, texts[code] ?? '{{message}}'])),
});
export const withCoreEn = <T extends object>(words: T) => withCore(words, en);
