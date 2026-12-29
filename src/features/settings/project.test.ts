import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../../core/version';
import { feedbackUrl } from './project';

describe('feedbackUrl', () => {
  it('fills in the versions and systems, and nothing else', () => {
    const url = new URL(
      feedbackUrl('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', { version: '0.6.8', platform: 'linux' }),
    );
    expect(url.origin + url.pathname).toBe('https://github.com/llpgf/galroon/issues/new');
    expect([...url.searchParams.keys()]).toEqual(['body']);
    expect(url.searchParams.get('body')).toBe(
      `\n\n---\nGalroon ${APP_VERSION} (web page, Mac)\nCore 0.6.8 (linux)`,
    );
  });
  it('leaves out what is not known', () => {
    expect(new URL(feedbackUrl('Unknown')).searchParams.get('body')).toBe(
      `\n\n---\nGalroon ${APP_VERSION} (web page)`,
    );
  });
});
