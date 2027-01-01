import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

type Specimen = 'button' | 'card' | 'modal' | 'pause' | 'option' | 'catalogue-option' | 'picture';

test('light buttons keep their approved contrast across themes', async ({ page, context }) => {
  await context.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.continue() : route.abort();
  });
  await installAuthRoutes(page);
  await page.goto('/signin');
  for (const theme of ['light', 'prism', 'dark'] as const) {
    await installAuthRoutes(page);
    await page.evaluate((value) => {
      localStorage.setItem('ogm.theme', value);
      localStorage.removeItem('ogm.signinEmail');
    }, theme);
    await page.goto('/signin');
    await expect(page.locator('html')).toHaveAttribute('data-ogm-theme', theme);
    const passkey = page.getByRole('button', { name: 'Use a passkey' });
    await expectLightButton(passkey);

    await page.evaluate(() =>
      localStorage.setItem('ogm.signinEmail', JSON.stringify({ email: 'kim@example.com', at: Date.now() })),
    );
    await page.goto('/signin?magic=1&error=expired');
    await expectLightButton(page.getByRole('button', { name: 'Send a new link' }));

    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      return path === '/api/v1/me'
        ? route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' } })
        : route.fulfill({ status: 404, json: { code: 'NOT_MOCKED', path } });
    });
    await page.goto('/settings/tools/ui');
    const specimen = page.getByTestId('specimen-glass-button');
    const specimenPasskey = specimen.getByRole('button', { name: 'Use a passkey' });
    await expectLightButton(specimenPasskey);
    if (theme === 'light') {
      await specimenPasskey.evaluate((element) => element.style.setProperty('--access-art-9', 'initial'));
      await expect(specimenPasskey).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    }
    const selected = specimen.getByRole('button', { name: 'On', exact: true });
    const fills = await selected.evaluate((element) => {
      const probe = document.createElement('i');
      element.append(probe);
      probe.style.backgroundColor = 'var(--ogm-ink-ink)';
      const values = [getComputedStyle(element).backgroundColor, getComputedStyle(probe).backgroundColor];
      probe.remove();
      return values;
    });
    expect(fills[0]).toBe(fills[1]);
  }
});

for (const theme of ['dark', 'light', 'prism'] as const) {
  for (const kind of ['button', 'card', 'modal', 'pause', 'option', 'catalogue-option', 'picture'] as const) {
    test(`${kind} uses the approved glass edge in ${theme}`, async ({ page, context }) => {
      await context.route('**/*', (route) => {
        const host = new URL(route.request().url()).hostname;
        return host === '127.0.0.1' || host === 'localhost' ? route.continue() : route.abort();
      });
      await page.addInitScript((value) => localStorage.setItem('ogm.theme', value), theme);
      await installAuthRoutes(page, { signedIn: true });

      const specimen = kind === 'pause' ? await openPause(page) : await openCatalogueSpecimen(page, kind);
      await expect(specimen).toHaveCount(kind === 'card' ? 4 : 1);
      await expect(page.locator('html')).toHaveAttribute('data-ogm-theme', theme);
      const pseudo = kind === 'button' ? '::after' : '::before';
      for (const element of await specimen.all()) {
        await expect(element).toBeVisible();
        const [actual, shared] = await edgeOf(element, pseudo);
        expect(actual).toBe(shared);
        expect(shared).toContain('inset');
      }
      if (kind === 'option' || kind === 'picture') {
        await specimen.click();
        await expect(specimen).toHaveAttribute('aria-pressed', 'true');
        const selected = await specimen.evaluate(
          (element, token) => {
            const style = getComputedStyle(element, '::before');
            const probe = document.createElement('i');
            element.append(probe);
            probe.style.background = `var(${token})`;
            const expected = getComputedStyle(probe);
            const result = {
              image: style.backgroundImage,
              color: style.backgroundColor,
              expectedImage: expected.backgroundImage,
              expectedColor: expected.backgroundColor,
            };
            probe.remove();
            return result;
          },
          kind === 'option' ? '--ogm-component-option-edge' : '--ogm-role-needs-you',
        );
        expect(selected.image).toBe(selected.expectedImage);
        expect(selected.color).toBe(selected.expectedColor);
      }
      if (kind === 'catalogue-option') {
        const fill = await specimen.evaluate((element) => getComputedStyle(element).backgroundColor);
        await specimen.click();
        await expect(specimen).toHaveAttribute('aria-pressed', 'true');
        expect(await specimen.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(fill);
        const [actual, shared] = await edgeOf(specimen, '::before');
        expect(actual).toBe(shared);
      }
    });
  }
}

/* The creator's picture of 2026-12-30 (ticket 5022): how light (plus) or dark (minus) the edge of a circle is, by the angle
   from its top. Approved with "looks good"; a change needs the creator's word. */
const TARGET: [angle: number, light: number][] = [
  [0, 0.78],
  [15, 0.59],
  [30, 0.36],
  [45, 0.14],
  [60, -0.06],
  [90, -0.22],
  [120, -0.06],
  [135, 0.13],
  [150, 0.28],
  [165, 0.39],
  [180, 0.53],
];
const TOLERANCE = 0.08;

test('a drawn circle is light at its top and bottom and dark at its sides, by the approved numbers', async ({
  browser,
}) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  await installAuthRoutes(page, { signedIn: true });
  await openCatalogueSpecimen(page, 'button');
  await expect(page.locator('#glass-edge .ogm-glass-orb').first()).toBeVisible();
  /* A copy of the library's button on whole pixels and middle grey: a pixel's distance from the ground is the light or the
     dark that the edge adds. */
  await page
    .locator('#glass-edge .ogm-glass-orb')
    .first()
    .evaluate((orb) => {
      const ground = document.createElement('div');
      ground.id = 'edge-ground';
      ground.style.cssText = 'position: fixed; inset: 0; z-index: 99999; background: #808080';
      const copy = orb.cloneNode(false) as HTMLElement;
      copy.style.cssText =
        'position: absolute; left: 20px; top: 20px; background: none; box-shadow: none; backdrop-filter: none';
      ground.append(copy);
      document.body.append(ground);
    });
  for (const size of [40, 48, 60]) {
    await page.locator('#edge-ground > *').evaluate((copy: HTMLElement, side) => {
      copy.style.width = copy.style.height = `${side}px`;
    }, size);
    const { x, y, width } = (await page.locator('#edge-ground > *').boundingBox())!;
    const clip = { x: x - 4, y: y - 4, width: width + 8, height: width + 8 };
    const { data, info } = await sharp(await page.screenshot({ clip }))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const radius = width / 2;
    const lightAt = (angle: number) => {
      const turn = (angle * Math.PI) / 180;
      let strongest = 0;
      for (let depth = 0.2; depth < 2; depth += 0.17) {
        const column = Math.round((x - clip.x + radius + (radius - depth) * Math.sin(turn)) * 3 - 0.5);
        const row = Math.round((y - clip.y + radius - (radius - depth) * Math.cos(turn)) * 3 - 0.5);
        const value = data[(row * info.width + column) * info.channels]!;
        const light = value >= 128 ? (value - 128) / 127 : (value - 128) / 128;
        if (Math.abs(light) > Math.abs(strongest)) strongest = light;
      }
      return strongest;
    };
    for (const [angle, light] of TARGET)
      for (const side of [angle, 360 - angle])
        expect(Math.abs(lightAt(side) - light), `${size}px, ${side} degrees: ${lightAt(side).toFixed(2)}`).toBeLessThan(
          TOLERANCE,
        );
  }
  await page.close();
});

/** What the part draws on its edge, and what the shared token gives there. */
async function edgeOf(element: Locator, pseudo: string): Promise<string[]> {
  return element.evaluate((target, from) => {
    const probe = document.createElement('i');
    target.append(probe);
    probe.style.boxShadow = 'var(--ogm-component-rim)';
    const shared = getComputedStyle(probe).boxShadow;
    probe.remove();
    return [getComputedStyle(target, from).boxShadow, shared];
  }, pseudo);
}

async function expectLightButton(button: Locator): Promise<void> {
  await expect(button).toBeVisible();
  const colors = await button.evaluate((element) => {
    const style = getComputedStyle(element);
    return { fill: style.backgroundColor, text: style.color };
  });
  expect(colors.fill).toBe('rgb(242, 234, 214)');
  const luminance = (color: string) => {
    const channels = color
      .match(/\d+/g)!
      .slice(0, 3)
      .map((channel) => {
        const value = Number(channel) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
    return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
  };
  const [lighter, darker] = [luminance(colors.fill), luminance(colors.text)].sort((a, b) => b - a);
  expect((lighter! + 0.05) / (darker! + 0.05)).toBeGreaterThanOrEqual(4.5);
}

async function openCatalogueSpecimen(page: Page, kind: Exclude<Specimen, 'pause'>): Promise<Locator> {
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path === '/api/v1/me'
      ? route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' } })
      : route.fulfill({ status: 404, json: { code: 'NOT_MOCKED', path } });
  });
  await page.goto('/settings/tools/ui');
  if (kind === 'button') return page.getByTestId('specimen-glass-button').getByRole('button', { name: 'Edit' });
  if (kind === 'card')
    return page
      .getByTestId('specimen-glass-pane')
      .locator('.ogm-glass-pane:not(.ogm-glass-well):not(.ogm-strong):not(.ogm-pane-canvas)');
  if (kind === 'option') return page.getByTestId('specimen-glass-option').getByRole('button', { name: 'Puzzle' });
  if (kind === 'catalogue-option')
    return page.getByTestId('specimen-glass-option').getByRole('button', { name: 'Solo' });
  if (kind === 'picture')
    return page.getByTestId('specimen-glass-picture-choice').getByRole('button', { name: 'Warm dawn' });
  await page.getByTestId('specimen-glass-dialog').getByRole('button', { name: 'Open dialog' }).click();
  return page.getByRole('dialog', { name: 'Leave game?' });
}

async function openPause(page: Page): Promise<Locator> {
  await installGameApi(page);
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 30_000 }).toBe('ready');
  const frame = gameFrame(page);
  if (!frame) throw new Error('Bridge fixture frame is missing');
  await frame.evaluate(() =>
    (window as Window & { __fixture: { send(type: string, payload: object): void } }).__fixture.send('load.frame', {}),
  );
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const [actual, shared] = await edgeOf(menu, '::after');
  expect(actual).toBe(shared);
  await menu.click();
  return page.getByRole('dialog', { name: 'Paused' });
}
