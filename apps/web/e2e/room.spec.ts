import { expect, test } from '@playwright/test';

import {
  fixtureState,
  gameFrame,
  gameState,
  hasFakeRoom,
  openRoomPage,
  roomFake,
  welcomeWhileHostEdits,
  type GameHook,
} from './support/fake-room';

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
