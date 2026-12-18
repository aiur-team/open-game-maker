import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';

const maker = {
  user: { id: 'u1', email: 'kim@example.com' },
  platformRole: 'admin',
  capability: 'creator',
  requireGameGrants: false,
  name: 'Kim',
  nameSetupRequired: false,
};

async function json(route: Route, body: unknown) {
  await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
}

/* Each row's paint: the fill colour and any gradient laid over it. */
function rowPaints(page: Page) {
  return page.locator('.settings-glass :is(.settings-row, .text-size)').evaluateAll((rows) =>
    rows.map((row) => {
      const style = getComputedStyle(row);
      return { color: style.backgroundColor, image: style.backgroundImage };
    }),
  );
}

// Kevin 12-17 (#3359): "stop using the grey gradient on card backgrounds ... make sure all items in a list or page
// are consistent and dont use different background colors". Every Settings row is the same flat fill; the gloss
// belongs only to the nav orbs.
test('every Settings row shares one flat fill', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/me', (route) => json(route, maker));
  await page.route('**/api/v1/me/devices', (route) => json(route, { devices: [] }));

  const sizes = [
    ['390x844', { width: 390, height: 844 }],
    ['844x390', { width: 844, height: 390 }],
    ['820x1180', { width: 820, height: 1180 }],
    ['1180x820', { width: 1180, height: 820 }],
    ['1440x900', { width: 1440, height: 900 }],
  ] as const;
  for (const [name, size] of testInfo.project.name === 'phone' ? sizes : sizes.slice(-1)) {
    await page.setViewportSize(size);
    await page.goto('/settings');
    /* Role, View as and Sign out live on Account (#3041); Settings keeps the account row that opens it. */
    await expect(page.getByRole('link', { name: /Kim/ })).toBeVisible();
    for (const row of ['Resources', 'Devices', 'Light mode', 'On-screen controls', 'Touch buttons'])
      await expect(page.locator('.settings-glass .settings-row', { hasText: row }).first()).toBeVisible();
    /* Kevin approved the hierarchy board 12-18: Activity is in the menu orb, Game files moved to Devices. */
    for (const row of ['Activity', 'Game files'])
      await expect(page.locator('.settings-glass .settings-row', { hasText: row })).toHaveCount(0);
    const paints = await rowPaints(page);
    expect(paints.length).toBeGreaterThan(6);
    expect(paints.map((paint) => paint.image)).toEqual(paints.map(() => 'none'));
    expect(new Set(paints.map((paint) => paint.color)).size).toBe(1);
    /* The board's glows stay on the screen behind the flat rows, and grow to the board's 900 px on desktop. */
    const glow = await page.locator('[data-settings-glow]').evaluate((layer) => ({
      position: getComputedStyle(layer).position,
      width: layer.firstElementChild!.getBoundingClientRect().width,
    }));
    expect(glow.position).toBe('fixed');
    if (size.width >= 900) expect(glow.width).toBeGreaterThanOrEqual(880);
    else expect(glow.width).toBeLessThan(400);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForTimeout(300);
    await artifactShot(page, { path: testInfo.outputPath(`settings-${name}.png`) });
  }

  await page.goto('/settings/devices');
  const onDevice = page.getByRole('region', { name: 'On this device' });
  await expect(onDevice.getByRole('button', { name: 'Game files' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  await expect(page.getByText('No paired devices')).toBeVisible();
  const devicePaints = await rowPaints(page);
  expect(devicePaints.map((paint) => paint.image)).toEqual(devicePaints.map(() => 'none'));
  expect(new Set(devicePaints.map((paint) => paint.color)).size).toBe(1);
  await artifactShot(page, { path: testInfo.outputPath('devices.png') });
});
