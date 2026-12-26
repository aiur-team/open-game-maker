import { expect, test, type Frame, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

type GameHook = { bridgeState: string; headRev: number; mode: string };
type FixtureHook = {
  applies: Array<{ doc: { globals?: Record<string, unknown> }; patches: unknown[]; rev: number }>;
  cameras: Array<{ mode: string; target?: string }>;
  mode?: string;
  selected: string[];
};
type FakeRoomHook = {
  emit(message: unknown): void;
  setState(state: object): void;
};

test.use({ serviceWorkers: 'block' });

test('scripts watcher catch-up, phases, and host-left through the fake session', async ({ page }, testInfo) => {
  /* A guest with edit access to the game follows the host into the read-only edit view. */
  await openRoomPage(page, true);
  await page.goto('/g/game?test');
  await expect.poll(() => gameState(page).then((state) => state?.bridgeState), { timeout: 5_000 }).toBe('ready');
  await expect.poll(() => hasFakeRoom(page)).toBe(true);
  const frame = gameFrame(page);

  await welcomeWhileHostEdits(page);
  await expect.poll(() => gameState(page).then((current) => current?.mode)).toBe('edit');
  await expect(page.locator('.room-version-badge')).toHaveText('Main room · v0.0.4');
  await expect.poll(() => fixtureState(frame).then((state) => state.selected)).toEqual(['e-1']);

  const follow = page.getByRole('button', { name: 'Follow' });
  const free = page.getByRole('button', { name: 'Free' });
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => fixtureState(frame).then((state) => state.cameras)).toEqual([{ mode: 'follow' }]);
  await free.click();
  await expect(free).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => fixtureState(frame).then((state) => state.cameras))
    .toEqual([{ mode: 'follow' }, { mode: 'free' }]);
  await follow.click();
  await expect
    .poll(() => fixtureState(frame).then((state) => state.cameras))
    .toEqual([{ mode: 'follow' }, { mode: 'free' }, { mode: 'follow' }]);
  if (testInfo.project.name === 'phone') {
    const box = await free.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  for (const rev of [6, 7, 8]) {
    await roomFake(page, 'emit', {
      t: 'design.tx',
      tx: {
        branchId: 'main',
        rev,
        baseRev: rev - 1,
        actor: 'owner',
        kind: 'manual',
        patches: [
          {
            op: rev === 6 ? 'add' : 'replace',
            path: ['globals', 'roomRevision'],
            value: rev,
          },
        ],
      },
    });
  }
  await expect.poll(() => gameState(page).then((state) => state?.headRev)).toBe(8);
  await expect
    .poll(() => fixtureState(frame).then((state) => state.applies.at(-1)))
    .toMatchObject({
      rev: 8,
      doc: { globals: { roomRevision: 8 } },
      patches: [{ op: 'replace', path: ['globals', 'roomRevision'], value: 8 }],
    });

  await roomFake(page, 'setState', { presence: { selection: ['e-1'], privateMode: true } });
  await expect(page.getByText('talking to the builder…')).toBeVisible();
  await expect.poll(() => fixtureState(frame).then((state) => state.selected)).toEqual([]);
  await roomFake(page, 'setState', { presence: { selection: ['e-1'], privateMode: false } });
  await expect(page.getByText('talking to the builder…')).toBeHidden();
  await expect.poll(() => fixtureState(frame).then((state) => state.selected)).toEqual(['e-1']);

  await free.click();
  await roomFake(page, 'setState', { phase: 'playing', phaseAt: Date.now() });
  // Wait in the browser for the React transition; cross-process polling with a
  // 500 ms deadline can miss a completed transition when the runner is busy.
  await page.waitForFunction(
    () => (window as Window & { __ogmHost?: { game?: GameHook } }).__ogmHost?.game?.mode === 'play',
  );
  await expect(free).toBeHidden();
  /* The game keeps Free through a play round, so the toggle must still show Free when editing resumes. */
  await roomFake(page, 'setState', { phase: 'editing', phaseAt: Date.now() });
  await expect(free).toHaveAttribute('aria-pressed', 'true');
  await roomFake(page, 'setState', { phase: 'pausedForHost', phaseAt: Date.now() });
  await expect(page.getByRole('heading', { name: "Kim's connection dropped" })).toBeVisible();
  await roomFake(page, 'emit', { t: 'ended', reason: 'host-left' });

  const leave = page.getByRole('button', { name: 'Leave' });
  await expect(leave).toBeVisible();
  if (testInfo.project.name === 'phone') {
    const box = await leave.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(64);
    expect(box?.height).toBeGreaterThanOrEqual(64);
  }
});

test('a guest without edit access waits while the host edits, and is back in the game when the host plays', async ({
  page,
}, testInfo) => {
  await openRoomPage(page, false);
  await page.goto('/g/game?test');
  await expect.poll(() => gameState(page).then((state) => state?.bridgeState), { timeout: 5_000 }).toBe('ready');
  await expect.poll(() => hasFakeRoom(page)).toBe(true);
  const frame = gameFrame(page);
  const editor = page.locator('.game-screen.is-editing, [data-edit-frame], .watcher-overlay');
  const waiting = page.getByRole('heading', { name: 'Waiting' });
  const frameMode = () => fixtureState(frame).then((state) => state.mode);

  await welcomeWhileHostEdits(page);
  await expect(waiting).toBeVisible();
  await expect(editor).toHaveCount(0);
  await expect(page).not.toHaveURL(/mode=edit/u);
  expect((await gameState(page))?.mode).toBe('play');
  /* The game behind the card holds still, as it did behind the editor. */
  await expect.poll(frameMode).toBe('edit');
  const box = await page.getByRole('button', { name: 'Leave' }).boundingBox();
  if (testInfo.project.name === 'phone') expect(box?.height).toBeGreaterThanOrEqual(64);
  await page.screenshot({ path: testInfo.outputPath('guest-waits.png') });

  await roomFake(page, 'setState', { phase: 'playing', phaseAt: Date.now() });
  await expect(waiting).toBeHidden();
  await expect.poll(frameMode).toBe('play');

  await roomFake(page, 'setState', { phase: 'editing', phaseAt: Date.now() });
  await expect(waiting).toBeVisible();
  await expect.poll(frameMode).toBe('edit');
  /* A build load or a lost host between two edits keeps the game held. */
  await roomFake(page, 'setState', { phase: 'migrating', phaseAt: Date.now() });
  await expect(page.getByRole('heading', { name: 'Loading the new build' })).toBeVisible();
  expect(await frameMode()).toBe('edit');
  await roomFake(page, 'setState', { phase: 'pausedForHost', phaseAt: Date.now() });
  await expect(page.getByRole('heading', { name: "Kim's connection dropped" })).toBeVisible();
  expect(await frameMode()).toBe('edit');
  await expect(editor).toHaveCount(0);

  await roomFake(page, 'setState', { phase: 'playing', phaseAt: Date.now() });
  await expect(page.getByRole('heading')).toHaveCount(0);
  await expect.poll(frameMode).toBe('play');
});

test('an edit address shows a guest no editor while their access loads, nor after', async ({ page }) => {
  await openRoomPage(page, false);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  let asked = false;
  await page.route('**/api/v1/games/game', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    asked = true;
    await held;
    return route.fallback();
  });
  await page.goto('/g/game?test&mode=edit');
  await expect.poll(() => asked).toBe(true);
  const editor = page.locator('.game-screen.is-editing, [data-edit-frame]');
  await expect(editor).toHaveCount(0);
  answer();
  await expect(page).toHaveURL(/mode=play/u);
  await expect.poll(() => hasFakeRoom(page)).toBe(true);
  await welcomeWhileHostEdits(page);
  await expect(page.getByRole('heading', { name: 'Waiting' })).toBeVisible();
  await expect(editor).toHaveCount(0);
});

async function openRoomPage(page: Page, canEdit: boolean): Promise<void> {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/games/game', (route) =>
    route.request().method() === 'GET'
      ? json(route, { id: 'game', ownerId: 'owner', title: 'Goblin Cellar', canEdit })
      : route.fallback(),
  );
  await page.route('**/api/v1/games/game/branches/main', (route) =>
    json(route, { name: 'Main room', version: '0.0.4' }),
  );
}

async function welcomeWhileHostEdits(page: Page): Promise<void> {
  await roomFake(page, 'emit', {
    t: 'welcome',
    you: { userId: 'watcher', playerIndex: 1, sessionId: 'watcher-session' },
    state: {
      protocol: 1,
      pin: { gameId: 'game', branchId: 'main', buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ' },
      ownerId: 'owner',
      editorSessionId: 'owner-session',
      phase: 'editing',
      phaseAt: Date.now(),
      playRev: 5,
      lastRev: 5,
      maxPlayers: 4,
      members: {
        owner: {
          userId: 'owner',
          name: 'Kim',
          role: 'owner',
          playerIndex: 0,
          connected: true,
          sessions: ['owner-session'],
        },
        watcher: {
          userId: 'watcher',
          name: 'Sam',
          role: 'player',
          playerIndex: 1,
          connected: true,
          sessions: ['watcher-session'],
        },
      },
      presence: { selection: ['e-1'], privateMode: false },
    },
  });
}

function gameState(page: Page): Promise<GameHook | undefined> {
  return page.evaluate(() => (window as Window & { __ogmHost?: { game?: GameHook } }).__ogmHost?.game);
}

function hasFakeRoom(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    type TestWindow = Window & { __ogmHost?: { room?: { fake?: FakeRoomHook } } };
    return (window as TestWindow).__ogmHost?.room?.fake !== undefined;
  });
}

function roomFake(page: Page, method: keyof FakeRoomHook, value: unknown): Promise<void> {
  return page.evaluate(
    ({ method, value }) => {
      type TestWindow = Window & { __ogmHost?: { room?: { fake?: FakeRoomHook } } };
      const fake = (window as TestWindow).__ogmHost?.room?.fake;
      if (fake === undefined) throw new Error('fake room session is not installed');
      (fake[method] as (input: unknown) => void)(value);
    },
    { method, value },
  );
}

function gameFrame(page: Page): Frame {
  const frame = page.frames().find((candidate) => {
    if (candidate === page.mainFrame()) return false;
    return new URL(candidate.url()).pathname.startsWith('/frame-bootstrap/');
  });
  if (!frame) throw new Error('cross-origin game frame was not mounted');
  return frame;
}

function fixtureState(frame: Frame): Promise<FixtureHook> {
  return frame.evaluate(() => (window as Window & { __fixture: FixtureHook }).__fixture);
}

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
}
