import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

const date = '2026-11-01T08:00:00.000Z';
const answers: Record<string, unknown> = {
  users: {
    users: [
      { email: 'casey@example.com', role: 'maker', name: 'Casey', addedBy: 'u1', addedAt: date, lastSignInAt: date },
    ],
  },
  budget: {
    dayMicroUsd: 0,
    platformCapMicroUsd: 0,
    resetsAt: date,
    unitLabel: 'coins',
    microUsdPerUnit: 1,
    slots: { new_game: 1, edit: 1 },
    inUse: { new_game: 0, edit: 0 },
    queued: [],
    accounts: [],
  },
  settings: {
    resetZone: 'UTC',
    slots: { new_game: 1, edit: 1 },
    platformCapMicroUsd: 1,
    unitLabel: 'coins',
    microUsdPerUnit: 1,
  },
  invites: {
    invitations: [
      {
        id: 'i1',
        gameId: null,
        email: 'friend@example.com',
        kind: 'play',
        createdAt: date,
        expiresAt: '2099-01-01T00:00:00.000Z',
        acceptedAt: null,
        revokedAt: null,
      },
    ],
  },
};

async function installAnswers(page: Page) {
  await page.route(/\/api\/v1\/games(\?.*)?$/, (route) => route.fulfill({ json: { games: [] } }));
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({
      json: {
        user: { id: 'u1', email: 'admin@example.com', name: 'Admin' },
        platformRole: 'admin',
        capability: 'creator',
      },
    }),
  );
  await page.route('**/api/v1/admin/**', (route) => {
    const body = answers[new URL(route.request().url()).pathname.replace('/api/v1/admin/', '')];
    return body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, json: { error: 'not_found' } });
  });
}

test("keeps Save settings the size of its board's button", async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installAnswers(page);

  await page.goto('/settings/budget?test');

  // Folded on a phone, open on a computer.
  const fold = page.getByRole('button', { name: 'Build allowances' });
  if ((await fold.getAttribute('aria-expanded')) === 'false') await fold.click();
  // AdminCosts.dc.html: `.btn.go` is 52 px tall.
  const box = await page.getByRole('button', { name: 'Save settings' }).boundingBox();
  expect(box?.height).toBe(52);
});
