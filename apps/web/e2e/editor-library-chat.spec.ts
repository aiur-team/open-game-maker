import { expect, test, type Locator } from '@playwright/test';

import { openShell } from './support/editor-shell';

/* #3828: the message bar lay over the lowest buttons of the editor. */

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

/** Whether a press on the button's middle reaches it. */
const reachable = (button: Locator) =>
  button.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [390, 844],
] as const)
  test(`the message bar stands clear of the cards at ${width}x${height}`, async ({ page, isMobile }, info) => {
    test.skip(isMobile !== width < 700, 'one project for each size');
    await page.setViewportSize({ width, height });
    await openShell(page, 'Goblin Cellar');
    await expect(page.locator('#edit-chat.library-composer aiur-composer')).toBeVisible();
    await info.attach(`cards-${width}x${height}`, { body: await page.screenshot(), contentType: 'image/png' });
    const cards = page.locator('.ev .tiles button');
    await expect(cards.first()).toBeVisible();
    for (const card of await cards.all()) {
      await card.scrollIntoViewIfNeeded();
      await expect.poll(() => reachable(card), (await card.getAttribute('aria-label')) ?? '').toBe(true);
    }
  });
