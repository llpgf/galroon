// Photographs every main screen of the demo collection. The pictures are the review evidence for UI changes;
// the assertions guard against blank, broken or horizontally scrolling pages, and against what `audit.ts` looks for.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { audit } from './audit.ts';
import { SCREENS } from './screens.ts';
import { ORIGIN, connect, setStage, type Stage } from './stage.ts';

const OUT = process.env.GALROON_UI_OUT || 'test-output/ui';
// Each picture stands alone, so the parts of a CI run can share them out.
test.describe.configure({ mode: 'parallel' });
let stage: Stage;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'screens');
});
test.afterAll(() => stage?.stop());

for (const shot of SCREENS) {
  test(shot.name, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: shot.width, height: shot.height },
      colorScheme: shot.theme,
      locale: shot.language,
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await connect(page, stage.core, shot.language);
    await page.goto(ORIGIN + '/');
    await page.getByRole('navigation').first().waitFor();
    await shot.go(page, stage.core);
    // Pictures load as they come near the screen; walk a tall page once so a full-page shot has them all.
    if (shot.full) {
      await page.evaluate(async () => {
        for (let y = 0; y < document.documentElement.scrollHeight; y += 700) {
          window.scrollTo(0, y);
          await new Promise(resolve => setTimeout(resolve, 120));
        }
        window.scrollTo(0, 0);
      });
    }
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(900);
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({
      path: join(OUT, `${shot.name}.jpg`),
      type: 'jpeg',
      quality: 82,
      fullPage: shot.full,
    });
    expect(await page.evaluate(audit, shot.width < 700), 'hard to read, press or name').toEqual([]);
    expect(errors).toEqual([]);
    const sticksOut = await page.evaluate(() => {
      const edge = document.documentElement.clientWidth + 1;
      if (document.documentElement.scrollWidth <= edge) return [];
      return [...document.querySelectorAll('body *')]
        .filter(e => e.getBoundingClientRect().right > edge)
        .map(e => `${e.tagName}.${e.getAttribute('class')} to ${e.getBoundingClientRect().right}`);
    });
    expect(sticksOut, 'page scrolls sideways').toEqual([]);
    await context.close();
  });
}
