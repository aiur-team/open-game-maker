import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { buildId } from './support/mock-game-api';
import { bridgeState } from './support/visibility';

const nextBuild = `${buildId.slice(0, -1)}1`;
const key = 'combat.damage@global';

test.use({ serviceWorkers: 'block' });

async function openWithBuild(page: Page, landed = false) {
  const sessions: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().endsWith('/branches/main/lease')) return;
    sessions.push((request.postDataJSON() as { sessionId: string }).sessionId);
  });
  let answered: unknown;
  let arrived = landed;
  const toBuildId = landed ? buildId : nextBuild;
  await openShell(page, 'Goblin Cellar', {
    routes: async () => {
      await page.route(/\/games\/game\/branches\/main\/design(\?|$)/u, async (route) => {
        if (!arrived || (landed && !answered)) return route.fallback();
        const doc = { schemaVersion: 1, globals: { 'combat.damage': answered ? 1.5 : 2 }, entities: {} };
        return route.fulfill({ json: { rev: answered ? 10 : 9, buildId: toBuildId, doc, overrides: [] } });
      });
      await page.route(/\/api\/v1\/jobs(\?|$)/u, (route) => {
        const done = { id: 'j1', gameId: 'game', branchId: 'main', state: 'done', stage: 'ready' };
        return route.fulfill({
          json: { jobs: arrived && !landed ? [{ ...done, updatedAt: '2027-01-02T00:00:00.000Z' }] : [] },
        });
      });
      await page.route(`**/branches/main/reapply/${toBuildId}`, (route) =>
        route.fulfill({
          json: {
            ...{ gameId: 'game', branchId: 'b_main', fromBuildId: buildId, toBuildId },
            ...{ carried: ['boss.shield@global'], renamed: [], needsChoice: [], dropped: [] },
            conflicts: [{ key, mine: 2, builder: 1.5 }],
          },
        }),
      );
      await page.route(`**/branches/main/reapply/${toBuildId}/answers`, (route) => {
        answered = route.request().postDataJSON();
        return route.fulfill({ json: { rev: 10 } });
      });
    },
  });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  return { land: () => (arrived = true), answer: () => answered, sessions };
}

type Build = Awaited<ReturnType<typeof openWithBuild>>;

async function takeNew(page: Page, build: Build) {
  const card = page.getByRole('dialog', { name: 'The new version changes things you set' });
  await expect(card).toBeVisible({ timeout: 60_000 });
  const damage = card.getByRole('group', { name: 'Damage' });
  await expect(damage.getByRole('button', { name: 'Yours: 2×' })).toHaveAttribute('aria-pressed', 'true');
  await damage.getByRole('button', { name: 'New: 1.5×' }).click();
  await card.getByRole('button', { name: 'Open the new version' }).click();
  await expect(card).toBeHidden();
  expect(build.answer()).toMatchObject({ answers: [{ key, choice: 'use_builder' }] });
  /* The editor behind the card goes on: nobody took its lease away. */
  await expect(page.getByText('This window can no longer save', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Read only', { exact: false })).toHaveCount(0);
  expect(build.answer()).toMatchObject({ sessionId: build.sessions[0] });
}

/* The app asked an address that no server had, so a new build came without a word about the maker's changes (#5277). */
test('a new build asks its maker about a change that it touches, and opens with the answer', async ({ page }) => {
  const build = await openWithBuild(page);
  build.land();
  await takeNew(page, build);
});

test('a maker who was away when the build came is asked when they open the editor', async ({ page }) => {
  await takeNew(page, await openWithBuild(page, true));
});
