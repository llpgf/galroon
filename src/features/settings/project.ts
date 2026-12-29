import { thisDevice } from '../../app/OutsideLogin';
import { isDesktop } from '../../core/api';
import { APP_VERSION } from '../../core/version';

export const PROJECT = 'github.com/llpgf/galroon';
export const LICENSE_URL = `https://${PROJECT}/blob/master/LICENSE`;
export const COMPONENTS_URL = `https://${PROJECT}/blob/master/third-party/README.md`;

/** A new GitHub issue that already says which versions run where. Names of devices and collections stay out. */
export function feedbackUrl(agent: string, core?: { version: string; platform: string }) {
  const system = thisDevice(agent);
  const lines = [
    `Galroon ${APP_VERSION} (${[isDesktop ? 'desktop app' : 'web page', system].filter(Boolean).join(', ')})`,
    ...(core ? [`Core ${core.version} (${core.platform})`] : []),
  ];
  return `https://${PROJECT}/issues/new?body=${encodeURIComponent('\n\n---\n' + lines.join('\n'))}`;
}
