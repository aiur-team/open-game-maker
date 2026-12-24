import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';
import { buildId, installGameApi } from './support/mock-game-api';
import { bridgeState, setHidden } from './support/visibility';

test.use({ serviceWorkers: 'block' });
test.describe.configure({ timeout: 300_000 });

const at = '2026-12-24T00:00:00.000Z';
const job = {
  id: 'j_bug',
  gameId: 'game',
  branchId: 'main',
  creatorId: 'u1',
  kind: 'feature',
  complexity: 1,
  state: 'queued',
  pausedReason: null,
  start: 'now',
  startAt: null,
  slot: 'normal',
  plan: { title: 'Bug: The door never opens', tickets: [] },
  reservation: { nodes: [], total: 0 },
  reservationUnits: 0,
  usageUnits: 0,
  aiurRepo: null,
  aiurIssueNumber: null,
  idempotencyKey: 'edit:bug-1',
  createdAt: at,
  updatedAt: at,
  terminalAt: null,
};

/* The chat of a report stands over the pause menu it was sent from. Its Menu makes the chat inert, so a menu that stays
   hidden leaves a screen that answers no tap at all. */
for (const [name, viewport] of [
  ['upright', { width: 390, height: 844 }],
  ['sideways', { width: 844, height: 390 }],
] as const) {
  test(`${name}: Menu and Back work in the chat of a bug report`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'desktop', 'touch only');
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await page.route('**/api/v1/games', (route) =>
      route.fulfill({ json: { games: [{ id: 'game', ownerId: 'u1', title: 'Goblin Cellar', canEdit: true }] } }),
    );
    let filed = false;
    await page.route(/\/api\/v1\/jobs(\?.*)?$/, (route) => {
      if (route.request().method() === 'POST') {
        filed = true;
        return route.fulfill({ status: 202, json: { ...job, jobId: job.id } });
      }
      return route.fulfill({ json: { jobs: filed ? [job] : [] } });
    });
    await page.route('**/api/v1/reports', (route) =>
      route.fulfill({ status: 202, json: { reportId: 'r_1', route: 'stored' } }),
    );
    await page.route('**/api/v1/jobs/j_bug/chat*', (route) =>
      route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' }),
    );
    await page.goto(`/g/game?test&build=${buildId}`);
    await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
    await page.getByRole('button', { name: 'Menu', exact: true }).tap();
    const paused = page.getByRole('dialog', { name: /^(Paused|Game menu)$/ });
    await paused.getByRole('button', { name: 'Report a bug' }).tap();
    const report = page.getByRole('dialog', { name: 'Report a bug' });
    const text = report.getByRole('textbox', { name: 'Describe the issue' });
    const type = report.getByRole('button', { name: 'Type instead' });
    await expect(text.or(type)).toBeVisible();
    if (await type.isVisible()) await type.tap();
    await text.fill('The door never opens');
    await report.getByRole('button', { name: 'Send' }).tap();
    await report.getByRole('button', { name: 'Keep talking to the agent' }).tap();

    const chat = page.getByRole('dialog', { name: job.plan.title });
    const chatMenu = chat.getByRole('link', { name: /Menu|request/i });
    const menu = page.locator('[data-menu="window"]').getByRole('dialog', { name: 'Menu' });
    await expect(chat).toBeVisible();
    for (const step of ['opened', 'after another app']) {
      if (step !== 'opened') {
        await setHidden(page, true);
        await setHidden(page, false);
      }
      await chatMenu.tap();
      await expect(menu, step).toBeVisible();
      await artifactShot(page, { path: testInfo.outputPath(`${name} menu ${step}.png`) });
      await menu.getByRole('button', { name: 'Close menu' }).tap();
      await expect(menu).toBeHidden();
    }

    await chat.getByRole('button', { name: 'Back' }).tap();
    await expect(chat).toBeHidden();
    await expect(paused.getByRole('button', { name: 'Resume' })).toBeVisible();
  });
}
