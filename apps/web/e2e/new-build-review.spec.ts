import { expect, test } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { buildId } from './support/mock-game-api';
import { bridgeState } from './support/visibility';

const nextBuild = `${buildId.slice(0, -1)}1`;
const key = 'combat.damage@global';

test.use({ serviceWorkers: 'block' });

/* The app asked an address that no server had, so a new build came without a word about the maker's changes (#5277). */
test('a new build asks its maker about a change that it touches, and opens with the answer', async ({ page }) => {
  let answered: unknown;
  let arrived = false;
  await openShell(page, 'Goblin Cellar', {
    routes: async () => {
      await page.route(/\/games\/game\/branches\/main\/design(\?|$)/u, async (route) => {
        if (!arrived) return route.fallback();
        const doc = { schemaVersion: 1, globals: { 'combat.damage': answered ? 1.5 : 2 }, entities: {} };
        return route.fulfill({ json: { rev: 9, buildId: nextBuild, doc, overrides: [] } });
      });
      await page.route(/\/api\/v1\/jobs(\?|$)/u, (route) => {
        const done = { id: 'j1', gameId: 'game', branchId: 'main', state: 'done', stage: 'ready' };
        return route.fulfill({ json: { jobs: arrived ? [{ ...done, updatedAt: '2027-01-02T00:00:00.000Z' }] : [] } });
      });
      await page.route(`**/branches/main/reapply/${nextBuild}`, (route) =>
        route.fulfill({
          json: {
            ...{ gameId: 'game', branchId: 'b_main', fromBuildId: buildId, toBuildId: nextBuild },
            ...{ carried: ['boss.shield@global'], renamed: [], needsChoice: [], dropped: [] },
            conflicts: [{ key, mine: 2, builder: 1.5 }],
          },
        }),
      );
      await page.route(`**/branches/main/reapply/${nextBuild}/answers`, (route) => {
        answered = route.request().postDataJSON();
        return route.fulfill({ json: { rev: 10 } });
      });
    },
  });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  arrived = true;
  const card = page.getByRole('dialog', { name: 'The new version changes things you set' });
  await expect(card).toBeVisible({ timeout: 60_000 });
  const damage = card.getByRole('group', { name: 'Damage' });
  await expect(damage.getByRole('button', { name: 'Yours: 2×' })).toHaveAttribute('aria-pressed', 'true');
  await damage.getByRole('button', { name: 'New: 1.5×' }).click();
  await card.getByRole('button', { name: 'Open the new version' }).click();
  await expect(card).toBeHidden();
  expect(answered).toMatchObject({ answers: [{ key, choice: 'use_builder' }] });
});
