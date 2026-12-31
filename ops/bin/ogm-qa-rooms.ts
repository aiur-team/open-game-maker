#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

import { transferLine, watchTransfer } from '../../packages/gm-cli/src/qa-transfer.ts';
import { MUTED_AUDIO_ENV } from '../../packages/gm-verify/src/mute.ts';
import { acquireSlot } from '../../packages/gm-verify/src/semaphore.ts';
import { gameFrame, seated, start } from '../../skills/gm-qa/journeys/two-accounts/blobs.mjs';
import { qaAppOrigin } from './qa-app-origin.ts';

const require = createRequire(join(import.meta.dirname, '../../packages/gm-verify/package.json'));
const { devices, webkit } = require('playwright') as typeof import('playwright');
type Page = import('playwright').Page;
type Browser = import('playwright').Browser;
type Cookie = { name: string; value: string };
/* Blobs shows its own room lobby once it says so, and the app then leaves its room panel out. */
type Game = { id: string; title: string; ownerId: string; lobbyInGame?: boolean };

const timeout = 90_000;
const transfers: ReturnType<typeof watchTransfer>[] = [];
const envDir = process.env.OGM_ENV_DIR || join(homedir(), '.config/ogm/env');
const readEnv = (file: string) => parseEnv(readFileSync(join(envDir, file), 'utf8'));

function session(values: Record<string, string>, role: string): Cookie {
  const { OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value, OGM_QA_SESSION_EXPIRES: expires } = values;
  if (!name || !value || !expires || !(Date.parse(expires) > Date.now()))
    throw new CheckError(`fresh ${role} QA session required`);
  return { name, value };
}

class CheckError extends Error {}

async function checkStep<T>(name: string, run: () => Promise<T>): Promise<T> {
  // Playwright errors include URLs, invitation codes, and locator call logs. Keep those out of deploy logs.
  try {
    const value = await run();
    console.log(`PASS ${name}`);
    return value;
  } catch {
    throw new CheckError(name);
  }
}

async function api<T>(app: string, cookie: Cookie, path: string): Promise<T> {
  const response = await fetch(new URL(`/api/v1${path}`, app), {
    headers: { cookie: `${cookie.name}=${cookie.value}` },
    signal: AbortSignal.timeout(timeout),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function pageFor(browser: Browser, app: string, cookie: Cookie): Promise<Page> {
  const context = await browser.newContext({
    ...devices['iPhone 13'],
    serviceWorkers: 'block',
  });
  transfers.push(watchTransfer(context));
  await context.addCookies([{ ...cookie, url: app }]);
  context.setDefaultTimeout(timeout);
  const page = await context.newPage();
  return page;
}

function gamePath(game: Game): string {
  return `/g/${encodeURIComponent(game.id)}`;
}

async function openGame(page: Page, app: string, game: Game): Promise<void> {
  await page.goto(new URL(`${gamePath(game)}?mode=play`, app).href, { waitUntil: 'domcontentloaded' });
  await page.locator('.game-frame iframe').waitFor();
}

async function openMore(page: Page): Promise<void> {
  if (await page.getByRole('button', { name: 'Invite', exact: true }).isVisible()) return;
  const more = page.getByRole('button', { name: 'More', exact: true });
  if (!(await more.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await more.click();
}

async function gameRoom(page: Page, game: Game, roomId: string): Promise<void> {
  await page.waitForURL(
    (url) =>
      url.pathname === gamePath(game) &&
      url.searchParams.get('room') === roomId &&
      url.searchParams.get('mode') !== 'edit',
  );
  await page.locator('.game-frame iframe').waitFor();
  if (await page.locator('.game-screen.is-editing').count()) throw new Error('editor opened');
}

function lobby(page: Page, game: Game) {
  return page.getByRole('region', { name: `${game.title} room`, exact: true });
}

async function joinedRoom(page: Page, game: Game, roomId: string, members: number): Promise<void> {
  await gameRoom(page, game, roomId);
  if (game.lobbyInGame) return seated(page, members);
  const room = lobby(page, game);
  const players = room.getByRole('list', { name: 'Players' }).getByRole('listitem');
  await players.nth(members - 1).waitFor();
  if ((await players.count()) !== members) throw new Error('wrong room roster');
  await room.getByRole('button', { name: 'Ready', exact: true }).waitFor();
  await room.getByRole('button', { name: 'Exit', exact: true }).waitFor();
}

async function ready(page: Page, game: Game): Promise<void> {
  const button = lobby(page, game).getByRole('button', { name: 'Ready', exact: true });
  await button.click();
  await button.and(page.locator('[aria-pressed="true"]')).waitFor();
}

/** Press what makes a room, and read the code and link that the app then asks for. */
async function invited(page: Page, app: string, press: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.origin === app &&
        /^\/api\/v1\/rooms\/[^/]+\/invites$/u.test(url.pathname) &&
        response.request().method() === 'POST'
      );
    }),
    press(),
  ]);
  if (response.status() !== 201) throw new Error('invitation was not created');
  const path = new URL(response.url()).pathname;
  const roomId = decodeURIComponent(path.split('/')[4]!);
  const { code, url } = (await response.json()) as { code: string; url: string };
  const invite = new URL(url);
  if (!/^[0-9a-z]{6}$/u.test(code) || invite.origin !== app || !invite.pathname.endsWith(`/join/${code}`))
    throw new Error('missing code or invite URL');
  return { code, roomId, url };
}

async function create(page: Page, app: string, game: Game): Promise<{ code: string; roomId: string; url: string }> {
  await openMore(page);
  const room = await invited(page, app, () => page.getByRole('button', { name: 'Invite', exact: true }).click());
  const dialog = page.getByRole('dialog', { name: 'Invite', exact: true });
  await dialog.getByText(room.code, { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await joinedRoom(page, game, room.roomId, 1);
  if (!game.lobbyInGame) await lobby(page, game).getByRole('button', { name: 'Start', exact: true }).waitFor();
  return room;
}

/** Before a match the app's menu offers Invite to makers only. A player hosts Blobs from its own Online menu. */
async function hostInGame(page: Page, app: string, game: Game): Promise<void> {
  const frame = await gameFrame(page);
  const press = (name: string) => frame.getByRole('button', { name, exact: true }).click();
  for (const name of ['Play', 'Online', 'Blobs', 'Ready']) await press(name);
  const { roomId } = await invited(page, app, () => press('Create room'));
  await joinedRoom(page, game, roomId, 1);
  await press('Leave room');
  await page.waitForURL((url) => !url.searchParams.has('room'));
}

async function leave(page: Page, game: Game): Promise<void> {
  const lobbyLeave = lobby(page, game).getByRole('button', { name: 'Exit', exact: true });
  if (await lobbyLeave.isVisible()) {
    await lobbyLeave.click();
  } else {
    await openMore(page);
    await page.getByRole('button', { name: /^[12] room members?$/u }).click();
    await page.getByRole('button', { name: 'End room', exact: true }).click();
  }
  await page.waitForURL((url) => !url.searchParams.has('room'));
}

async function journey(browser: Browser, app: string, game: Game, hostCookie: Cookie, peerCookie: Cookie) {
  const host = await pageFor(browser, app, hostCookie);
  const peer = await pageFor(browser, app, peerCookie);
  try {
    const room = await checkStep('non-owner hosts in the game', async () => {
      await openGame(host, app, game);
      return create(host, app, game);
    });
    await checkStep('second account opens the invite URL directly into the room', async () => {
      await peer.goto(room.url, { waitUntil: 'domcontentloaded' });
      await Promise.all([joinedRoom(peer, game, room.roomId, 2), joinedRoom(host, game, room.roomId, 2)]);
    });
    await checkStep('room code connects the same accounts to the same room', async () => {
      await peer.goto(new URL('/join', app).href, { waitUntil: 'domcontentloaded' });
      await peer.getByLabel('Room code or invite link').fill(room.code);
      await peer.getByRole('button', { name: 'Join room', exact: true }).click();
      await Promise.all([joinedRoom(peer, game, room.roomId, 2), joinedRoom(host, game, room.roomId, 2)]);
    });
    await checkStep('both seats ready up and the host starts their shared match', async () => {
      if (game.lobbyInGame) return start([host, peer]);
      await Promise.all([ready(host, game), ready(peer, game)]);
      await lobby(host, game).getByRole('button', { name: 'Start', exact: true }).click();
      await Promise.all(
        [host, peer].map(async (page) => {
          await lobby(page, game).waitFor({ state: 'hidden' });
          await gameRoom(page, game, room.roomId);
        }),
      );
    });
    await checkStep('host can create a fresh room after leaving one', async () => {
      await leave(host, game);
      await openGame(host, app, game);
      const next = await create(host, app, game);
      if (next.roomId === room.roomId) throw new Error('previous room reused');
      await leave(host, game);
    });
    await checkStep('failed invitation leaves the other account able to host', async () => {
      await peer.goto(new URL('/join/qa-rooms-invalid-invitation', app).href, { waitUntil: 'domcontentloaded' });
      await peer
        .getByRole('status')
        .filter({ hasText: /^(Room ended|Link expired or already used)$/u })
        .waitFor();
      await openGame(peer, app, game);
      if (game.lobbyInGame) return hostInGame(peer, app, game);
      await create(peer, app, game);
      await leave(peer, game);
    });
  } finally {
    await Promise.all([host.context().close(), peer.context().close()]);
  }
}

async function main() {
  const app = qaAppOrigin();
  if (!app.startsWith('https://')) throw new CheckError('QA app origin must use HTTPS');
  const qa = readEnv('qa.env');
  const host = session(qa, 'creator');
  const peer = session(readEnv('qa-health-player.env'), 'player');
  let hook: Record<string, string> = {};
  try {
    hook = readEnv('qa-hook.env');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const configuredOwnerGame = process.env.OGM_QA_ROOMS_OWNER_GAME || hook.OGM_QA_ROOMS_OWNER_GAME;
  const ownerGameId = configuredOwnerGame || qa.OGM_QA_GAME_ID;
  const [hostMe, peerMe, blobs] = await checkStep('two independent QA accounts can play the production game', () =>
    Promise.all([
      api<{ user: { id: string } }>(app, host, '/me'),
      api<{ user: { id: string } }>(app, peer, '/me'),
      api<{ game: Game }>(app, host, '/games/resolve/blobs').then(({ game }) =>
        api<Game>(app, host, `/games/${encodeURIComponent(game.id)}`),
      ),
      api<{ game: Game }>(app, peer, '/games/resolve/blobs'),
    ]),
  );
  if (!hostMe.user.id || !peerMe.user.id || hostMe.user.id === peerMe.user.id)
    throw new CheckError('separate QA accounts required');
  const ownerGame = ownerGameId ? await api<Game>(app, host, `/games/${encodeURIComponent(ownerGameId)}`) : undefined;
  const ownerBranch = ownerGame
    ? await api<{ latestBuildId: string | null }>(app, host, `/games/${encodeURIComponent(ownerGame.id)}/branches/main`)
    : undefined;

  const slot = await acquireSlot({ runtimeDir: process.env.XDG_RUNTIME_DIR });
  let browser: Browser | undefined;
  try {
    browser = await webkit.launch({ headless: true, env: { ...process.env, ...MUTED_AUDIO_ENV } });
    await journey(browser, app, blobs, host, peer);
    if (ownerGame?.ownerId !== hostMe.user.id || !ownerBranch?.latestBuildId) {
      throw new CheckError(
        'creator room unchecked: set OGM_QA_ROOMS_OWNER_GAME to a playable game owned by the QA creator',
      );
    }
    const page = await pageFor(browser, app, host);
    await checkStep('game creator hosts in play mode', async () => {
      await openGame(page, app, ownerGame);
      await create(page, app, ownerGame);
      await leave(page, ownerGame);
    });
  } finally {
    try {
      for (const read of transfers) console.log(transferLine(await read()));
      await browser?.close();
    } finally {
      slot.release();
    }
  }
}

main().catch((error: unknown) => {
  console.error(`FAIL ${error instanceof CheckError ? error.message : 'room QA configuration or browser unavailable'}`);
  process.exitCode = 1;
});
