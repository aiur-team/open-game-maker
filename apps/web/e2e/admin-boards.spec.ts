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

test("keeps every dialog's buttons above the chat bar", async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installAnswers(page);
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    const clear = async (name: string) => {
      const button = page.getByRole('button', { name, exact: true });
      await button.scrollIntoViewIfNeeded();
      await expect
        .poll(async () => {
          const box = await button.boundingBox();
          return box ? box.y + box.height : null;
        })
        .toBeLessThanOrEqual(height - 68);
    };
    // The bar itself needs chat access, which this fixture has not; it marks the page with this class.
    const showChatBar = () => page.evaluate(() => document.body.classList.add('has-executor-chat-bar'));
    await page.goto('/settings/people');
    await showChatBar();
    await page.getByRole('list', { name: 'Members' }).getByRole('button', { name: /Casey/ }).click();
    await clear('Done');
    await page.goto('/settings/tools/invites');
    await showChatBar();
    await page.getByRole('button', { name: 'Revoke' }).first().click();
    await clear('Confirm');
  }
});
