import { expect, test, type Page } from '@playwright/test';

/* #3401: the host's default diamond (top, left, right, bottom) and a set's primary, on a phone. */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const screens = {
  portrait: { width: 390, height: 844, insets: { top: 32, bottom: 20, left: 0, right: 0 } },
  landscape: { width: 844, height: 390, insets: { top: 0, bottom: 18, left: 36, right: 36 } },
};
const games = {
  /* A game that declares button actions and no control set. */
  default: {
    inputs: { actions: { move: 'stick', jump: 'button', use: 'button', run: 'button', attack: 'button' } },
    actions: ['jump', 'use', 'run', 'attack'],
  },
  /* House of Loki's ask: the default diamond, attack at the bottom and bigger. */
  primary: {
    inputs: {
      actions: { move: 'stick', a: 'button', b: 'button', l: 'button', r: 'button' },
      controls: {
        gameplay: {
          layout: 'stick',
          stick: 'move',
          buttonLayout: 'diamond',
          buttons: [
            { action: 'a', icon: 'attack', label: 'Attack', behavior: 'tap', primary: true, slot: 'bottom' },
            { action: 'b', icon: 'jump', label: 'Jump', behavior: 'tap' },
            { action: 'l', icon: 'roll', label: 'Roll', behavior: 'tap' },
            { action: 'r', icon: 'use', label: 'Use', behavior: 'tap' },
          ],
        },
      },
    },
    actions: ['b', 'l', 'r', 'a'],
  },
} as const;

type Box = { x: number; y: number; width: number; height: number };

async function open(page: Page, screen: (typeof screens)[keyof typeof screens], inputs: object): Promise<void> {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  );
  await page.setViewportSize(screen);
  await page.goto('/');
  await page.evaluate(() => {
    const meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
    document.head.append(meta);
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: screen.insets });
  await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
  await page.evaluate((declared) => {
    const overlay = window.__host.frame.overlay;
    overlay.setInputs(declared as Parameters<typeof overlay.setInputs>[0], 'stick');
    overlay.setLayout('gameplay');
  }, inputs);
}

for (const [orientation, screen] of Object.entries(screens))
  for (const [name, game] of Object.entries(games))
    test(`${name} diamond, phone ${orientation}`, async ({ page }, info) => {
      await open(page, screen, game.inputs);
      const rects: Box[] = [];
      for (const action of game.actions) {
        const rect = await page.locator(`[data-action="${action}"]`).boundingBox();
        expect(rect).not.toBeNull();
        rects.push(rect!);
      }
      const [top, left, right, bottom] = rects.map((rect) => ({
        x: rect!.x + rect!.width / 2,
        y: rect!.y + rect!.height / 2,
      }));
      /* A true diamond: top over bottom, left and right level, all 60px from the centre. */
      expect(top!.x).toBeCloseTo(bottom!.x);
      expect(left!.y).toBeCloseTo(right!.y);
      expect(right!.x - left!.x).toBeCloseTo(120);
      expect(bottom!.y - top!.y).toBeCloseTo(120);
      expect(rects[3]!.width).toBe(name === 'primary' ? 72 : 56);
      for (const rect of rects) {
        expect(rect.x + rect.width).toBeLessThanOrEqual(screen.width - screen.insets.right);
        expect(rect.y + rect.height).toBeLessThanOrEqual(screen.height - screen.insets.bottom);
        for (const other of rects)
          if (other !== rect)
            expect(
              rect.x + rect.width <= other.x ||
                other.x + other.width <= rect.x ||
                rect.y + rect.height <= other.y ||
                other.y + other.height <= rect.y,
            ).toBe(true);
      }
      await page.screenshot({ path: info.outputPath(`${name}-${orientation}.png`) });
    });
