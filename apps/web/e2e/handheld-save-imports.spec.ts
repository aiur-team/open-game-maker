import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

// eslint-disable-next-line no-restricted-properties
const bridgeOrigin = `http://127.0.0.1:${process.env.OGM_WEB_BRIDGE_PORT ?? '10001'}`;
const savesPath = '/api/v1/games/game/saves';
const importsPath = `${savesPath}/imports`;

test.use({ serviceWorkers: 'block', timezoneId: 'UTC' });

test('Saves can dismiss one device copy and use another in an existing slot', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  const manifest = JSON.parse(await readFile(new URL('./fixtures/bridge-game/manifest.json', import.meta.url), 'utf8'));
  await page.route(`${bridgeOrigin}/**/manifest.json`, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { ...manifest, saves: true, manualSaveSlots: true, saveSchema: 1 },
    }),
  );

  const oldCopy = {
    id: 'import-1',
    deviceName: 'Pocket Mini',
    savedAt: '2026-12-11T21:22:00.000Z',
    slotId: '1',
    schema: 1,
  };
  const newCopy = {
    id: 'import-2',
    deviceName: 'Travel Flip',
    savedAt: '2026-12-12T08:12:00.000Z',
    slotId: '1',
    schema: 1,
  };
  const outcomes = new Map([
    [oldCopy.id, 'pending'],
    [newCopy.id, 'pending'],
  ]);
  const priorSavedAt = '2026-12-10T07:40:00.000Z';
  const appliedAt = '2026-12-12T09:30:00.000Z';
  let headRevision = 4;
  let savedAt = priorSavedAt;
  await page.route(
    (url) => url.pathname === savesPath,
    (route) =>
      route.fulfill({
        json: {
          slots: [{ userId: 'u1', gameId: 'game', slotId: '1', kind: 'manual', headRevision, savedAt, status: 'ok' }],
        },
      }),
  );
  await page.route(
    (url) => url.pathname === importsPath,
    async (route) => {
      if (route.request().method() === 'GET') {
        const imports = [oldCopy, newCopy].filter((copy) => outcomes.get(copy.id) === 'pending');
        return route.fulfill({ json: { imports } });
      }
      if (route.request().method() !== 'POST') return route.fallback();
      const { id, action, deviceId, tabId } = route.request().postDataJSON();
      if (outcomes.get(id) !== 'pending') {
        return route.fulfill({ status: 422, json: { error: 'invalid_request' } });
      }
      if (action === 'dismiss') {
        outcomes.set(id, 'dismissed');
      } else if (action === 'use' && deviceId && tabId) {
        outcomes.set(id, 'applied');
        headRevision += 1;
        savedAt = appliedAt;
      } else {
        return route.fulfill({ status: 422, json: { error: 'invalid_request' } });
      }
      return route.fulfill({ status: 204 });
    },
  );

  await page.goto('/g/game?test');
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (window as Window & { __ogmHost?: { game?: { bridgeState: string } } }).__ogmHost?.game?.bridgeState,
        ),
      { timeout: 30_000 },
    )
    .toBe('ready');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'More' }).click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Saves' }).click();
  const saves = page.getByRole('dialog', { name: 'Saves' });

  const oldDevice = saves.getByText('From Pocket Mini', { exact: true });
  const newDevice = saves.getByText('From Travel Flip', { exact: true });
  await expect(oldDevice).toBeVisible();
  await expect(newDevice).toBeVisible();
  await expect(saves.locator(`time[datetime="${oldCopy.savedAt}"]`)).toBeVisible();
  await expect(saves.locator(`time[datetime="${newCopy.savedAt}"]`)).toBeVisible();

  const oldCard = saves.getByRole('article').filter({ hasText: 'From Pocket Mini' });
  await oldCard.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(oldDevice).toBeHidden();
  await expect(newDevice).toBeVisible();
  await expect(saves.locator(`time[datetime="${priorSavedAt}"]`)).toBeVisible();
  expect(outcomes.get(oldCopy.id)).toBe('dismissed');
  expect(headRevision).toBe(4);

  const newCard = saves.getByRole('article').filter({ hasText: 'From Travel Flip' });
  await newCard.getByRole('button', { name: 'Use', exact: true }).click();
  await expect(newDevice).toBeHidden();
  await expect(saves.locator(`time[datetime="${appliedAt}"]`)).toBeVisible();
  await expect(saves.locator(`time[datetime="${priorSavedAt}"]`)).toBeHidden();
  expect(outcomes.get(newCopy.id)).toBe('applied');
  expect(headRevision).toBe(5);
});
