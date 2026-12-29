import type { TFunction } from 'i18next';
import catalogue from './coreMessages.json';

/** A sentence from Core, with the code and parts that newer Cores send along. */
export type CoreMessage = { message: string; code?: string; params?: Record<string, string> };

// Texts that an older Core sent, or that a finished task left in the catalog, carry no code. They are looked up by
// their English text in the same list Core keeps, where `{name}` stands for a part that varies.
const whole = new Map<string, string>();
const patterns: { code: string; names: string[]; pattern: RegExp }[] = [];
for (const [code, texts] of Object.entries(catalogue))
  for (const text of texts) {
    if (!text.includes('{')) {
      whole.set(text, code);
      continue;
    }
    const names: string[] = [];
    const pattern = text.split(/\{(\w+)\}/).map((part, i) => {
      if (i % 2 === 0) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      names.push(part);
      return '(.*?)';
    });
    patterns.push({ code, names, pattern: new RegExp(`^${pattern.join('')}$`, 's') });
  }
function recognise(message: string): Pick<CoreMessage, 'code' | 'params'> {
  const code = whole.get(message);
  if (code) return { code };
  for (const { code, names, pattern } of patterns) {
    const found = pattern.exec(message);
    if (found) return { code, params: Object.fromEntries(names.map((name, i) => [name, found[i + 1]])) };
  }
  return {};
}

/** The code that came with a sentence, or the one an older Core's sentence stands for. */
export const coreCode = (message: string, sent?: string) => sent ?? recognise(message).code;
/** What an error from Core is about. Its text can be in any language by now, so nothing should look at that. */
export const errorCode = (error: unknown) =>
  error instanceof Error ? coreCode(error.message, (error as { code?: string }).code) : undefined;
/** Core's sentence in the interface language, or as Core wrote it when nobody has translated it. */
export function coreMessage(t: TFunction, sent: CoreMessage): string {
  const known = sent.code && Object.hasOwn(catalogue, sent.code) ? sent : recognise(sent.message);
  if (!known.code) return sent.message;
  return t(`core_${known.code}`, { ...known.params, message: sent.message, defaultValue: sent.message });
}
export function coreText(t: TFunction, message: string | null | undefined): string {
  return message ? coreMessage(t, { message }) : '';
}
