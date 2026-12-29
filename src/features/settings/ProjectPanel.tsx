import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { revealInFolder, type CollectionContext } from '../../core/api';
import { Button } from '../../ui/Button';
import { useToast } from '../../ui/Feedback';
import { PathText, plainPath } from '../../ui/PathText';
import { COMPONENTS_URL, LICENSE_URL, PROJECT, feedbackUrl } from './project';
import { CopyButton, SettingsGroup, SettingsRow, messageOf } from './parts';

function Out({ href, label, children }: { href: string; label?: string; children: string }) {
  return (
    <a className="btn btn-secondary btn-m" href={href} target="_blank" rel="noreferrer" aria-label={label}>
      {children}
      <ExternalLink size={14} aria-hidden="true" />
    </a>
  );
}

/** Where to say that something is wrong or missing. */
export function FeedbackRow({ core }: { core?: CollectionContext['core'] }) {
  const { t } = useTranslation();
  return (
    <SettingsRow id="feedback" title={t('feedback')} hint={t('feedbackHint')}>
      <Out
        href={feedbackUrl(
          navigator.userAgent,
          core && { version: core.version, platform: core.device.platform },
        )}
      >
        {t('feedbackGive')}
      </Out>
    </SettingsRow>
  );
}

/** Whose work this is, under which terms, and where it keeps what it knows. */
export function ProjectPanel({ folder }: { folder?: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const fail = (message: string) => toast(message);
  return (
    <SettingsGroup title={t('project')}>
      <SettingsRow id="homepage" title={t('projectHome')} hint={PROJECT}>
        <Out href={'https://' + PROJECT}>{t('projectOpen')}</Out>
      </SettingsRow>
      <SettingsRow
        id="license"
        title={t('projectLicense')}
        hint="GPL-3.0 · Copyright (C) 2026 llpgf and Galroon contributors"
      >
        <Out href={LICENSE_URL} label={t('projectLicenseRead')}>
          {t('projectRead')}
        </Out>
      </SettingsRow>
      <SettingsRow id="components" title={t('projectComponents')} hint={t('projectComponentsHint')}>
        <Out href={COMPONENTS_URL} label={t('projectComponentsRead')}>
          {t('projectRead')}
        </Out>
      </SettingsRow>
      {folder && (
        <SettingsRow id="data-folder" title={t('dataFolder')} hint={<PathText path={folder} />}>
          <CopyButton text={plainPath(folder)} onError={fail} />
          <Button onClick={() => void revealInFolder(plainPath(folder)).catch(e => fail(messageOf(e)))}>
            {t('openFolder')}
          </Button>
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
