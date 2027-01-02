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

test('in-game controls share the board text modes and saved selection', async ({ page, hasTouch }) => {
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
  const controls = dialog.getByRole('group', { name: 'On-screen' });
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox).not.toBeNull();
  /* GameControls.dc.html:37 and glass.css .seg button: text segments 40px tall (Kevin 2026-12-17, copy the board). */
  for (const name of ['Auto', 'Show', 'Hide']) {
    const button = controls.getByRole('button', { name, exact: true });
    await expect(button).toHaveText(name);
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBe(40);
    expect(box!.x).toBeGreaterThanOrEqual(dialogBox!.x);
    expect(box!.x + box!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width);
  }
  const hide = controls.getByRole('button', { name: 'Hide', exact: true });
  if (hasTouch) await hide.tap();
  else await hide.click();
  await expect(hide).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('button', { name: 'Left' })).toBeDisabled();
  await page.goto('/settings/display', { waitUntil: 'commit' });
  await waitForSettings(page);
  await expect(page.getByRole('group', { name: 'On-screen' }).getByRole('button', { name: 'Hide' })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 30_000 },
  );
});

for (const size of [
  { width: 360, height: 740 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
]) {
  test(`on-screen controls are the board's icon segments at ${size.width}px`, async ({ page, hasTouch }, testInfo) => {
    await page.setViewportSize(size);
    await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.fallback() : route.abort();
    });
    await page.goto('/settings/display', { waitUntil: 'commit' });
    await waitForSettings(page);

    const controls = page.getByRole('group', { name: 'On-screen controls', exact: true });
    const automatic = controls.getByRole('button', { name: 'Automatic', exact: true });
    const show = controls.getByRole('button', { name: 'Show', exact: true });
    const hide = controls.getByRole('button', { name: 'Hide', exact: true });
    const buttons = [automatic, show, hide];

    /* The input reaches the letters, half a knob past each end of its track, so the knob's middle can sit on the ends. */
    const slider = (await page.getByRole('slider', { name: 'Text size' }).boundingBox())!;
    const letters = await page
      .locator('.text-size > span')
      .evaluateAll((ends) => ends.map((end) => end.getBoundingClientRect()).map((box) => [box.left, box.right]));
    /* The knob is 26 px and the gap 12 px, so it reaches 1 px into each letter's box. */
    expect(slider.x).toBeCloseTo(letters[0]![1]! - 1, 0);
    expect(slider.x + slider.width).toBeCloseTo(letters[1]![0]! + 1, 0);

    /* One line from the smallest iPhone up, as on the board. */
    if (size.width >= 375) {
      const row = page.locator('.on-screen-controls-row').filter({ has: controls });
      expect((await row.boundingBox())!.height).toBeLessThanOrEqual(74);
    }
    /* The admin's six tabs fit a narrow phone without scrolling. */
    const tabs = page.getByRole('navigation', { name: 'Settings' });
    expect(await tabs.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);

    for (const button of buttons) {
      await expect(button).toBeVisible({ timeout: 4000 });
      /* The Display board: a 20 px icon, no word, 40 px high; the finger gets 4 px more above and below. */
      await expect(button.locator('svg')).toHaveCount(1);
      await expect(button).toHaveText('');
      expect((await button.locator('svg').boundingBox())!.width).toBe(20);
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBe(40);
      expect(box!.width).toBeGreaterThanOrEqual(44);
      for (const y of [-3, 43])
        expect(
          await button.evaluate(
            (node, [x, top]) => {
              const own = node.getBoundingClientRect();
              return node.contains(document.elementFromPoint(own.left + x!, own.top + top!));
            },
            [box!.width / 2, y],
          ),
        ).toBe(true);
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

test('the largest text size keeps the On-screen segments inside their row on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => localStorage.setItem('ogm.settings', JSON.stringify({ textScale: 2 })));
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.fallback() : route.abort();
  });
  await page.goto('/settings/display', { waitUntil: 'commit' });
  await waitForSettings(page);

  const controls = page.getByRole('group', { name: 'On-screen' });
  await expect(controls).toBeVisible({ timeout: 4000 });
  const row = await controls.locator('xpath=..').boundingBox();
  const label = await page.locator('.on-screen-controls-name', { hasText: 'On-screen controls' }).boundingBox();
  expect(row && label).toBeTruthy();
  for (const name of ['Automatic', 'Show', 'Hide']) {
    const box = (await controls.getByRole('button', { name, exact: true }).boundingBox())!;
    /* A player who needs 2x text can still read and press every mode: none clips or sits under the label. */
    expect(box.x).toBeGreaterThanOrEqual(row!.x);
    expect(box.x + box.width).toBeLessThanOrEqual(row!.x + row!.width);
    expect(box.x >= label!.x + label!.width || box.y >= label!.y + label!.height).toBe(true);
  }
});
