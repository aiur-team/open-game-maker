import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

function waitForSettings(page: Page): Promise<void> {
  // The signed-in route mounts after the document commits.
  return page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
}

async function background(button: Locator) {
  return button.evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.backgroundColor, style.backgroundImage];
  });
}

test('in-game controls share the phone icons and saved selection', async ({ page, hasTouch }) => {
  test.slow(); // The game frame connects before a second full shell navigation.
  await page.setViewportSize({ width: 360, height: 740 });
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.fallback() : route.abort();
  });
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 30_000 }).toBe('ready');
  const frame = gameFrame(page);
  if (!frame) throw new Error('Bridge fixture frame is missing');
  await frame.evaluate(() =>
    (window as Window & { __fixture: { send(type: string, payload: object): void } }).__fixture.send('load.frame', {}),
  );
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Controls', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Controls' });
  const controls = dialog.getByRole('group', { name: 'On-screen controls' });
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox).not.toBeNull();
  for (const name of ['Automatic', 'Show', 'Hide']) {
    const button = controls.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    await expect(button.locator('svg')).toBeVisible();
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(dialogBox!.x);
    expect(box!.x + box!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width);
  }
  const hide = controls.getByRole('button', { name: 'Hide', exact: true });
  if (hasTouch) await hide.tap();
  else await hide.click();
  await expect(hide).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('button', { name: 'Left' })).toBeDisabled();
  await page.goto('/settings', { waitUntil: 'commit' });
  await waitForSettings(page);
  await expect(
    page.getByRole('group', { name: 'On-screen controls' }).getByRole('button', { name: 'Hide' }),
  ).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
});

for (const size of [
  { width: 360, height: 740 },
  { width: 390, height: 844 },
]) {
  test(`on-screen controls are accessible icon buttons at ${size.width}px`, async ({ page, hasTouch }, testInfo) => {
    await page.setViewportSize(size);
    await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.fallback() : route.abort();
    });
    await page.goto('/settings', { waitUntil: 'commit' });
    await waitForSettings(page);

    const controls = page.getByRole('group', { name: 'On-screen controls' });
    const automatic = controls.getByRole('button', { name: 'Automatic', exact: true });
    const show = controls.getByRole('button', { name: 'Show', exact: true });
    const hide = controls.getByRole('button', { name: 'Hide', exact: true });
    const buttons = [automatic, show, hide];

    for (const button of buttons) {
      await expect(button).toBeVisible({ timeout: 4000 });
      await expect(button.locator('svg')).toBeVisible();
      await expect(button).toHaveText('');
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
    }

    await expect(automatic).toHaveAttribute('aria-pressed', 'true');
    for (const [button, value] of [
      [show, 'show'],
      [automatic, 'auto'],
      [hide, 'hide'],
    ] as const) {
      if (hasTouch) await button.tap();
      else await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      const unselected = buttons.filter((other) => other !== button);
      for (const other of unselected) {
        await expect(other).toHaveAttribute('aria-pressed', 'false');
        expect(await background(button)).not.toEqual(await background(other));
      }
      await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ogm.settings')!).onScreenControls))
        .toBe(value);
      if (value === 'hide') await expect(page.getByRole('button', { name: 'Left' })).toBeDisabled();
      else await expect(page.getByRole('button', { name: 'Left' })).toBeEnabled();
    }
    await page.reload({ waitUntil: 'commit' });
    await waitForSettings(page);
    await expect(hide).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Left' })).toBeDisabled();
    await automatic.focus();
    await page.keyboard.press('Space');
    await expect(automatic).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: testInfo.outputPath(`settings-controls-${size.width}.png`) });
  });
}
