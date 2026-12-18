import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

const approvedRim =
  'linear-gradient(180deg, rgba(255,255,255,.72), rgba(255,255,255,.18) 16%, rgba(0,0,0,.32) 50%, rgba(255,255,255,.18) 84%, rgba(255,255,255,.68))';

type Specimen = 'button' | 'card' | 'modal' | 'pause' | 'option' | 'catalogue-option' | 'picture';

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
          { pseudo: kind === 'button' ? '::after' : '::before', recipe: approvedRim },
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
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  return page.getByRole('dialog', { name: 'Paused' });
}
