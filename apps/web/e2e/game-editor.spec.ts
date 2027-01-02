import { expect, test, type Page } from '@playwright/test';

import { expectForFinger } from './support/editor-finger';
import { openShell } from './support/editor-shell';
import { gameFrame } from './support/visibility';

type GameHook = {
  bridgeState: string;
  headRev: number;
  saved: string;
  selection: string[];
  dropped: number;
  readOnly: boolean;
};
type FixtureHook = {
  mode: string;
  liveMode: string;
  instance: string;
  applies: unknown[];
  messages: { t: string }[];
};

test.use({ serviceWorkers: 'block' });

const mode = (page: Page, name: 'Play' | 'Edit') =>
  page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true });
const damage = (page: Page) => page.getByRole('slider', { name: 'Damage' });
const gameState = (page: Page) =>
  page.evaluate(() => (window as Window & { __ogmHost?: { game?: GameHook } }).__ogmHost?.game);
/** Nothing while the game's frame loads. */
const fixture = (page: Page) =>
  Promise.resolve(
    gameFrame(page)?.evaluate(() => {
      const { mode, liveMode, instance, applies, messages } = (window as unknown as { __fixture: FixtureHook })
        .__fixture;
      return { mode, liveMode, instance, applies, messages };
    }),
  ).catch(() => undefined);

/** The editor with the game's settings open. */
async function openSettings(page: Page) {
  const api = await openShell(page, 'Goblin Cellar');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(damage(page)).toBeEnabled();
  return api;
}

test('runs the cross-origin editor transaction, undo, and mode flow', async ({ page }, testInfo) => {
  test.slow(); // one test walks load, transaction, undo and play; navigation alone took 13 s on a loaded host
  const api = await openSettings(page);
  const before = (await gameState(page))!;
  await page.evaluate(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://third-origin.invalid',
        data: JSON.stringify({ v: 1, id: 'hostile', t: 'editor.picked', payload: { targets: [] } }),
      }),
    );
  });
  await expect.poll(() => gameState(page).then((state) => state?.dropped)).toBe(before.dropped + 1);
  expect(await gameState(page)).toMatchObject({ headRev: before.headRev, selection: before.selection });

  const shipped = await damage(page).inputValue();
  await damage(page).fill('1.5');
  await expect.poll(() => api.transactions.length).toBe(1);
  expect(api.transactions[0]).toMatchObject({
    baseRev: 4,
    commands: [{ op: 'set', control: 'combat.damage', value: 1.5 }],
  });
  await expect.poll(() => gameState(page).then((state) => state?.saved)).toBe('saved');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => api.transactions.length).toBe(2);
  expect(api.transactions[1]?.label).toContain('Undo');
  await expect(damage(page)).toHaveValue(shipped);

  if (testInfo.project.name === 'phone') await expectForFinger(page.getByRole('button', { name: 'Menu', exact: true }));

  await mode(page, 'Play').click();
  await expect.poll(() => fixture(page).then((state) => state?.mode), { timeout: 10_000 }).toBe('play');
  expect(await gameState(page)).toMatchObject({ bridgeState: 'ready' });
});

test('toggles a live-edit game between Play and Edit in the same frame without a pause overlay', async ({ page }) => {
  test.slow();
  // Opt the fixture game into the live-edit bridge (#2521); init scripts also run in the game frame.
  await page.addInitScript(() => Object.assign(window, { __fixtureLiveEdit: true }));
  const api = await openSettings(page);
  const live = () => fixture(page).then((state) => state?.liveMode);
  /* The editor opens with Edit pressed, as on the board (Kevin 2026-12-17, replacing Play-on-open). */
  await expect.poll(live).toBe('edit');
  const { instance } = (await fixture(page))!;
  await expect(mode(page, 'Edit')).toHaveAttribute('aria-pressed', 'true');

  await mode(page, 'Play').click();
  await expect.poll(live).toBe('play');
  await mode(page, 'Edit').click();
  await expect.poll(live).toBe('edit');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const applies = (await fixture(page))!.applies.length;
  await damage(page).fill('1.5');
  await expect.poll(() => api.transactions.length).toBe(1);
  await expect.poll(() => fixture(page).then((state) => state!.applies.length)).toBeGreaterThan(applies);

  await mode(page, 'Play').click();
  await expect.poll(live).toBe('play');
  const after = (await fixture(page))!;
  expect(after.instance).toBe(instance);
  expect(after.messages.map(({ t }) => t)).not.toContain('lifecycle.pause');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('replays one conflict and becomes read-only on lease loss', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'desktop covers protocol recovery; phone covers responsive acceptance');
  const api = await openSettings(page);
  api.script('conflict', 'success');
  await damage(page).fill('1.5');
  await expect.poll(() => api.attempts.length).toBe(2);
  expect(api.attempts.map(({ baseRev }) => baseRev)).toEqual([4, 9]);

  api.script('lease-lost');
  await damage(page).fill('2');
  await expect.poll(() => api.attempts.length).toBe(3);
  await expect.poll(() => gameState(page).then((state) => state?.readOnly)).toBe(true);
  /* The tools stay where they are, switched off. */
  await expect(damage(page)).toBeDisabled();
});
