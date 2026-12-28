import { expect, test, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';

const maker = {
  user: { id: 'u1', email: 'kim@example.com' },
  platformRole: 'none',
  capability: 'creator',
  requireGameGrants: false,
  name: 'Kim',
  nameSetupRequired: false,
};

// The SettingsModels2158 board's sample: Minerals 62% and Gas 40% left; Codex gpt-6.1-terra at medium.
const sources = [
  {
    id: 'claude:week',
    label: 'Claude',
    usedPercent: 38,
    resetsAt: null,
    basis: 'reported',
    observedAt: null,
    stale: false,
  },
  { id: 'fal', label: 'fal', usedPercent: 60, resetsAt: null, basis: 'reported', observedAt: null, stale: false },
];
const options = [
  { backend: 'claude', models: ['opus-5-5', 'fable', 'sonnet-5'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { backend: 'codex', models: ['gpt-6.1-terra', 'gpt-6.1-mini'], efforts: ['low', 'medium', 'high', 'xhigh'] },
];

// The board's phone frame (SettingsModels2158 `$preview`), at the board stills' 2x.
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

async function json(route: Route, body: unknown) {
  await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
}

// #2158: a maker sets the model, class and effort their next ticket runs on, under Settings > New tasks.
test('a maker picks the account-wide model, class and effort in Settings', async ({ page }, testInfo) => {
  let value: unknown = { backend: 'codex', model: 'gpt-6.1-terra', effort: 'medium' };
  const saved: unknown[] = [];
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/me', (route) => json(route, maker));
  await page.route('**/api/v1/energy', (route) =>
    json(route, { level: 'healthy', preference: 'balanced', windows: [], services: [], sources }),
  );
  await page.route('**/api/v1/energy/agent-defaults', async (route) => {
    if (route.request().method() === 'PUT') {
      value = route.request().postDataJSON();
      saved.push(value);
    }
    await json(route, { value, options });
  });

  await page.goto('/settings');
  const section = page.getByRole('region', { name: 'New tasks' });
  await expect(section.getByText('Codex gpt-6.1-terra · medium')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Minerals left' })).toHaveAttribute('aria-valuenow', '62');
  await expect(page.getByRole('progressbar', { name: 'Gas left' })).toHaveAttribute('aria-valuenow', '40');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await artifactShot(page, { path: testInfo.outputPath('settings-390x844.png') });
  await section.screenshot({ path: testInfo.outputPath('section-new-tickets.png') });
  await page.locator('[data-part="resources"]').screenshot({ path: testInfo.outputPath('row-resources.png') });

  await section.getByRole('button', { name: 'Claude' }).click();
  await expect(section.getByText('Claude opus-5-5 · medium')).toBeVisible();
  // The board's `select.input` is a field like any other: 52px with its edge.
  expect((await section.locator('.ogm-glass-select').boundingBox())!.height).toBe(52);
  await section.getByRole('combobox', { name: 'Effort' }).selectOption('max');
  await expect(section.getByText('Claude opus-5-5 · max')).toBeVisible();
  expect(saved).toEqual([
    { backend: 'claude', model: 'opus-5-5', effort: 'medium' },
    { backend: 'claude', model: 'opus-5-5', effort: 'max' },
  ]);
});
