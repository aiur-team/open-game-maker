import { expect, test } from '@playwright/test';

import { DEFAULT_AGENT_RULES, type AgentRules } from '@ogm/contracts/browser';

import { installAuthRoutes } from './fixtures/auth-routes';
import { energyView } from './fixtures/energy';
import { artifactShot } from './support/artifact-shot';

// #5123: how new tasks get their agent. The order is set by dragging, and by keys that leave the page where it is.
test('an admin orders the agents and gives small tasks a smaller model', async ({ page, isMobile }, testInfo) => {
  let stored: AgentRules = { ...DEFAULT_AGENT_RULES, priority: ['claude', 'codex'] };
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({
      json: {
        user: { id: 'u1', email: 'kim@example.com' },
        platformRole: 'admin',
        capability: 'creator',
        requireGameGrants: false,
        name: 'Kim',
        nameSetupRequired: false,
      },
    }),
  );
  await page.route('**/api/v1/me/agents', (route) => route.fulfill({ json: { agents: [] } }));
  await page.route('**/api/v1/energy', (route) => route.fulfill({ json: energyView }));
  await page.route('**/api/v1/energy/agent-rules', (route) => {
    if (route.request().method() === 'PUT') stored = route.request().postDataJSON() as AgentRules;
    return route.fulfill({ json: stored });
  });
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto('/settings/agents');
  const claude = page.getByRole('button', { name: 'Move Claude' });
  await claude.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await artifactShot(page, { path: testInfo.outputPath('agents.png') });

  const from = (await claude.boundingBox())!;
  const to = (await page.getByRole('button', { name: 'Move Codex' }).boundingBox())!;
  await page.mouse.move(from.x + 22, from.y + 22);
  await page.mouse.down();
  await page.mouse.move(to.x + 22, to.y + 22, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => stored.priority).toEqual(['codex', 'claude']);

  // The press that ended the drag left the row down, so the arrows move the focus and not the row.
  await expect(claude).toHaveAttribute('aria-pressed', 'false');
  await claude.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => stored.priority).toEqual(['claude', 'codex']);
  await expect(claude).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/settings\/agents$/);

  await page.getByRole('button', { name: /^Tiny/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Tiny tasks' });
  await sheet.getByRole('group', { name: 'Claude model' }).getByRole('button', { name: 'Haiku' }).click();
  await expect(sheet.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
  await artifactShot(page, { path: testInfo.outputPath('size.png') });
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => stored.routing['1']).toEqual(['claude:haiku', 'codex:sol']);
});
