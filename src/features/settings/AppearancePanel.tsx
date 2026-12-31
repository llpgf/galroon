import { useTranslation } from 'react-i18next';
import { usePreferences } from '../../app/preferences';
import { TEXT_SIZES, setTextSize, useTextSize, type TextSize } from '../../app/textSize';
import type { ThemeChoice } from '../../app/themeChoice';
import { isDesktop } from '../../core/api';
import { readStored, writeStored } from '../../core/storage';
import { LANGUAGES, shownLanguage } from '../../i18n/languages';
import { Button } from '../../ui/Button';
import { Segmented } from '../../ui/Segmented';
import { SettingsGroup, SettingsRow, Switch } from './parts';

const LANGUAGE = 'galroon.language';
const THEMES: [ThemeChoice, string][] = [
  ['system', 'system'],
  ['light', 'themeLight'],
  ['dark', 'themeDark'],
];

export function AppearancePanel() {
  const { t, i18n } = useTranslation();
  const textSize = useTextSize();
  const {
    theme,
    setTheme,
    nameMode,
    setNameMode,
    titleMode,
    setTitleMode,
    safe,
    setSafe,
    hideRated,
    setHideRated,
    hideText,
    setHideText,
    reviewVisibility,
    finishReview,
  } = usePreferences();
  return (
    <>
      <SettingsGroup title={t('settingsLook')}>
        <SettingsRow id="theme" title={t('themeSetting')}>
          <Segmented
            className="theme-choice"
            label={t('themeSetting')}
            value={theme}
            onChange={setTheme}
            options={THEMES.map(([value, key]) => ({
              value,
              label: (
                <>
                  <span className="theme-preview" data-look={value} aria-hidden="true">
                    <i />
                    <i />
                  </span>
                  {t(key)}
                </>
              ),
            }))}
          />
        </SettingsRow>
        {isDesktop && (
          <SettingsRow id="text-size" title={t('textSize')} hint={t('textSizeHint')}>
            <select
              aria-label={t('textSize')}
              value={textSize}
              onChange={e => setTextSize(Number(e.target.value) as TextSize)}
            >
              {TEXT_SIZES.map(size => (
                <option key={size} value={size}>
                  {size}%
                </option>
              ))}
            </select>
          </SettingsRow>
        )}
        <SettingsRow id="language" title={t('language')}>
          <select
            aria-label={t('language')}
            value={readStored(LANGUAGE) || 'system'}
            onChange={e => {
              const choice = e.target.value === 'system' ? null : e.target.value;
              writeStored(LANGUAGE, choice);
              void i18n.changeLanguage(shownLanguage(choice));
            }}
          >
            <option value="system">{t('system')}</option>
            {LANGUAGES.map(({ code, name }) => (
              <option key={code} value={code} lang={code}>
                {name}
              </option>
            ))}
          </select>
        </SettingsRow>
        {reviewVisibility && (
          <SettingsRow title={t('visibilityReview')} hint={t('visibilityReviewHint')}>
            <Button size="s" onClick={() => finishReview(false)}>
              {t('visibilityKeep')}
            </Button>
            <Button size="s" onClick={() => finishReview(true)}>
              {t('visibilityShow')}
            </Button>
          </SettingsRow>
        )}
        <SettingsRow id="safe" title={t('safeMode')} hint={t('safeHint')}>
          <Switch aria-label={t('safeMode')} checked={safe} onChange={setSafe} />
        </SettingsRow>
        <SettingsRow id="hide-rated" title={t('hideRated')} hint={t('hideRatedHint')}>
          <Switch aria-label={t('hideRated')} checked={hideRated} onChange={setHideRated} />
        </SettingsRow>
        <SettingsRow id="hide-text" title={t('hideText')} hint={t('hideTextHint')}>
          <Switch aria-label={t('hideText')} checked={hideText} onChange={setHideText} />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('settingsNames')}>
        <SettingsRow id="titles" title={t('titleDisplay')} hint={t('titleDisplayHint')}>
          <Segmented
            label={t('titleDisplay')}
            value={titleMode}
            onChange={setTitleMode}
            options={[
              { value: 'display', label: t('displayTitle') },
              { value: 'original', label: t('originalTitleChoice') },
            ]}
          />
        </SettingsRow>
        <SettingsRow id="names" title={t('nameDisplay')} hint={t('nameDisplayHint')}>
          <Segmented
            label={t('nameDisplay')}
            value={nameMode}
            onChange={setNameMode}
            options={[
              { value: 'romanized', label: t('nameRomanized') },
              { value: 'original', label: t('nameOriginal') },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
