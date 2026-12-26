import { fileURLToPath } from 'node:url';

import { expect as baseExpect, type Page } from '@playwright/test';

import { derivedShortCode } from '../../../services/api/src/short-codes/codes';
import { GRANT_SECRET, INTERNAL_SECRET, defaultTimings, startHarness } from '../../../services/rooms/test/helpers';
import type { GameRoom } from '../../../services/rooms/src/game-room';
import { forwardSystemApi, signIn, test, type System } from './support/auth-system';
import { bridgeOrigin } from './support/visibility';

const expect = baseExpect.configure({ timeout: 20_000 });
const buildDirectory = fileURLToPath(new URL('./fixtures/bridge-game/', import.meta.url));

async function forwardGameHost(page: Page, gamesOrigin: string) {
  await page.route(
    (url) => url.origin === bridgeOrigin,
    async (route) => {
      const { pathname, search } = new URL(route.request().url());
      try {
        const response = await route.fetch({ url: new URL(pathname + search, gamesOrigin).href, maxRedirects: 0 });
        await route.fulfill({ response });
      } catch {
        await route.abort('failed').catch(() => undefined);
      }
    },
  );
}

test.describe.configure({ timeout: 480_000 });
test.use({ hasTouch: true, serviceWorkers: 'block' });

test('a play-only guest can ready and start a published room from a shell invite', async ({
  baseURL,
  browser,
  page: host,
  system,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one Chromium instance covers both accounts');
  if (!baseURL) throw new Error('browser base URL is required');

  await signIn(host, system, 'player@example.test', 'Test host');
  system.seedChat();
  const game = await system.seedEditor(buildDirectory);
  system.publishListed();
  const guestContext = await browser.newContext({ baseURL, hasTouch: true, serviceWorkers: 'block' });
  try {
    const guest = await guestContext.newPage();
    await forwardSystemApi(guest, baseURL, system);
    system.setAccountRole('peer@example.test', 'player');
    await signIn(guest, system, 'peer@example.test', 'Test guest');
    system.givePeerPlayAccess(game.gameId);
    const access = await guest.evaluate(async (gameId) => {
      const [me, game] = await Promise.all([fetch('/api/v1/me'), fetch(`/api/v1/games/${gameId}`)]);
      return { capability: (await me.json()).capability, status: game.status, canEdit: (await game.json()).canEdit };
    }, game.gameId);
    expect(access).toEqual({ capability: 'player', status: 200, canEdit: false });

    const relay = await startHarness({ timings: { ...defaultTimings, idleDisposeSec: 300 } });
    try {
      const server = relay.gameServer.transport.server;
      const address = server?.address();
      if (!server || !address || typeof address === 'string') throw new Error('rooms server did not bind');
      // The public ingress strips this prefix before sending traffic to the relay.
      server.prependListener('request', (request) => {
        if (request.url?.startsWith('/ws/rooms/')) request.url = request.url.slice('/ws/rooms'.length);
      });
      system.configureRooms(`http://127.0.0.1:${address.port}`, INTERNAL_SECRET, GRANT_SECRET);
      await Promise.all([forwardGameHost(host, game.origin), forwardGameHost(guest, game.origin)]);
      await exercisePublishedInvite(host, guest, game, relay.testServer, system);
    } finally {
      await relay.testServer.shutdown();
    }
  } finally {
    await guestContext.close();
  }
});

/** Opens the room's link without an account signed in, and signs in on the way. */
async function openSignedOut(page: Page, link: string, system: System) {
  await page.context().clearCookies();
  await page.goto(link, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/signin\?next=%2Ftest-game%2Fjoin%2F/);
  const sent = system.outbox().length;
  await page.getByLabel('Email').fill('peer@example.test');
  await page.getByRole('button', { name: 'Join', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const mail = system.outbox()[sent]?.text.match(/https?:\/\/\S+/)?.[0];
  if (!mail) throw new Error('local outbox has no magic link');
  await page.goto(mail, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Not now' }).tap();
}

async function exercisePublishedInvite(
  host: Page,
  guest: Page,
  game: { gameId: string; buildId: string },
  relay: Awaited<ReturnType<typeof startHarness>>['testServer'],
  system: System,
) {
  const gamePath = `/g/${game.gameId}`;
  const branchesPath = `/api/v1/games/${game.gameId}/branches/`;
  const historyReads: string[] = [];
  guest.on('request', (request) => {
    const { pathname, searchParams } = new URL(request.url());
    const rev = searchParams.get('rev');
    if (pathname.startsWith(branchesPath) && pathname.endsWith('/design') && rev !== null && rev !== 'head') {
      historyReads.push(rev);
    }
  });

  await host.bringToFront();
  // The short link of the build that the game shows anyway.
  await host.goto(`/test-game/build/${derivedShortCode(game.buildId)}?mode=play`, { waitUntil: 'domcontentloaded' });
  await expect(host).toHaveURL((url) => url.pathname === gamePath && url.searchParams.get('build') === game.buildId);
  await expect(host.frameLocator('.game-frame iframe').locator('#canvas')).toHaveText('Bridge fixture', {
    timeout: 60_000,
  });
  await host.getByRole('button', { name: 'Menu', exact: true }).click();
  await host.getByRole('button', { name: 'More', exact: true }).click();
  const [invite] = await Promise.all([
    host.waitForResponse((response) => /\/api\/v1\/rooms\/[^/]+\/invites$/.test(new URL(response.url()).pathname)),
    host.getByRole('button', { name: 'Invite', exact: true }).click(),
  ]);
  expect(invite.status()).toBe(201);
  const invitation = (await invite.json()) as { url: string; code: string };
  expect(invitation.code).toMatch(/^[0-9a-z]{6}$/);
  expect(new URL(invitation.url).pathname).toBe(`/test-game/join/${invitation.code}`);
  const roomId = new URL(invite.url()).pathname.split('/').at(-2);
  if (!roomId) throw new Error('invitation response has no room ID');
  const room = relay.getRoomById<GameRoom>(roomId);
  const hostLobby = host.getByRole('region', { name: 'Test game room' });
  await expect(hostLobby.getByRole('button', { name: 'Ready' })).toBeVisible({ timeout: 60_000 });
  // Connected, the host still has the link (#3897).
  const inviteDialog = host.getByRole('dialog', { name: 'Invite' });
  await expect(inviteDialog).toBeVisible();
  await expect(inviteDialog).toContainText(invitation.code);
  await inviteDialog.getByRole('button', { name: 'Close' }).click();

  await guest.bringToFront();
  await openSignedOut(guest, invitation.url, system);
  await expect(guest).toHaveURL((url) => url.searchParams.get('room') === roomId);
  // The code alone, as somebody types it who heard it.
  await guest.goto('/join', { waitUntil: 'domcontentloaded' });
  await guest
    .getByRole('textbox', { name: 'Room code or invite link' })
    .fill(` ${invitation.code.slice(0, 3).toUpperCase()}-${invitation.code.slice(3).toUpperCase()} `);
  const [joined] = await Promise.all([
    guest.waitForResponse((response) => new URL(response.url()).pathname === `/api/v1/join/${invitation.code}`),
    guest.getByRole('button', { name: 'Join room' }).tap(),
  ]);
  expect(joined.status()).toBe(200);
  expect(await joined.json()).toMatchObject({
    roomId,
    pin: { gameId: game.gameId, branchId: 'main', buildId: game.buildId },
  });
  const guestLobby = guest.getByRole('region', { name: 'Test game room' });
  const guestReady = guestLobby.getByRole('button', { name: 'Ready' });
  await expect(guestReady).toBeVisible({ timeout: 60_000 });
  for (const lobby of [hostLobby, guestLobby]) {
    await expect(lobby.getByRole('listitem')).toHaveCount(2);
    await expect(lobby.getByRole('listitem').filter({ hasText: 'Test host' })).toContainText('Waiting');
    await expect(lobby.getByRole('listitem').filter({ hasText: 'Test guest' })).toContainText('Waiting');
  }
  await guestReady.click();
  await expect(hostLobby.getByRole('listitem').filter({ hasText: 'Test guest' })).toContainText('Ready');
  await host.bringToFront();
  const start = hostLobby.getByRole('button', { name: 'Start', exact: true });
  await expect(start).toBeDisabled();
  await hostLobby.getByRole('button', { name: 'Ready', exact: true }).click();
  await expect(guestLobby.getByRole('listitem').filter({ hasText: 'Test host' })).toContainText('Ready');
  await expect(start).toBeEnabled();
  await start.click();
  await expect.poll(() => room.state.epoch).not.toBe('');
  await expect(hostLobby).toBeHidden();
  await expect(guestLobby).toBeHidden();
  expect(historyReads).toEqual([]);

  const access = (page: Page) =>
    page.evaluate((path) => fetch(path).then((response) => response.status), `${branchesPath}main/design?rev=0`);
  expect(await access(host)).toBe(200);
  expect(await access(guest)).toBe(403);
}
