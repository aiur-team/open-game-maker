import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

test('Talk uses one composer and offers a plan after the agent has enough information', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  const routes = await installNewRoutes(page);
  await page.goto('/new?step=talk');

  const composer = page.locator('aiur-composer');
  const plan = page.getByRole('button', { name: 'Make the plan' });
  await expect(page.getByText('Three small islands will make a good first version.')).toBeVisible();
  await expect(composer).toHaveCount(1);
  await expect(composer.getByRole('button', { name: 'Add assets', exact: true })).toBeVisible();
  await expect(plan).toHaveCount(0);

  const text = 'Keep the first version small.';
  await composer.getByRole('textbox', { name: 'Type or talk' }).fill(text);
  const send = composer.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeEnabled();
  await send.press('Enter');
  await expect(page.getByText(text)).toHaveCount(1);
  await expect(page.getByText('We have enough for the first plan.')).toBeVisible();
  await expect(plan).toBeEnabled();
  expect(routes.scopeMessages).toEqual([text]);
  expect(routes.gameCreations).toBe(0);
});
