import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { isDesktop } from '../../core/api';
import { shortcut } from '../../ui/SearchPill';
import { SettingsGroup, SettingsRow } from './parts';

/** Each row: what it does, then the ways to do it, each a list of keys pressed one after another or as a pair. */
type Shortcut = [string, string[][]];
const groups = (): [string, Shortcut[]][] => [
  [
    'shortcutsEverywhere',
    [
      ['shortcutSearch', [[shortcut('K')], ['/']]],
      ['shortcutClose', [['Esc']]],
      ...(isDesktop
        ? ([
            ['shortcutLarger', [[shortcut('+')]]],
            ['shortcutSmaller', [[shortcut('−')]]],
            ['shortcutNormal', [[shortcut('0')]]],
          ] as Shortcut[])
        : []),
    ],
  ],
  [
    'shortcutsInSearch',
    [
      ['shortcutMove', [['↑', '↓']]],
      ['shortcutOpen', [['Enter']]],
      ['shortcutOpenFolder', [[shortcut('Enter')]]],
      ['shortcutOnline', [['Shift Enter']]],
    ],
  ],
  [
    'shortcutsInCollection',
    [
      ['shortcutChoose', [['X']]],
      ['shortcutChooseRange', [['Shift X']]],
      ['shortcutTags', [['T']]],
      ['shortcutProgress', [['S']]],
      ['shortcutList', [['L']]],
      ['shortcutRemove', [['Delete']]],
      ['shortcutTagsUndo', [[shortcut('Z')]]],
    ],
  ],
  [
    'shortcutsInMatching',
    [
      ['shortcutMatchMove', [['↑', '↓']]],
      ['shortcutMatchAccept', [['Enter']]],
      ['shortcutMatchLater', [['L']]],
      ['shortcutMatchSearch', [['/']]],
    ],
  ],
];

export function ShortcutsPanel() {
  const { t } = useTranslation();
  return (
    <>
      {groups().map(([title, rows]) => (
        <SettingsGroup key={title} title={t(title)}>
          {rows.map(([name, ways]) => (
            <SettingsRow key={name} title={t(name)}>
              {ways.map((keys, index) => (
                <Fragment key={keys.join()}>
                  {index > 0 && <span className="hint">{t('shortcutOr')}</span>}
                  <span className="set-keys">
                    {keys.map(key => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </span>
                </Fragment>
              ))}
            </SettingsRow>
          ))}
        </SettingsGroup>
      ))}
    </>
  );
}
