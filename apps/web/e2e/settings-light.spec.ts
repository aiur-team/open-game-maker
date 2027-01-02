import { expect, test, type Locator } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { energyView } from './fixtures/energy';
import { costs, energy } from './support/admin-budget';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const voice = {
  ...costs.total,
  id: 'elevenlabs',
  limitUsd: 40,
  basis: 'reported',
  readAt: null,
  failedAt: null,
  billUrl: 'https://example.com/bill',
};
const answers: Record<string, unknown> = {
  me: {
    user: { id: 'u1', email: 'kim@example.com' },
    platformRole: 'admin',
    capability: 'creator',
    requireGameGrants: false,
    name: 'Kim',
    nameSetupRequired: false,
  },
  'me/devices': { devices: [] },
  energy: energyView,
  'energy/admin': energy,
  'energy/resources/admin': { players: [], assets: [] },
  'admin/mail': {
    mail: [
      {
        id: 'm1',
        subject: 'Your sign-in link',
        to: 'player@example.com',
        createdAt: '2026-12-31T09:00:00.000Z',
        openedAt: null,
        text: 'Open the link.',
      },
    ],
  },
  'admin/costs': { ...costs, providers: [voice] },
};

/* The least contrast between a text and what is painted behind it. */
async function contrast(text: Locator) {
  const page = text.page();
  await text.scrollIntoViewIfNeeded();
  const colour = await text.evaluate((element) => {
    const { color } = getComputedStyle(element);
    element.style.color = 'transparent';
    element.style.borderColor = 'transparent';
    return color;
  });
  const shot = (await text.screenshot({ animations: 'disabled' })).toString('base64');
  return page.evaluate(
    async ({ shot, colour }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${shot}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [image.width, image.height];
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const light = (rgb: ArrayLike<number>) =>
        [0.2126, 0.7152, 0.0722].reduce((sum, part, index) => {
          const value = rgb[index]! / 255;
          return sum + part * (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
        }, 0.05);
      const ink = light(context.getImageData(0, 0, 1, 1).data);
      let least = 21;
      for (let at = 0; at < data.length; at += 4) {
        const behind = light(data.subarray(at, at + 3));
        least = Math.min(least, Math.max(ink, behind) / Math.min(ink, behind));
      }
      return least;
    },
    { shot, colour },
  );
}

// #5225: the theme's red and blue were too pale on the light cards and sheets.
for (const theme of ['light', 'prism'])
  test(`red words, links and unopened mail in Settings can be read in ${theme}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('ogm.theme', value), theme);
    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/api/v1/**', (route) => {
      const answer = answers[new URL(route.request().url()).pathname.replace('/api/v1/', '')];
      return answer ? route.fulfill({ json: answer }) : route.fulfill({ status: 404, json: { error: 'not_mocked' } });
    });

    await page.goto('/settings/account');
    await expect(page.getByRole('region', { name: 'Devices' }).getByText('Game files')).toBeVisible();
    expect(await contrast(page.locator('.account-sign-out .account-t'))).toBeGreaterThan(4.3);

    await page.goto('/settings/budget');
    await page.locator('[data-provider="elevenlabs"]').click();
    expect(await contrast(page.getByRole('link', { name: 'Open the bill' }))).toBeGreaterThan(4.5);
    await page.keyboard.press('Escape');
    expect(await contrast(page.getByText('Stop all', { exact: true }))).toBeGreaterThan(4.3);

    await page.goto('/settings/tools/mail');
    expect(await contrast(page.getByText('Your sign-in link', { exact: true }))).toBeGreaterThan(4.5);
  });
