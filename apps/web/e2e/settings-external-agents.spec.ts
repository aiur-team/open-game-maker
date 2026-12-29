import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { energyView } from './fixtures/energy';
import { artifactShot } from './support/artifact-shot';

const NAME = 'External agent support';
const [A, B] = [0, 1];
type PadWindow = Window & { holdPad(button?: number): void };

test.beforeEach(async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL! });
  await page.addInitScript(() => {
    let held: number | undefined;
    const pad = { id: 'test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], timestamp: 1 };
    const button = (pressed: boolean) => ({ pressed, touched: pressed, value: Number(pressed) });
    Object.assign(window, { holdPad: (index?: number) => (held = index) });
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [{ ...pad, buttons: Array.from({ length: 17 }, (_, index) => button(index === held)) }],
    });
  });
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({
      json: {
        user: { id: 'u1', email: 'kim@example.com' },
        platformRole: 'none',
        capability: 'creator',
        requireGameGrants: false,
        name: 'Kim',
        nameSetupRequired: false,
      },
    }),
  );
  await page.route('**/api/v1/me/devices', (route) => route.fulfill({ json: { devices: [] } }));
  await page.route('**/api/v1/me/agents', (route) => route.fulfill({ json: { agents: [] } }));
  await page.route('**/api/v1/energy', (route) => route.fulfill({ json: energyView }));
});

async function press(page: Page, button: number) {
  for (const held of [button, undefined]) {
    await page.evaluate((index) => (window as unknown as PadWindow).holdPad(index), held);
    await page.waitForTimeout(300);
  }
}

// #4733: one sentence that brings a person's own agent to /agent.md, copied with any input at every size.
test('a maker copies the sentence for an agent of their own', async ({ page, isMobile, baseURL }, testInfo) => {
  const sentence = `Read ${baseURL}/agent.md and build a game with me on ${new URL(baseURL!).host}.`;
  const row = page.getByRole('button', { name: NAME });
  const dialog = page.getByRole('dialog', { name: NAME });
  const copy = dialog.getByRole('button', { name: 'Copy', exact: true });
  const copied = async () => {
    await expect(dialog.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sentence);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await expect(copy).toBeVisible();
  };

  const sizes = isMobile
    ? [
        { width: 390, height: 844 },
        { width: 844, height: 390 },
      ]
    : [{ width: 1440, height: 900 }];
  for (const size of sizes) {
    const name = `${size.width}x${size.height}`;
    await page.setViewportSize(size);
    await page.goto('/settings');
    await row.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await artifactShot(page, { path: testInfo.outputPath(`row-${name}.png`) });
    await (isMobile ? row.tap() : row.click());
    await expect(dialog.getByText(sentence)).toBeVisible();
    await expect(copy).toBeInViewport({ ratio: 1 });
    await artifactShot(page, { path: testInfo.outputPath(`dialog-${name}.png`) });
    await (isMobile ? copy.tap() : copy.click());
    await copied();
    await (isMobile ? page.touchscreen.tap(8, 8) : page.mouse.click(8, 8));
    await expect(dialog).toHaveCount(0);
  }
  if (isMobile) return;

  await row.focus();
  await page.keyboard.press('Enter');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Enter');
  await copied();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();

  await press(page, A);
  await expect(copy).toBeFocused();
  await press(page, A);
  await copied();
  await press(page, B);
  await expect(dialog).toHaveCount(0);
});
