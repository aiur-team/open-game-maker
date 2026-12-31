import { expect, test } from '@playwright/test';

import { openShell } from './support/editor-shell';

// Send appears with the first letter. It must be at its full size and place from its first frame: a creator who
// pastes and taps at once, or taps where Send always is, would otherwise hit the box beside a growing sliver.
test.use({ serviceWorkers: 'block', reducedMotion: 'no-preference' });
test.skip(({ isMobile }) => isMobile, 'Sets its own viewport.');

test('Send keeps its size and place while it appears', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openShell(page, 'Goblin Cellar');
  const composer = page.locator('#edit-chat aiur-composer');
  await composer.locator('textarea').click();
  const boxes = await composer.evaluate(async (element) => {
    const root = element.shadowRoot!;
    const input = root.querySelector('textarea')!;
    const send = root.querySelector<HTMLElement>('[part="send"]')!;
    const card = root.querySelector<HTMLElement>('[part="card"]')!;
    const frame = () => new Promise(requestAnimationFrame);
    // Send's size and its place in the box: the page around the box may still settle after the tap on the input.
    const box = () => {
      const [own, around] = [send.getBoundingClientRect(), card.getBoundingClientRect()];
      return {
        width: own.width,
        height: own.height,
        right: around.right - own.right,
        bottom: around.bottom - own.bottom,
      };
    };
    input.value = 'M';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    const seen = [box()];
    for (let i = 0; i < 4; i++) {
      await frame();
      seen.push(box());
    }
    await Promise.all(send.getAnimations({ subtree: true }).map((animation) => animation.finished));
    return { seen, rest: box() };
  });
  expect(boxes.rest.width).toBeGreaterThan(30);
  for (const seen of boxes.seen) expect(seen).toEqual(boxes.rest);
});
