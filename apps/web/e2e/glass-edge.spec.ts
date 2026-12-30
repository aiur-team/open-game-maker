import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

/* The shared edge, and the brighter one of the pause menu, Activity and the Menu button (src/app/bright-rim.css). */
const sharedRim =
  'linear-gradient(180deg, rgba(255,255,255,.55), rgba(255,255,255,.14) 22%, rgba(0,0,0,.22) 50%, rgba(255,255,255,.14) 78%, rgba(255,255,255,.45))';
const brightRim =
  'linear-gradient(180deg, rgba(255,255,255,.72), rgba(255,255,255,.18) 16%, rgba(0,0,0,.32) 50%, rgba(255,255,255,.18) 84%, rgba(255,255,255,.68))';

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
    await page.goto('/admin/ui');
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
      await expect(specimen).toHaveCount(kind === 'card' ? 3 : 1);
      await expect(page.locator('html')).toHaveAttribute('data-ogm-theme', theme);
      let resolvedRim = '';
      for (const element of await specimen.all()) {
        await expect(element).toBeVisible();
        const rim = await element.evaluate(
          (target, { pseudo, recipe }) => {
            const probe = document.createElement('i');
            target.append(probe);
            probe.style.backgroundImage = recipe;
            const approved = getComputedStyle(probe).backgroundImage;
            probe.style.backgroundImage = 'var(--ogm-component-rim)';
            const shared = getComputedStyle(probe).backgroundImage;
            probe.remove();
            const style = getComputedStyle(target, pseudo);
            return { approved, shared, actual: style.backgroundImage, content: style.content, mask: style.maskImage };
          },
          { pseudo: kind === 'button' ? '::after' : '::before', recipe: kind === 'pause' ? brightRim : sharedRim },
        );
        resolvedRim = rim.approved;
        expect(rim.actual).toBe(rim.approved);
        expect(rim.shared).toBe(rim.approved);
        expect(rim.content).not.toBe('none');
        expect(rim.content).not.toBe('normal');
        expect(rim.mask).not.toBe('none');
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
        expect(await specimen.evaluate((element) => getComputedStyle(element, '::before').backgroundImage)).toBe(
          resolvedRim,
        );
      }
    });
  }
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
  await page.goto('/admin/ui');
  if (kind === 'button') return page.getByTestId('specimen-glass-button').getByRole('button', { name: 'Edit' });
  if (kind === 'card')
    return page
      .getByTestId('specimen-glass-pane')
      .locator('.ogm-glass-pane:not(.ogm-glass-well):not(.ogm-strong):not(.ogm-pane-canvas):not(.ogm-edge-cut)');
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
  const rims = await menu.evaluate((element, recipe) => {
    const probe = document.createElement('i');
    element.append(probe);
    probe.style.backgroundImage = recipe;
    const values = [getComputedStyle(element, '::after').backgroundImage, getComputedStyle(probe).backgroundImage];
    probe.remove();
    return values;
  }, brightRim);
  expect(rims[0]).toBe(rims[1]);
  await menu.click();
  return page.getByRole('dialog', { name: 'Paused' });
}
