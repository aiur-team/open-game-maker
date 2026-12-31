import { expect, test, type Page } from '@playwright/test';

/* Two buttons at the left and three at the right stand in one row on every screen; two and two stay as they were. */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const names = ['left', 'right', 'hold', 'rotate', 'drop'];
const set = (actions: string[]) => ({
  actions: Object.fromEntries(actions.map((action) => [action, 'button'])),
  controls: {
    gameplay: {
      layout: 'tap',
      buttons: actions.map((action) => ({
        action,
        icon: 'action',
        label: action,
        behavior: 'hold',
        side: action === 'left' || action === 'right' ? 'left' : 'right',
      })),
    },
  },
});

async function row(page: Page, actions: string[], side: 'left' | 'right' = 'right') {
  await page.evaluate(
    ([inputs, side]) => {
      const overlay = window.__host.frame.overlay;
      overlay.setInputs(inputs as Parameters<typeof overlay.setInputs>[0], 'tap');
      overlay.setLayout('gameplay');
      overlay.setTouchSide(side);
      overlay.noteTouchInput();
    },
    [set(actions), side] as const,
  );
  return page.locator('[data-action]').evaluateAll((buttons) =>
    buttons
      .map((button) => {
        const { left, right, top, width } = button.getBoundingClientRect();
        return { action: (button as HTMLElement).dataset.action!, left, right, top, width };
      })
      .sort((a, b) => a.left - b.left),
  );
}

const screens = [
  [320, 568],
  [360, 640],
  [375, 667],
  [390, 844],
  [402, 874],
  [430, 932],
  [768, 1024],
  [568, 320],
  [844, 390],
] as const;

for (const [width, height] of screens)
  test(`five buttons share one row at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.__host.ready.length)).toBe(1);
    await page.addStyleTag({ content: '* { box-sizing: border-box; }' });
    /* The app's own viewport: without it a phone lays the page out 980px wide. */
    await page.evaluate(() => {
      const meta = document.createElement('meta');
      meta.name = 'viewport';
      meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
      document.head.append(meta);
    });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);

    const five = await row(page, names);
    expect(five.map(({ action }) => action)).toEqual(names);
    const size = Math.min(76, (width - 38) / 5);
    five.forEach((button, index) => {
      expect(button.width).toBeCloseTo(size, 1);
      expect(button.width).toBeGreaterThanOrEqual(44);
      expect(button.top).toBeCloseTo(five[0]!.top, 1);
      if (index) expect(button.left - five[index - 1]!.right).toBeGreaterThan(5.9);
    });
    expect(five[0]!.left).toBeCloseTo(6, 1);
    expect(width - five.at(-1)!.right).toBeCloseTo(6, 1);

    /* For left hands the two sides change places and stay in one row. */
    const mirrored = await row(page, names, 'left');
    expect(mirrored.map(({ action }) => action)).toEqual(['hold', 'rotate', 'drop', 'left', 'right']);
    mirrored.slice(1).forEach((button, index) => expect(button.left).toBeGreaterThan(mirrored[index]!.right));

    /* Four buttons keep the size and the places they had. */
    const four = await row(
      page,
      names.filter((name) => name !== 'hold'),
    );
    const pair = Math.min(76, width / 4 - 8);
    [6, 12 + pair, width - 12 - 2 * pair, width - 6 - pair].forEach((left, index) => {
      expect(four[index]!.left).toBeCloseTo(left, 1);
      expect(four[index]!.width).toBeCloseTo(pair, 1);
    });
  });
