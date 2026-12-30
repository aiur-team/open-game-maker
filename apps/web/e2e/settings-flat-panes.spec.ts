import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { energyView } from './fixtures/energy';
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

// Kevin 12-18 (#3359): "center all settings titles", "shouldn't all settings pages have menu top right?", "remove GM
// logo from settings page so back button can be in standard nav position", the Back button and title "fixed to the
// top, even if I scroll down further or scroll up further", and the dark layer "edge to edge and there are no gaps".
test('every settings page keeps one pinned header and an edge-to-edge ground', async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  await installAuthRoutes(page, { signedIn: true, passkeyAvailable: false });
  await page.route('**/api/v1/me', (route) => json(route, maker));
  await page.route('**/api/v1/me/devices', (route) => json(route, { devices: [] }));
  await page.route('**/api/v1/github/connection', (route) => json(route, { connected: false }));
  await page.route('**/api/v1/energy', (route) => json(route, energyView));
  const sizes = [
    ['390x844', { width: 390, height: 844 }],
    ['844x390', { width: 844, height: 390 }],
    ['820x1180', { width: 820, height: 1180 }],
    ['1180x820', { width: 1180, height: 820 }],
    ['1440x900', { width: 1440, height: 900 }],
  ] as const;
  for (const [name, size] of testInfo.project.name === 'phone' ? sizes.slice(0, -1) : sizes.slice(-1)) {
    await page.setViewportSize(size);
    for (const path of ['/settings', '/settings/account', '/settings/devices', '/settings/energy']) {
      await page.goto(path);
      const header = page.locator('.studio-page-header');
      const title = header.getByRole('heading', { level: 1 });
      await expect(title).toBeVisible();
      await expect(page.locator('.studio-logo')).toBeHidden();
      const menu = page.getByRole('button', { name: 'Menu', exact: true });
      await expect(menu).toBeVisible();
      const titleBox = (await title.boundingBox())!;
      expect(Math.abs(titleBox.x + titleBox.width / 2 - size.width / 2)).toBeLessThanOrEqual(2);
      /* What is drawn, not the box: the children's outer edges must sit evenly about the centre. */
      const measure = () =>
        page.locator('.settings-glass-content').evaluate((node) => {
          const boxes = [...node.children].map((child) => child.getBoundingClientRect()).filter((box) => box.width);
          const x = Math.min(...boxes.map((box) => box.left));
          const all = boxes.map((box) => `${box.left}-${box.right}`).join(' ');
          return { x, width: Math.max(...boxes.map((box) => box.right)) - x, all };
        });
      /* Polled: a page still loading its data may draw a narrower placeholder first. */
      await expect
        .poll(async () => {
          const box = await measure();
          return Math.abs(box.x + box.width / 2 - size.width / 2) <= 2 ? 'centred' : `${path} ${box.all}`;
        })
        .toBe('centred');
      const content = await measure();
      if (path === '/settings/account') {
        expect(content.width).toBeLessThanOrEqual(560);
        /* The board's captions are body type, and Sign out sits 14 px off the bottom with nothing to scroll. */
        const caption = page.locator('.account-sec > h2').first();
        expect(await caption.evaluate((node) => getComputedStyle(node).fontFamily)).toMatch(/^"?Nunito/);
        if (name !== '844x390') {
          const signOut = (await page.getByRole('button', { name: 'Sign out', exact: true }).boundingBox())!;
          expect(size.height - signOut.y - signOut.height).toBeCloseTo(14, 0);
        }
      }
      /* Short pages have nothing to scroll: the space under the fixed header is the page's padding, not extra height. */
      if (['/settings/account', '/settings/devices'].includes(path) && name !== '844x390')
        expect(await page.evaluate(() => document.documentElement.scrollHeight), path).toBeLessThanOrEqual(size.height);
      const back = (await header.getByRole('button', { name: 'Back' }).boundingBox())!;
      const menuBox = (await menu.boundingBox())!;
      /* The boards' `.top`: Back 16 px and Menu 14 px in, both 14 px down; 40 and 24 px on the wide boards. */
      const wide = size.width >= 1280;
      if (path !== '/settings/energy') {
        expect([back.x, back.y, back.width]).toEqual(wide ? [40, 24, 40] : [16, 14, 40]);
        expect([size.width - menuBox.x - menuBox.width, menuBox.y, menuBox.width]).toEqual(
          wide ? [40, 24, 44] : [14, 14, 44],
        );
      }
      expect(Math.abs(back.y + back.height / 2 - (menuBox.y + menuBox.height / 2))).toBeLessThanOrEqual(2);
      const ground = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const glow = document.querySelector('[data-settings-glow]')!;
        return {
          overscroll: root.overscrollBehaviorY,
          root: root.backgroundColor,
          layer: getComputedStyle(glow).backgroundColor,
          header: getComputedStyle(document.querySelector('.studio-page-header')!).position,
        };
      });
      expect(ground).toEqual({ overscroll: 'none', root: ground.layer, layer: ground.layer, header: 'fixed' });
      expect(ground.layer).not.toBe('rgba(0, 0, 0, 0)');
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(300);
      const slug = path.split('/').pop();
      await artifactShot(page, { path: testInfo.outputPath(`${slug}-${name}-top.png`) });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(200);
      expect((await title.boundingBox())!.y).toBeCloseTo(titleBox.y, 0);
      await artifactShot(page, { path: testInfo.outputPath(`${slug}-${name}-bottom.png`) });
      if (name !== '820x1180') continue;
      /* What a rubber-band drag would show: the page content pulled 160 px down, then up. */
      for (const [edge, shift] of [
        ['pulled-down', 160],
        ['pulled-up', -160],
      ] as const) {
        await page.evaluate((y) => {
          (document.querySelector('.settings-glass-content') as HTMLElement).style.transform = `translateY(${y}px)`;
        }, shift);
        await artifactShot(page, { path: testInfo.outputPath(`${slug}-${name}-${edge}.png`) });
      }
    }
  }
});
