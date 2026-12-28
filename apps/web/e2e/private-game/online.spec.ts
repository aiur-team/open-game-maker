/*
 * Two accounts, two browsers, OGM's own app, API, games host and rooms service on this computer. scripts/play-stack.sh puts
 * this file and its helpers into a core checkout, runs it there and takes them out again: core is public, this game is not.
 *
 * LINE: milliseconds there and back that the rooms' line gets on top. ROUND: seconds of a round (the whole two minutes
 * without it). OTHER: the browser of the guest.
 */
import { readFile } from 'node:fs/promises';
import { connect, createServer, type AddressInfo } from 'node:net';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

import { expect as baseExpect, webkit, type Browser, type Page } from '@playwright/test';

import { GRANT_SECRET, INTERNAL_SECRET, defaultTimings, startHarness } from '../../../../services/rooms/test/helpers';
import type { GameRoom } from '../../../../services/rooms/src/game-room';
import { forwardSystemApi, signIn, test, type System } from '../support/auth-system';
import { bridgeOrigin, gameFrame } from '../support/visibility';
import { agree, alike, differs, record, until, view } from './friends';
import { watch } from './watch';

const expect = baseExpect.configure({ timeout: 30_000 });
const { LINE = '0', ROUND = '', OTHER = 'chromium', BUILD = '', SHOTS = '' } = env;
const here = new URL('./', import.meta.url);
type Device = Parameters<typeof view>[0] & { page: Page };

test.describe.configure({ timeout: 1_700_000 });
test.use({ hasTouch: true, serviceWorkers: 'block', viewport: { width: 1180, height: 820 } });

async function forwardGameHost(page: Page, gamesOrigin: string) {
  await page.route(
    (url) => url.origin === bridgeOrigin,
    async (route) => {
      const { pathname, search } = new URL(route.request().url());
      try {
        await route.fulfill({
          response: await route.fetch({ url: new URL(pathname + search, gamesOrigin).href, maxRedirects: 0 }),
        });
      } catch {
        await route.abort('failed').catch(() => undefined);
      }
    },
  );
}

/** A line to the rooms service that takes its time in both directions, and that a test can cut. */
async function slowLine(port: number) {
  const open = new Set<() => void>();
  const server = createServer((near) => {
    const far = connect(port, '127.0.0.1');
    for (const [from, to] of [
      [near, far],
      [far, near],
    ] as const) {
      from.setNoDelay(true);
      from.on('data', (bytes) => setTimeout(() => to.writable && to.write(bytes), Number(LINE) / 2));
      from.on('close', () => to.destroy());
      from.on('error', () => to.destroy());
    }
    const cut = () => near.destroy();
    open.add(cut);
    near.on('close', () => open.delete(cut));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: () => server.close(),
    cut: () => open.forEach((cut) => cut()),
  };
}

async function device(page: Page): Promise<Device> {
  const probe =
    (await readFile(new URL('online-probe.lua', here), 'utf8')) + (await readFile(new URL('probe.lua', here), 'utf8'));
  await page.addInitScript(watch, {
    probe: `${ROUND ? `ROUND = ${ROUND}\n` : ''}${probe}`,
    identity: 'panic_of_the_apes',
  });
  const game = () => gameFrame(page)!;
  return { page, game, seen: async () => game().evaluate(() => window.seen()) } as unknown as Device;
}

const picture = ({ page }: Device, name: string) =>
  SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : undefined;

async function join(host: Device, guest: Device, gameId: string, buildId: string) {
  await host.page.bringToFront();
  await host.page.goto(`/g/${gameId}?build=${buildId}&mode=play`, { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await host.seen().catch(() => undefined))?.screen, { timeout: 180_000 }).toBe('menu');
  await host.page.getByRole('button', { name: 'Menu', exact: true }).click();
  await picture(host, 'menu');
  await host.page.getByRole('button', { name: 'More', exact: true }).click();
  const [invite] = await Promise.all([
    host.page.waitForResponse((response) => /\/api\/v1\/rooms\/[^/]+\/invites$/.test(new URL(response.url()).pathname)),
    host.page.getByRole('button', { name: 'Invite', exact: true }).click(),
  ]);
  const { url } = (await invite.json()) as { url: string };
  const dialog = host.page.getByRole('dialog', { name: 'Invite' });
  await expect(dialog).toBeVisible();
  await picture(host, 'invite');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await guest.page.bringToFront();
  await guest.page.goto(url, { waitUntil: 'domcontentloaded' });
  for (const one of [guest, host])
    await expect
      .poll(async () => (await one.seen().catch(() => undefined))?.screen, { timeout: 180_000 })
      .toBe('charselect');
  await host.page.bringToFront();
  const resume = host.page.getByRole('button', { name: 'Resume', exact: true });
  if (await resume.isVisible()) await resume.click();
  await until(host, ({ picks }) => picks.split(' ').length === 2, 'two choices', 60);
  await picture(host, 'lobby-1');
  await picture(guest, 'lobby-2');
  return new URL(invite.url()).pathname.split('/').at(-2)!;
}

const press = async (one: Device, key: string) => {
  await one.game().evaluate(() => document.querySelector('canvas')!.focus());
  await one.page.keyboard.press(key);
};

async function start(devices: Device[]) {
  for (const one of devices) {
    await delay(600);
    await press(one, 'Enter');
  }
  for (const one of devices) await until(one, ({ screen }) => screen === 'mapselect', 'choice of a map');
  await delay(800);
  await press(devices[0]!, 'Enter');
  for (const one of devices) await until(one, ({ screen, copied }) => screen === 'playing' && copied, 'match', 180);
}

/** Milliseconds until a key of one shows on the other device, and until the leader's answer shows on one's own. */
async function measure(from: Device, to: Device, place: number) {
  const seen: number[] = [];
  for (const key of [
    'ArrowRight',
    'ArrowDown',
    'ArrowLeft',
    'ArrowUp',
    'ArrowRight',
    'ArrowDown',
    'ArrowLeft',
    'ArrowUp',
  ]) {
    const before = (await view(to)).apes[place]!;
    const began = Date.now();
    await from.page.keyboard.down(key);
    for (; Date.now() - began < 2500; await delay(5)) {
      const now = (await view(to)).apes[place]!;
      if (Math.hypot(now.x - before.x, now.y - before.y) > 3) {
        seen.push(Date.now() - began);
        break;
      }
    }
    await from.page.keyboard.up(key);
    await delay(400);
  }
  return seen.sort((a, b) => a - b);
}

async function play(devices: Device[], seconds: number) {
  const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
  const ends = Date.now() + seconds * 1000;
  for (let step = 0; Date.now() < ends; step++) {
    for (const { page } of devices) await page.keyboard.down(keys[step % 4]!);
    await delay(500);
    for (const { page } of devices) await page.keyboard.up(keys[step % 4]!);
    for (const { page } of devices) await page.keyboard.press(['Space', 'Shift', 'KeyE', 'Control', 'KeyQ'][step % 5]!);
  }
}

test('two accounts play a whole match, and again', async ({ baseURL, browser, page, system }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one pair of browsers');
  if (!baseURL) throw new Error('browser base URL is required');
  const host = await device(page);
  await signIn(page, system, 'player@example.test', 'Test host');
  system.seedChat();
  const game = await system.seedEditor(BUILD);
  system.publishListed();
  const other: Browser = OTHER === 'webkit' ? await webkit.launch() : browser;
  const context = await other.newContext({
    baseURL,
    hasTouch: true,
    serviceWorkers: 'block',
    viewport: { width: 1180, height: 820 },
  });
  const guest = await device(await context.newPage());
  await forwardSystemApi(guest.page, baseURL, system);
  system.setAccountRole('peer@example.test', 'player');
  await signIn(guest.page, system, 'peer@example.test', 'Test guest');
  system.givePeerPlayAccess(game.gameId);
  const relay = await startHarness({ timings: { ...defaultTimings, idleDisposeSec: 300 } });
  const line = await serveRooms(relay, system);
  try {
    await Promise.all([forwardGameHost(host.page, game.origin), forwardGameHost(guest.page, game.origin)]);
    const roomId = await join(host, guest, game.gameId, game.buildId);
    const room = relay.testServer.getRoomById<GameRoom>(roomId);
    const devices = [host, guest];
    await press(guest, 'ArrowRight');
    await start(devices);
    console.log(
      'first',
      JSON.stringify((await agree(devices, (views) => differs(views, 60), 40)).map(({ apes }) => apes)),
    );

    const measured = {
      hostToGuest: await measure(host, guest, 0),
      guestToHost: await measure(guest, host, 1),
      guestToSelf: await measure(guest, guest, 1),
    };
    console.log('delay', LINE, JSON.stringify(measured));
    const [leader, follower] = await record(devices, () => play(devices, 25));
    const compared = alike(leader!, follower!, 1);
    console.log('alike', JSON.stringify(compared), 'speed', (await host.seen()).speed, (await guest.seen()).speed);
    await picture(host, 'match-1');
    await picture(guest, 'match-2');
    for (const share of Object.values(compared.share)) expect(share).toBeGreaterThan(0.97);
    expect(compared.median).toBeLessThan(20);
    expect(compared.pictures).toBeGreaterThan(20);
    expect([...room.state.seats].slice(0, 2).map(({ connected }) => connected)).toEqual([true, true]);

    // One of them reads the menu. The other's match goes on.
    await host.page.getByRole('button', { name: 'Menu', exact: true }).click();
    const { timer } = await view(guest);
    await until(guest, (now) => now.timer < timer - 2 || now.screen !== 'playing', 'match behind a menu', 20);
    expect(room.state.pausedAt).toBe(0);
    await host.page.getByRole('button', { name: 'Resume', exact: true }).click();

    const [a, b] = await (async () => {
      while ((await view(host)).screen !== 'victory') await play(devices, 5);
      await until(guest, ({ screen }) => screen === 'victory', 'victory', 20);
      return agree(devices, (views) => differs(views, 9999));
    })();
    console.log(
      'ended',
      a!.winners,
      b!.winners,
      a!.apes.map(({ wins }) => wins).join(),
      b!.apes.map(({ wins }) => wins).join(),
    );
    await delay(1500);
    await picture(host, 'victory-1');
    await picture(guest, 'victory-2');
    await expect.poll(() => room.state.epoch).toBe('');

    for (const one of devices) await press(one, 'Enter');
    for (const one of devices) await until(one, ({ screen }) => screen === 'charselect', 'choice of colours');
    await start(devices);
    const again = await agree(devices, (views) => differs(views, 60), 40);
    expect(again[0]!.run).toBe(2);
    console.log('again', again[0]!.run);

    // The guest's page is loaded again in the middle of it.
    await guest.page.reload({ waitUntil: 'domcontentloaded' });
    await until(host, ({ apes }) => !apes[1]!.human, 'computer player for the guest', 60);
    await expect
      .poll(async () => (await guest.seen().catch(() => undefined))?.screen, { timeout: 180_000 })
      .toMatch(/playing|victory|roundwin/);
    await until(host, ({ apes }) => apes[1]!.human, 'guest in his ape', 60);
    await agree(devices, (views) => differs(views, 60), 40);
    console.log('reloaded', JSON.stringify(await view(guest)).slice(0, 200));

    // The line breaks for both.
    line.cut();
    await delay(3000);
    await until(host, ({ apes }) => apes.filter(({ human }) => human).length === 2, 'both again', 60);
    await agree(devices, (views) => differs(views, 60), 40);
    console.log('line back');

    // The host's page is hidden, as behind another app: the guest leads on. Then he comes back.
    await hide(host.page, true);
    await until(guest, ({ leads }) => leads, 'lead', 20);
    await hide(host.page, false);
    const resume = host.page.getByRole('button', { name: 'Resume', exact: true });
    if (await resume.isVisible().catch(() => false)) await resume.click();
    await until(host, ({ leads, copied }) => !leads && copied, 'match of the new leader', 60);
    await until(guest, ({ apes }) => apes[0]!.human, 'host in his ape', 30);
    await agree(devices, (views) => differs(views, 60), 40);
    console.log('away and back');

    // The host leaves for good. The guest plays on, the host is at the title.
    await host.page.getByRole('button', { name: 'Menu', exact: true }).click();
    await picture(host, 'menu-in-room');
    for (const one of devices) expect((await one.seen()).problems).toEqual([]);
  } finally {
    await relay.testServer.shutdown();
    line.close();
    await context.close();
    if (other !== browser) await other.close();
  }
});

async function hide(page: Page, hidden: boolean) {
  const { setHidden } = await import('../support/visibility');
  await setHidden(page, hidden);
}

async function serveRooms(relay: Awaited<ReturnType<typeof startHarness>>, system: System) {
  const server = relay.gameServer.transport.server;
  const address = server?.address();
  if (!server || !address || typeof address === 'string') throw new Error('rooms server did not bind');
  // The public ingress strips this prefix before sending traffic to the relay.
  server.prependListener('request', (request) => {
    if (request.url?.startsWith('/ws/rooms/')) request.url = request.url.slice('/ws/rooms'.length);
  });
  const line = await slowLine(address.port);
  system.configureRooms(`http://127.0.0.1:${line.port}`, INTERNAL_SECRET, GRANT_SECRET);
  return line;
}
