import { expect, test, type Browser, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { buildId } from './support/mock-game-api';
import { openPlayer, roomPages, withRoom, type Room } from './support/room-players';
import { gameFrame } from './support/visibility';
import { joinOptions } from '../../../services/rooms/test/helpers';

/* "Invite" in the editor: what a friend sees while the host builds (#3877). Two real pages, one real room server. */
test.use(roomPages);
test.describe.configure({ timeout: 240_000 });

const pin = { gameId: 'game', branchId: 'main', buildId };
type Harness = Parameters<Parameters<typeof withRoom>[0]>[1];
type Fixture = { applies: { doc: { globals: Record<string, unknown> } }[] };

/** The value of the host's setting in the game that runs in this page. */
const damageIn = async (page: Page) =>
  gameFrame(page)
    ?.evaluate(() => (window as unknown as { __fixture?: Fixture }).__fixture?.applies.at(-1)?.doc.globals)
    .then((globals) => globals?.['combat.damage'])
    .catch(() => undefined);

async function openHost(browser: Browser, baseURL: string | undefined, harness: Harness, room: Room) {
  const host = await openPlayer(browser, baseURL, harness, room, 'owner', undefined, 'editing');
  const created = async () => {
    const { grant } = await joinOptions(room, 'owner', 'owner');
    return { roomId: room.roomId, grant, pin, roomsUrl: host.line.url, initialPhase: 'editing' };
  };
  const api = await openShell(host.page, 'Goblin Cellar', {
    routes: async (page) => {
      await page.route('**/api/v1/games/game/rooms', async (route) => route.fulfill({ json: await created() }));
      await page.route('**/api/v1/rooms/*/grant', async (route) =>
        host.line.isBroken() ? route.abort('internetdisconnected') : route.fulfill({ json: await created() }),
      );
      await page.route('**/api/v1/rooms/*/invites*', (route) =>
        route.fulfill({ json: { url: `${baseURL}/join/invite-1`, code: '0123' } }),
      );
    },
  });
  return { ...host, api };
}
type Host = Awaited<ReturnType<typeof openHost>>;

async function invite(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.locator('.mf-panel:visible');
  await menu.getByRole('button', { name: 'More' }).click();
  await menu.getByRole('button', { name: 'Invite' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page).toHaveURL(/room=/u);
}

async function openFriend(
  browser: Browser,
  baseURL: string | undefined,
  harness: Harness,
  room: Room,
  host: Host,
  mayEdit: boolean,
) {
  const friend = await openPlayer(browser, baseURL, harness, room, 'friend', undefined, 'editing');
  const frames: string[] = [];
  const designs: { rev: string | null; status: number }[] = [];
  friend.page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => frames.push(payload.toString())));
  if (!mayEdit) {
    await friend.page.route('**/api/v1/games/game', (route) =>
      route.fulfill({
        json: { id: 'game', ownerId: 'owner', title: 'Goblin Cellar', canEdit: false, visibility: 'public' },
      }),
    );
  }
  await friend.page.route('**/api/v1/games/game/branches/main/design*', (route) => {
    const rev = new URL(route.request().url()).searchParams.get('rev');
    /* As the API: somebody who may not edit reads the published design only, never a revision. */
    const status = !mayEdit && rev !== null ? 403 : 200;
    designs.push({ rev, status });
    if (status === 403) return route.fulfill({ status, json: { error: 'not_allowed' } });
    const globals: Record<string, unknown> = {};
    if (mayEdit)
      for (const { patches } of host.api.transactions)
        for (const { path, value } of patches) if (path[0] === 'globals') globals[String(path[1])] = value;
    return route.fulfill({
      json: { rev: mayEdit ? host.api.headRev : 4, buildId, doc: { schemaVersion: 1, globals, entities: {} } },
    });
  });
  await friend.page.goto('/join/invite-1?test');
  await expect.poll(() => room.clients.length, { timeout: 60_000 }).toBe(2);
  return { ...friend, frames, designs };
}

async function setDamage(host: Host, value: string): Promise<void> {
  const slider = host.page.getByRole('slider', { name: 'Damage' });
  if (!(await slider.isVisible())) await host.page.getByRole('button', { name: 'Settings', exact: true }).click();
  await slider.fill(value);
}

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
});

test('a friend who may edit sees each saved change, also after either line was away', async ({ browser, baseURL }) => {
  await withRoom(
    async (room, harness) => {
      const host = await openHost(browser, baseURL, harness, room);
      await invite(host.page);
      await setDamage(host, '1.2');
      const friend = await openFriend(browser, baseURL, harness, room, host, true);
      // What was saved before the friend came.
      await expect.poll(() => damageIn(friend.page)).toBe(1.2);

      await setDamage(host, '1.5');
      await expect.poll(() => damageIn(friend.page), { timeout: 2_000 }).toBe(1.5);

      friend.line.cut();
      await expect.poll(() => room.clients.length).toBe(1);
      await setDamage(host, '1.8');
      await expect.poll(() => host.api.transactions.length).toBe(3);
      friend.line.restore();
      await expect.poll(() => damageIn(friend.page), { timeout: 60_000 }).toBe(1.8);

      host.line.cut();
      await setDamage(host, '2');
      await expect.poll(() => host.api.transactions.length).toBe(4);
      expect(await damageIn(friend.page)).toBe(1.8);
      host.line.restore();
      await expect.poll(() => damageIn(friend.page), { timeout: 60_000 }).toBe(2);

      // Play takes the friend along into the game, with what the host has saved, and Edit brings both back.
      const watching = friend.page.getByRole('group', { name: 'Camera' });
      await expect(watching).toBeVisible();
      await host.page.getByRole('button', { name: 'Play', exact: true }).click();
      await expect(watching).toBeHidden({ timeout: 5_000 });
      await expect(friend.page).toHaveURL(/mode=play/u);
      expect(await damageIn(friend.page)).toBe(2);
      await host.page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Edit' }).click();
      await expect(watching).toBeVisible({ timeout: 5_000 });

      // The room carries revision numbers only.
      expect(friend.frames.some((frame) => frame.includes('design.tx'))).toBe(true);
      expect(friend.frames.filter((frame) => frame.includes('combat.damage'))).toEqual([]);
    },
    { initialPhase: 'editing' },
  );
});

test('a change that the server refuses is never sent', async ({ browser, baseURL }) => {
  await withRoom(
    async (room, harness) => {
      const host = await openHost(browser, baseURL, harness, room);
      await invite(host.page);
      await setDamage(host, '1.2');
      const friend = await openFriend(browser, baseURL, harness, room, host, true);
      await expect.poll(() => damageIn(friend.page)).toBe(1.2);
      const told = room.state.lastRev;
      const notices = () => friend.frames.filter((frame) => frame.includes('design.tx')).length;
      const before = notices();

      let refused = false;
      await host.page.route('**/api/v1/games/game/branches/main/transactions', (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        refused = true;
        return route.fulfill({ status: 422, json: { error: 'invalid_transaction' } });
      });
      await setDamage(host, '1.8');
      await expect.poll(() => refused).toBe(true);
      await expect(host.page.getByRole('slider', { name: 'Damage' })).toHaveValue('1.2');
      await host.page.waitForTimeout(2_000);
      expect(room.state.lastRev).toBe(told);
      expect(notices()).toBe(before);
      expect(await damageIn(friend.page)).toBe(1.2);
    },
    { initialPhase: 'editing' },
  );
});

test('a friend without edit access receives nothing of the design, and plays when the host does', async ({
  browser,
  baseURL,
}) => {
  await withRoom(
    async (room, harness) => {
      const host = await openHost(browser, baseURL, harness, room);
      await invite(host.page);
      const friend = await openFriend(browser, baseURL, harness, room, host, false);
      const waiting = friend.page.getByRole('heading', { name: 'Waiting' });
      await expect(waiting).toBeVisible();

      await setDamage(host, '1.5');
      await expect.poll(() => host.api.transactions.length).toBe(1);
      await friend.page.waitForTimeout(2_000);
      await expect(waiting).toBeVisible();
      expect(await damageIn(friend.page)).toBeUndefined();
      expect(friend.frames.filter((frame) => frame.includes('combat.damage'))).toEqual([]);
      expect(friend.designs.filter(({ rev, status }) => rev !== null && status === 200)).toEqual([]);
      // One refusal answers for every later change.
      await setDamage(host, '1.8');
      await expect.poll(() => host.api.transactions.length).toBe(2);
      await friend.page.waitForTimeout(1_000);
      expect(friend.designs.filter(({ status }) => status === 403).length).toBe(1);
      await expect(waiting).toBeVisible();

      await host.page.getByRole('button', { name: 'Play', exact: true }).click();
      await expect(waiting).toBeHidden({ timeout: 5_000 });
      // The host plays where he is: in his editor.
      await expect(host.page).toHaveURL(/mode=edit/u);
      expect(await damageIn(friend.page)).toBeUndefined();

      await host.page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Edit' }).click();
      await expect(waiting).toBeVisible({ timeout: 5_000 });
      await expect(host.page).toHaveURL(/mode=edit/u);
    },
    { initialPhase: 'editing' },
  );
});
