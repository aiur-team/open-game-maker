import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import type { AdminAllowedUser, AllowListRole } from '../src/routes/admin/types';
import { installAuthRoutes } from './fixtures/auth-routes';
import { expectAlignedHeader } from './support/admin-header';
import { artifactShot } from './support/artifact-shot';
import { taskCommandId, taskItem } from './support/task-fixtures';

const ids = {
  game: 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f',
  job: 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f',
  invite: 'i_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f',
  member: 'u_member',
};

const owner = account('u1', 'owner@example.com', 'admin');
const player = account(ids.member, 'member@example.com', 'player');
const ownerName = 'Taylor';
const memberName = 'Casey';
const game = {
  id: ids.game,
  ownerId: 'u1',
  title: 'Moonlight Door',
  visibility: 'private',
  repoVisibility: 'private',
  repo: null,
  createdAt: '2026-11-01T08:00:00.000Z',
  delistedAt: null as string | null,
};
const job = {
  id: ids.job,
  gameId: ids.game,
  branchId: 'main',
  creatorId: ids.member,
  kind: 'feature',
  complexity: 3,
  state: 'running',
  pausedReason: null,
  start: 'now',
  startAt: null,
  slot: 'edit',
  plan: { title: 'Moonlight Door', summary: 'Add the door.', scope: { included: [], excluded: [] }, tickets: [] },
  reservation: { amountMicroUsd: 400_000, sizeClass: 'medium', confidence: 'low' },
  hardCapMicroUsd: 400_000,
  usageMicroUsd: 250_000,
  aiurRepo: null,
  aiurIssueNumber: 86,
  aiurSpendCapMicroUsd: null,
  idempotencyKey: null,
  createdAt: '2026-11-01T09:00:00.000Z',
  updatedAt: '2026-11-01T09:10:00.000Z',
  terminalAt: null,
};

test.use({ serviceWorkers: 'block' });

/** The build allowances are folded on a phone and open on a computer (AdminCosts.dc.html). */
async function openAllowances(page: Page) {
  const fold = page.getByRole('button', { name: 'Build allowances' });
  if ((await fold.getAttribute('aria-expanded')) === 'false') await activate(fold);
}

test('sends someone who is not an admin from an admin page to their own account', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installAdminRoutes(page, 'none');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/settings\/account$/);
});

test('shows a responsive build timeline and the complete activity set', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installAdminRoutes(page);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });

  await page.goto(`/settings/tools/builds/${ids.job}?test`);

  await expect(page.getByRole('img', { name: 'Build timeline' })).toBeVisible();
  for (const label of [
    'Asset pipeline',
    'Level building',
    'Gameplay code',
    'Animation & VFX',
    'Audio',
    'UI & HUD',
    'Playtesting',
    'Deploy & release',
    'Writing',
  ]) {
    await expect(page.getByLabel('Activity minutes').getByText(label)).toBeVisible();
  }
  const widths = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport + 1);
  await expect
    .poll(() =>
      page.evaluate(() => {
        type AdminWindow = Window & { __ogmHost?: { admin?: { route: string; lastTimeline: unknown } } };
        return (window as AdminWindow).__ogmHost?.admin;
      }),
    )
    .toMatchObject({ route: `/settings/tools/builds/${ids.job}`, lastTimeline: { jobId: ids.job } });
});

test('persists confirmed admin changes, retries failures, and refetches their views', async ({ page }) => {
  test.slow();
  await installAuthRoutes(page, { signedIn: true });
  const requests = await installAdminRoutes(page);

  // Accounts come from the allow list (core#2272): no Members screen; Tools > Game invites lists play and room invites.
  await page.goto('/settings/tools/invites?test');
  await expect(page.getByRole('heading', { name: 'Invitations' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Members' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create invite' })).toHaveCount(0);
  const inviteRow = page.getByRole('row').filter({ hasText: 'friend@example.com' });
  await expect(inviteRow).toContainText('play');
  await expect(inviteRow).toContainText('pending');
  await activate(inviteRow.getByRole('button', { name: 'Revoke' }));
  requests.failInviteRevokes = true;
  await activate(page.getByRole('button', { name: 'Confirm' }));
  await expect(page.getByRole('alert')).toHaveText('Change could not be saved. Try again.');
  requests.failInviteRevokes = false;
  await activate(page.getByRole('button', { name: 'Confirm' }));
  await expect.poll(() => requests.inviteRevokes).toBe(2);
  // The dialog closes only after the successful mutation has refetched invitations.
  await expect(page.getByRole('alertdialog')).not.toBeVisible({ timeout: 15_000 });
  await expect(inviteRow).toContainText('revoked');

  await page.goto('/settings/budget?test');
  await openAllowances(page);
  await page.getByLabel('Creation slots').fill('3');
  await activate(page.getByRole('button', { name: 'Save settings' }));
  await activate(page.getByRole('button', { name: 'Confirm' }));
  await expect.poll(() => requests.settingsPatches).toHaveLength(1);
  expect(requests.settingsPatches[0]).toEqual({ resetZone: 'UTC', slots: { new_game: 3, edit: 2 } });
  await expect(page.getByLabel('Creation slots')).toHaveValue('3');
});

test('relists a delisted game after confirmation and refreshes its visibility', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  const requests = await installAdminRoutes(page, 'admin', { ...game, delistedAt: '2026-11-02T00:00:00.000Z' });
  await page.goto(`/all?spotlight=${ids.game}`);
  const spotlight = page.getByRole('region', { name: `${game.title} spotlight` });
  const delisted = spotlight.getByText('Delisted', { exact: true });
  await expect(delisted).toBeVisible();
  await activate(spotlight.getByRole('button', { name: `${game.title} settings` }));
  await activate(page.getByRole('button', { name: 'Settings', exact: true }));
  const publication = spotlight.locator('.ogm-glass-row').filter({ hasText: 'Published version' });
  await expect(publication).toContainText('1.2.0');
  const relist = page.getByRole('button', { name: 'Relist', exact: true });
  await activate(relist);
  const dialog = page.getByRole('alertdialog', { name: 'Relist this game?' });
  await activate(dialog.getByRole('button', { name: 'Cancel' }));
  expect(requests.relists).toBe(0);
  await expect(delisted).toBeVisible();

  await activate(relist);
  const relistResponse = page.waitForResponse(
    (response) => response.url().endsWith(`/admin/games/${ids.game}/relist`) && response.request().method() === 'POST',
  );
  await activate(dialog.getByRole('button', { name: 'Confirm' }));
  expect((await relistResponse).ok()).toBe(true);
  expect(requests.relists).toBe(1);
  await expect(dialog).not.toBeVisible();
  await expect(delisted).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delist', exact: true })).toBeVisible();
  await expect(publication).toContainText('1.2.0');
});

// Kevin 2026-12-02: the menu button's look changed without his review (glass orb, #1714) and covered the Admin title,
// and a group name sat under the logo. Kevin 2026-12-03 kept the glass orb with its progress ring ("I kind of like
// that it has the progress bar"); nothing fixed in the header (logo, menu, its count) may cover the page title.
test('keeps the menu orb clear of the title on a phone', async ({ page }, testInfo) => {
  await installAuthRoutes(page, { signedIn: true });
  await installAdminRoutes(page);
  const command = {
    game_id: ids.game,
    game_title: game.title,
    job_id: null,
    ticket: '86',
    title: 'Door colour',
    summary: 'Door colour',
    command_id: taskCommandId(500),
    decision_id: taskCommandId(500),
    version: 1,
    question: 'Which colour should the door be?',
    options: [
      { id: 'o1', label: 'Gold' },
      { id: 'o2', label: 'Silver' },
    ],
    blocking: false,
    opened_at: '2026-11-08T01:00:00.000Z',
    review_number: 1,
  };
  await page.route('**/api/v1/me/commands', (route) => json(route, { commands: [command], sessions: [] }));
  await page.route('**/api/v1/me/tasks', (route) => json(route, { tasks: [taskItem(command)], incomplete: false }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings/people?test');
  const title = page.getByRole('heading', { level: 1, name: 'Settings' });
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const count = menu.locator('.studio-menu-badge');
  await expect(title).toBeVisible();
  await expect(count).toHaveText('1');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await artifactShot(page, { path: testInfo.outputPath('admin-header-phone.png') });
  await expect(page.getByText('Door Family')).toHaveCount(0);
  await expect(menu).toHaveClass(/ogm-glass-orb/);
  await expectAlignedHeader(page, 'Settings');
  const titleBox = await title.boundingBox();
  for (const fixed of [menu, count]) {
    const box = await fixed.boundingBox();
    if (!titleBox || !box) throw new Error('header element not laid out');
    const overlaps =
      box.x < titleBox.x + titleBox.width &&
      titleBox.x < box.x + box.width &&
      box.y < titleBox.y + titleBox.height &&
      titleBox.y < box.y + box.height;
    expect(overlaps, `${await fixed.evaluate((element) => element.className)} covers the title`).toBe(false);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(title).toBeVisible();
  await expectAlignedHeader(page, 'Settings');
  await expect(page.locator('.studio-logo'), 'Kevin 12-18: no GM logo on settings pages').toBeHidden();
});

test('keeps the title readable and the invite reachable on a narrow phone with larger text', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installAdminRoutes(page);
  await page.addInitScript(() => localStorage.setItem('ogm.settings', JSON.stringify({ textScale: 1.4 })));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/settings/people');

  const title = page.getByRole('heading', { level: 1, name: 'Settings' });
  await expect(title).toBeVisible();
  expect(await title.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  /* The open tab is in view although six tabs are wider than the phone. */
  await expect(page.getByRole('link', { name: 'People', exact: true })).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send invite' })).toBeInViewport({ ratio: 1 });
});

test('walks the tabs and looks after the people', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  const requests = await installAdminRoutes(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');

  await expectAlignedHeader(page, 'Settings');
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue(ownerName);
  const tabs = page.getByRole('navigation', { name: 'Settings' });
  await expect(tabs.getByRole('link')).toHaveText(['Account', 'Display', 'Agents', 'Budget', 'People', 'Tools']);
  await tabs.getByRole('link', { name: 'Display' }).click();
  const left = page.getByRole('group', { name: 'Touch button side' }).getByRole('button', { name: 'Left' });
  await left.click();
  await page.reload();
  await expect(left).toHaveAttribute('aria-pressed', 'true');
  await tabs.getByRole('link', { name: 'People' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).press('Enter');
  await expect(page.getByRole('region', { name: `${game.title} spotlight` })).toBeVisible();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/people$/);

  const list = page.getByRole('list', { name: 'Members' });
  await expect(list.getByRole('progressbar').first()).toHaveAttribute('aria-valuenow', '75');
  const invited = page.getByRole('list', { name: 'Invited to the app' });
  await invited.getByRole('button', { name: 'Resend the invite to pending@example.com' }).click();
  await expect.poll(() => requests.userResends).toEqual(['pending@example.com']);

  const member = list.getByRole('button', { name: new RegExp(memberName) });
  await expect(member).toContainText('Maker');
  const sheet = page.getByRole('dialog', { name: memberName });
  await member.focus();
  await page.keyboard.press('Enter');
  await expect(sheet.getByRole('button', { name: 'Player' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(member).toBeFocused();
  await page.keyboard.press('Enter');
  await sheet.getByRole('button', { name: 'Player' }).click();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
  await expect(member).toContainText('Player');
  expect(requests.userRoleChanges).toEqual([{ email: player.email, role: 'player' }]);

  const inviteEmail = 'tester@example.com';
  await page.getByRole('button', { name: 'Invite someone' }).press('Enter');
  const email = page.getByRole('textbox', { name: 'Email' });
  await expect(email).toBeFocused();
  await expectFlatInput(email);
  await email.fill(inviteEmail);
  /* A draft stays when the phone turns. */
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(email).toHaveValue(inviteEmail);
  await page.getByRole('group', { name: 'Role' }).getByRole('button', { name: 'Maker' }).click();
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(invited).toContainText(inviteEmail);
  expect(requests.userInvites).toEqual([{ email: inviteEmail, role: 'maker' }]);

  await page.setViewportSize({ width: 390, height: 844 });
  await member.click();
  await sheet.getByRole('button', { name: 'Remove user' }).click();
  const confirmRemoval = page.getByRole('alertdialog', { name: 'Remove user?' });
  await expect(confirmRemoval).toContainText(player.email);
  expect(requests.userRemovals).toEqual([]);
  await confirmRemoval.getByRole('button', { name: 'Confirm' }).click();
  await expect(member).toHaveCount(0);
  expect(requests.userRemovals).toEqual([player.email]);
});

async function expectFlatInput(input: Locator) {
  await expect(input).toHaveCSS('border-top-width', '0px');
  await expect(input).toHaveCSS('box-shadow', 'none');
  await expect(input).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
}

async function installAdminRoutes(
  page: Page,
  platformRole: 'admin' | 'maintainer' | 'none' = 'admin',
  initialGame = game,
) {
  const requests = {
    failInviteRevokes: false,
    inviteRevokes: 0,
    relists: 0,
    settingsPatches: [] as unknown[],
    userInvites: [] as { email: string; role: AllowListRole }[],
    userRemovals: [] as string[],
    userResends: [] as string[],
    userRoleChanges: [] as { email: string; role: AllowListRole }[],
  };
  let currentGame = { ...initialGame };
  let currentSettings = { ...settings, slots: { ...settings.slots } };
  let allowedUsers: AdminAllowedUser[] = [
    {
      email: owner.email,
      name: ownerName,
      role: 'admin',
      addedBy: owner.userId,
      addedAt: '2026-11-01T00:00:00.000Z',
      lastSignInAt: '2026-11-01T08:00:00.000Z',
    },
    {
      email: 'pending@example.com',
      role: 'player',
      addedBy: owner.userId,
      addedAt: '2026-11-01T00:00:00.000Z',
      lastSignInAt: null,
    },
    {
      email: player.email,
      name: memberName,
      role: 'maker',
      addedBy: owner.userId,
      addedAt: '2026-11-01T00:00:00.000Z',
      lastSignInAt: '2026-11-01T08:00:00.000Z',
    },
  ];
  let invitations = [
    {
      id: ids.invite,
      kind: 'play' as const,
      email: 'friend@example.com',
      gameId: ids.game,
      roomId: null,
      inviterId: 'u1',
      expiresAt: '2099-12-01T00:00:00.000Z',
      acceptedAt: null,
      revokedAt: null as string | null,
      createdAt: '2026-11-01T00:00:00.000Z',
    },
  ];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === '/api/v1/me') {
      return json(route, {
        user: { id: 'u1', email: owner.email },
        platformRole,
        capability: 'creator',
        name: ownerName,
      });
    }
    if (path === '/api/v1/admin/users' && request.method() === 'GET') {
      return json(route, { users: allowedUsers });
    }
    if (path === '/api/v1/admin/users' && request.method() === 'POST') {
      const payload = request.postDataJSON() as { email: string; role: AllowListRole };
      requests.userInvites.push(payload);
      const user = {
        ...payload,
        addedBy: owner.userId,
        addedAt: '2026-11-02T00:00:00.000Z',
        lastSignInAt: null,
      };
      allowedUsers.push(user);
      return json(route, { user }, 201);
    }
    if (path === `/api/v1/admin/users/${encodeURIComponent(player.email)}` && request.method() === 'PATCH') {
      const payload = request.postDataJSON() as { role: AllowListRole };
      requests.userRoleChanges.push({ email: player.email, ...payload });
      const user = allowedUsers.find((entry) => entry.email === player.email);
      if (!user) return json(route, { error: 'user_not_found' }, 404);
      user.role = payload.role;
      return json(route, { user });
    }
    if (path === `/api/v1/admin/users/${encodeURIComponent(player.email)}` && request.method() === 'DELETE') {
      requests.userRemovals.push(player.email);
      allowedUsers = allowedUsers.filter((user) => user.email !== player.email);
      return route.fulfill({ status: 204, body: '' });
    }
    if (
      path === `/api/v1/admin/users/${encodeURIComponent('pending@example.com')}/invite` &&
      request.method() === 'POST'
    ) {
      requests.userResends.push('pending@example.com');
      return route.fulfill({ status: 204, body: '' });
    }
    if (path === '/api/v1/admin/invites' && request.method() === 'GET') {
      return json(route, { invitations });
    }
    if (path === `/api/v1/admin/invites/${ids.invite}` && request.method() === 'DELETE') {
      requests.inviteRevokes += 1;
      if (requests.failInviteRevokes) return json(route, { error: 'send_failed' }, 500);
      invitations = invitations.map((invitation) =>
        invitation.id === ids.invite ? { ...invitation, revokedAt: '2026-11-02T00:00:00.000Z' } : invitation,
      );
      return route.fulfill({ status: 204, body: '' });
    }
    if (path === '/api/v1/admin/settings' && request.method() === 'GET') {
      return json(route, currentSettings);
    }
    if (path === '/api/v1/admin/settings' && request.method() === 'PATCH') {
      const payload = request.postDataJSON() as Partial<typeof settings>;
      requests.settingsPatches.push(payload);
      currentSettings = {
        ...currentSettings,
        ...payload,
        slots: payload.slots ? { ...payload.slots } : currentSettings.slots,
      };
      return json(route, currentSettings);
    }
    if (path === '/api/v1/admin/budget') {
      return json(route, {
        dayMicroUsd: 300_000,
        platformCapMicroUsd: currentSettings.platformCapMicroUsd,
        resetsAt: '2026-11-02T00:00:00.000Z',
        unitLabel: 'stars',
        microUsdPerUnit: 100_000,
        slots: currentSettings.slots,
        inUse: { new_game: 1, edit: 1 },
        queued: [],
        accounts: [owner, player],
      });
    }
    if (path === `/api/v1/admin/games/${ids.game}/relist` && request.method() === 'POST') {
      requests.relists += 1;
      currentGame = { ...currentGame, delistedAt: null };
      return json(route, currentGame);
    }
    if (path === '/api/v1/admin/games') return json(route, { games: [{ ...currentGame, publishedVersion: '1.2.0' }] });
    if (path === '/api/v1/admin/builds') {
      return json(route, {
        builds: [{ job, game, member: { userId: player.userId, email: player.email }, retries: 1 }],
      });
    }
    if (path === `/api/v1/analytics/builds/${ids.job}/timeline`) return json(route, timeline());
    if (path === '/api/v1/analytics/rollups') return json(route, rollup(url));
    if (path === '/api/v1/games') return json(route, { games: currentGame.delistedAt ? [] : [currentGame] });
    if (path === '/api/v1/budget/status') return json(route, { unitLabel: 'stars' });
    if (path === '/api/v1/voice/token') return json(route, { error: 'unavailable' }, 503);
    if (path === '/api/v1/notifications/stream') {
      return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': connected\n\n' });
    }
    return json(route, { error: 'not_mocked', path, method: request.method() }, 404);
  });
  return requests;
}

const settings = {
  resetZone: 'UTC',
  unitLabel: 'stars',
  microUsdPerUnit: 100_000,
  platformCapMicroUsd: 1_000_000,
  slots: { new_game: 2, edit: 2 },
  hardCapMultiplier: 2,
};

function account(userId: string, email: string, role: 'admin' | 'player') {
  return {
    userId,
    email,
    role,
    dailyMicroUsd: 200_000,
    remainingMicroUsd: 150_000,
  };
}

function timeline() {
  return {
    jobId: ids.job,
    aiur: {
      phases: [
        { phase: 'brainstorm', at: '2026-11-01T09:00:00.000Z' },
        { phase: 'plan', at: '2026-11-01T09:01:00.000Z' },
        { phase: 'work', at: '2026-11-01T09:02:00.000Z' },
        { phase: 'review', at: '2026-11-01T09:09:00.000Z' },
      ],
      usageMicroUsd: 250_000,
      retries: 1,
    },
    activities: [
      {
        activity: 'playtesting',
        actor: 'agent',
        source: 'gm_cli',
        startedAt: '2026-11-01T09:03:00.000Z',
        endedAt: null,
        meta: {},
      },
    ],
    generatedAt: '2026-11-01T09:10:00.000Z',
  };
}

function rollup(url: URL) {
  const byActivity = Object.fromEntries(
    [
      'asset_pipeline',
      'level_building',
      'gameplay_code',
      'animation_vfx',
      'audio',
      'ui_hud',
      'playtesting',
      'deploy_release',
      'writing',
    ].map((activity) => [
      activity,
      { count: activity === 'playtesting' ? 1 : 0, durationMs: activity === 'playtesting' ? 60_000 : 0 },
    ]),
  );
  return {
    scope: url.searchParams.get('scope'),
    id: url.searchParams.get('id'),
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    builds: 1,
    usageMicroUsd: 250_000,
    byActivity,
  };
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function activate(locator: Locator) {
  await locator.click();
}
