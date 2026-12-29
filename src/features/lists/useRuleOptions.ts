import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { originalName, useTerms } from '../../ui/terms';
import type { Options } from './smartLists';

const LANGUAGES = ['ja', 'en', 'zh', 'zh-Hans', 'zh-Hant', 'ko', 'fr', 'de', 'es', 'ru'];
/** The values each rule field can take. A part that can't be read (a viewer may not) just has no names. */
export function useRuleOptions(generation: number, active = true) {
  const { t, i18n } = useTranslation();
  const terms = useTerms();
  const [remote, setRemote] = useState<Options | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    const none = () => [];
    void Promise.all([
      api<{ id: string; name: string }[]>('/custom-tags').catch(none),
      api<{ id: string; label: string }[]>('/roots').catch(none),
      api<Options>('/smart-lists/options').catch(() => ({})),
    ]).then(([tags, roots, relations]) => {
      if (live)
        setRemote({
          ...relations,
          personal_tags: tags,
          related_personal_tags: tags,
          source_locations: roots.map(root => ({ id: root.id, name: root.label })),
        });
    });
    return () => {
      live = false;
    };
  }, [generation, active]);
  const named = (prefix: string, ids: string[]) =>
    ids.map(id => ({ id, name: t(prefix + id, { defaultValue: id }) }));
  const options: Options = {
    ...remote,
    source_tags: (remote?.source_tags || []).map(tag => {
      const name = terms.tag(tag.name);
      return { ...tag, name, original: originalName(name, tag.name) };
    }),
    status: named('', ['none', 'backlog', 'playing', 'completed', 'on_hold', 'dropped']),
    favorite: named('smartFavorite_', ['true', 'false']),
    organizing_state: named('smartOrganization_', ['organized', 'unorganized', 'pending', 'partial']),
    matching_state: named('smartState_', ['matched', 'unmatched']),
    confirmed_languages: named('smartLanguage_', LANGUAGES),
    platforms: named('', ['Windows', 'Linux', 'macOS']),
    availability: named('smartState_', ['available', 'offline', 'missing', 'unverified']),
  };
  return { options, ready: remote !== null, locale: i18n.language };
}
