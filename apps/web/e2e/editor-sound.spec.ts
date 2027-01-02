import { fileURLToPath } from 'node:url';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { build } from 'esbuild';

import { openShell } from './support/editor-shell';
import { gameFrame } from './support/visibility';

/* The Sound category's slots (#3018): a pool and a single slot, from the approved boards' Goblin Cellar and Blobs. */

test.use({ serviceWorkers: 'block' });

/* A save makes the editor read its defaults again. A test that is done does not wait for that answer. */
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

const pick = (name: string) => ({ id: `t1:example-pack/${name}@1` });
/* The catalogue: each album, and the tracks the game approved from it. */
const albums = {
  'Hollow Halls': { 'dark-whispers': 'Dark Whispers', 'twilight-sanctuary': 'Twilight Sanctuary' },
  'Deep Roads': { 'cave-of-the-dwarf': 'Cave of the Dwarf', 'crypt-of-echoes': 'Crypt of Echoes' },
};
const catalogue = Object.entries(albums).flatMap(([title, tracks]) =>
  Object.entries(tracks).map(([name, track]) => ({
    ...pick(name),
    title: track,
    kind: 'music',
    pack: { id: title.toLowerCase().replace(' ', '-'), title },
    rights: { uses: ['in-game'], attribution: null },
    license: 'CC0-1.0',
    usedIn: [],
    durationSeconds: 2,
    previews: { source: `/api/catalog/media/${name}.wav` },
    waveform: {
      url: `/api/catalog/assets/${name}/waveform`,
      peaks: Array.from({ length: 50 }, (_, at) => ((at * 7) % 10) / 10),
    },
  })),
);

/** Silence, two seconds unless said: a real file, so the browser's own player runs. */
function wav(seconds = 2): Buffer {
  const rate = 8_000;
  const file = Buffer.alloc(44 + rate * seconds, 128);
  file.write('RIFF');
  file.writeUInt32LE(36 + rate * seconds, 4);
  file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate, 28);
  file.writeUInt16LE(1, 32);
  file.writeUInt16LE(8, 34);
  file.write('data', 36);
  file.writeUInt32LE(rate * seconds, 40);
  return file;
}

async function openSound(
  page: Page,
  game: 'Goblin Cellar' | 'Blobs VS Blocks',
  options?: Parameters<typeof openShell>[2],
) {
  await openShell(page, game, options);
  const json = (route: Route, body: unknown) => route.fulfill({ json: body });
  await page.route('**/api/v1/games/game/assets/allowlist', (route) =>
    json(route, { assets: catalogue.map(({ id }) => ({ id })) }),
  );
  await page.route('**/api/catalog/media/*.wav', (route) => route.fulfill({ contentType: 'audio/wav', body: wav() }));
  await page.route('**/api/catalog/packs', (route) => json(route, { packs: catalogue.map(({ pack }) => pack) }));
  await page.route('**/api/catalog/browser', (route) => {
    const { allowed } = route.request().postDataJSON() as { allowed?: { ids: string[] } };
    const assets = catalogue.filter(({ id }) => !allowed || allowed.ids.includes(id));
    const packs = Object.fromEntries(assets.map(({ pack }) => [pack.id, 2]));
    return json(route, { trail: [], categories: [], packs, assets, nextCursor: null, editorFilterApplied: true });
  });
  await page.getByRole('button', { name: 'Sound', exact: true }).click();
}

/** What the running game was told last to play in a place. */
const gamePlays = (page: Page, control: string) =>
  gameFrame(page)!.evaluate((id) => {
    type Applied = { doc: { globals: Record<string, unknown> } };
    const { applies } = (window as unknown as { __fixture: { applies: Applied[] } }).__fixture;
    return applies.at(-1)?.doc.globals[id];
  }, control);
const button = (where: Locator, name: string) =>
  where.getByRole(name.startsWith('Select ') ? 'checkbox' : 'button', { name });
/** How far the waveform of a row is filled, from 0 to 100. */
const progress = (row: Locator) =>
  row.locator('clipPath rect').evaluate((played) => Number(played.getAttribute('width')));

test('takes back a change to a pool, with Undo and with Revert', async ({ page }) => {
  await openSound(page, 'Goblin Cellar');
  const floors = page.getByRole('region', { name: 'Floors', exact: true });
  const names = floors.locator('.ab-tname');
  const shipped = ['dark-whispers', 'cave-of-the-dwarf'].map(pick);
  const revert = page.getByRole('button', { name: 'Revert', exact: true });
  await button(floors, 'Remove Dark Whispers').click();
  await expect.poll(() => gamePlays(page, 'music.floors')).toEqual([shipped[1]]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(names).toHaveText(['Dark Whispers', 'Cave of the Dwarf']);
  await expect.poll(async () => (await gamePlays(page, 'music.floors')) ?? shipped).toEqual(shipped);
  await expect(revert).toHaveCount(0);

  await button(floors, 'Remove Dark Whispers').click();
  await expect(names).toHaveText(['Cave of the Dwarf']);
  await button(floors, 'Remove Cave of the Dwarf').click();
  await expect(names).toHaveText(['Silent']);
  await expect.poll(() => gamePlays(page, 'music.floors')).toEqual([]);
  await revert.click();
  await expect(names).toHaveText(['Dark Whispers', 'Cave of the Dwarf']);
  await expect.poll(async () => (await gamePlays(page, 'music.floors')) ?? shipped).toEqual(shipped);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('picks a track with the keyboard, which stays on the sheet and comes back to the slot', async ({
  page,
  isMobile,
}) => {
  await openSound(page, 'Goblin Cellar');
  const boss = page.getByRole('region', { name: 'Boss floor', exact: true });
  const add = button(boss, 'Add from the catalogue');
  const sheet = page.locator('[data-editor-asset-overlay]');
  const onSheet = () => sheet.evaluate((overlay) => overlay.contains(document.activeElement));
  await expect(add).toBeEnabled();
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(button(sheet, 'Select Crypt of Echoes')).toBeVisible();
  await expect.poll(onSheet).toBe(true);
  /* On a phone the sheet hides the editor, which has to take the focus again the moment the sheet is gone. */
  if (isMobile) await expect(add).toBeHidden();
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    await page.keyboard.press(key);
    expect(await onSheet()).toBe(true);
  }
  await button(sheet, 'Select Crypt of Echoes').focus();
  await page.keyboard.press('Enter');
  await button(sheet, 'Use for Boss floor').focus();
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect.poll(() => gamePlays(page, 'music.boss')).toEqual(pick('crypt-of-echoes'));
});

for (const [held, viewport] of [
  ['as the device is held', undefined],
  ['on a phone held sideways', { width: 844, height: 390 }],
] as const) {
  test(`plays, adds and removes tracks of a pool, ${held}`, async ({ page }) => {
    if (viewport) await page.setViewportSize(viewport);
    await openSound(page, 'Goblin Cellar');
    /* On a phone the sheet hides the editor. */
    const floors = page.getByRole('region', { name: 'Floors', exact: true, includeHidden: true });
    const names = floors.locator('.ab-tname');
    await expect(names).toHaveText(['Dark Whispers', 'Cave of the Dwarf']);

    await button(floors, 'Play Dark Whispers').click();
    const row = floors.locator('.ab-track').first();
    await expect(row).toHaveAttribute('aria-current', 'true');
    await expect.poll(() => progress(row)).toBeGreaterThan(5);

    await button(floors, 'Add from the catalogue').click();
    const browser = page.getByRole('region', { name: 'Add to Floors' });
    /* It is quiet under the catalogue, and stays the picked one. */
    await expect(row.locator('.ab-art')).toHaveAttribute('aria-label', 'Play Dark Whispers');
    await expect(row).toHaveAttribute('aria-current', 'true');
    await button(browser, 'Select all of Hollow Halls').click();
    await button(browser, 'Add to Floors').click();
    await expect(browser).toBeHidden();
    await expect(names).toHaveText(['Dark Whispers', 'Cave of the Dwarf', 'Twilight Sanctuary']);
    const pool = ['dark-whispers', 'cave-of-the-dwarf', 'twilight-sanctuary'].map(pick);
    await expect.poll(() => gamePlays(page, 'music.floors')).toEqual(pool);

    await button(floors, 'Remove Cave of the Dwarf').click();
    await expect.poll(() => gamePlays(page, 'music.floors')).toEqual([pool[0], pool[2]]);
    await button(floors, 'Play Twilight Sanctuary').click();
    await expect.poll(() => progress(floors.locator('.ab-track').nth(1))).toBeGreaterThan(5);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test(`swaps, silences and fills a single slot, ${held}`, async ({ page }) => {
    if (viewport) await page.setViewportSize(viewport);
    await openSound(page, 'Blobs VS Blocks');
    const match = page.getByRole('region', { name: 'Match', exact: true });
    const names = match.locator('.ab-tname');
    const use = async (track: string) => {
      await button(match, 'Add from the catalogue').click();
      const browser = page.getByRole('region', { name: 'Use for Match' });
      await button(browser, `Select ${track}`).click();
      await button(browser, 'Use for Match').click();
      await expect(browser).toBeHidden();
    };
    await expect(names).toHaveText(['Cave of the Dwarf']);
    await use('Crypt of Echoes');
    await expect(names).toHaveText(['Crypt of Echoes']);
    await expect.poll(() => gamePlays(page, 'music.match')).toEqual(pick('crypt-of-echoes'));
    await button(match, 'Play Crypt of Echoes').click();
    await expect.poll(() => progress(match.locator('.ab-track'))).toBeGreaterThan(5);

    await button(match, 'Remove Crypt of Echoes').click();
    await expect(names).toHaveText(['Silent']);
    await expect(match.locator('.ab-art svg')).toBeVisible();
    await expect.poll(() => gamePlays(page, 'music.match')).toBeNull();
    await use('Dark Whispers');
    await expect.poll(() => gamePlays(page, 'music.match')).toEqual(pick('dark-whispers'));
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
}

/* A browser stops a player that leaves the page, and the panel leaves it on Play. */
test('a song that runs at Play goes on over the game from the whole file, until Edit', async ({ page }) => {
  await openSound(page, 'Goblin Cellar');
  await page.route('**/api/catalog/assets/*dark-whispers*', (route) =>
    route.fulfill({
      json: { ...catalogue[0], previews: { source: '/api/catalog/media/whole-dark-whispers.wav' } },
    }),
  );
  /* Long enough to still play when a slow machine gets to Play. */
  await page.route('**/api/catalog/media/dark-whispers.wav', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: wav(60) }),
  );
  const floors = page.getByRole('region', { name: 'Floors', exact: true });
  const song = page.locator('body > audio');
  const mode = (name: string) => page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true });
  await button(floors, 'Play Dark Whispers').click();
  await expect.poll(() => progress(floors.locator('.ab-track').first())).toBeGreaterThan(0);

  await mode('Play').click();
  await expect(floors).toBeHidden();
  await expect(song).toHaveAttribute('src', /whole-dark-whispers/u);
  /* The whole file is two seconds long here, so it has started again by then. */
  const heard = () => song.evaluate((player: HTMLAudioElement) => (player.paused ? -1 : player.currentTime));
  await page.waitForTimeout(2_500);
  const before = await heard();
  expect(before).toBeGreaterThan(0);
  await expect.poll(heard).not.toBe(before);

  await mode('Edit').click();
  await expect(floors).toBeVisible();
  await expect(song).toHaveCount(0);
});

/** The SDK game of ../fixtures/sound-game.ts in place of the fixture's page. */
async function soundGame(page: Page) {
  const file = (type: string) => ({
    contentType: 'application/octet-stream',
    headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
  });
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/sound-game.ts', import.meta.url))],
    ...{ bundle: true, format: 'esm', platform: 'browser', write: false, define: { __GM_BUILD__: '"test"' } },
    external: ['tone'],
  });
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill({
      ...file('text/html'),
      body: '<html><body><div id="canvas"></div><script type="module" src="./sound-game.js"></script></body></html>',
    }),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/sound-game.js', (route) =>
    route.fulfill({ ...file('text/javascript'), body: Buffer.from(outputFiles[0]!.contents) }),
  );
}

type SoundGame = { enter(place: 'floors' | 'boss'): void; musicVolume(): number | undefined };
type Songs = { __songs: { loopEnd: number; stopped: boolean }[] };

/* Issue 4448, with a game that says for which place it plays. */
test('marks the song that the game plays, and plays a new one in its place until the next version', async ({
  page,
}, testInfo) => {
  const show = async (name: string) =>
    testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
  /* Every song that the app itself plays round and round. */
  await page.addInitScript(() => {
    const songs: Songs['__songs'] = [];
    Object.assign(window, { __songs: songs });
    const { start, stop } = AudioBufferSourceNode.prototype;
    const known = new WeakMap<AudioBufferSourceNode, Songs['__songs'][number]>();
    AudioBufferSourceNode.prototype.start = function (...when) {
      if (this.loop && this.loopEnd === 1) {
        known.set(this, { loopEnd: this.loopEnd, stopped: false });
        songs.push(known.get(this)!);
      }
      return start.apply(this, when);
    };
    AudioBufferSourceNode.prototype.stop = function (...when) {
      const song = known.get(this);
      if (song) song.stopped = true;
      return stop.apply(this, when);
    };
  });
  await openSound(page, 'Goblin Cellar', { manifest: { capabilities: ['live-edit'] }, routes: soundGame });
  await page.route('**/api/catalog/assets/*crypt-of-echoes*', (route) =>
    route.fulfill({ json: catalogue.find(({ title }) => title === 'Crypt of Echoes') }),
  );
  const mode = (name: string) => page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true });
  const game = <T>(use: (game: SoundGame) => T) =>
    gameFrame(page)!.evaluate(`(${String(use)})(window.__soundGame)`) as Promise<T>;
  const songs = () => page.evaluate(() => (window as unknown as Songs).__songs);
  const place = (name: string) => page.getByRole('region', { name, exact: true });
  const live = (name: string) => place(name).getByRole('img', { name: 'Playing in the game' });
  const waits = (name: string) => place(name).getByRole('img', { name: 'In the next version' });

  const boss = place('Boss floor');
  await button(boss, 'Add from the catalogue').click();
  const browser = page.getByRole('region', { name: 'Use for Boss floor' });
  await button(browser, 'Select Crypt of Echoes').click();
  await button(browser, 'Use for Boss floor').click();
  await expect(browser).toBeHidden();
  await expect(live('Floors')).toBeVisible();
  await expect(live('Boss floor')).toHaveCount(0);
  await show('floors');

  /* Folded, the panel shows no rows: the category says it. */
  const mark = page.getByRole('img', { name: 'Dark Whispers is playing' });
  await expect(mark).toHaveCount(0);
  await button(page.locator('.ev'), 'Collapse the panel').click();
  await expect(mark).toBeVisible();
  await show('folded');
  await page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name: 'Sound' }).click();
  await expect(mark).toHaveCount(0);

  await game((running) => running.enter('boss'));
  await expect(live('Boss floor')).toBeVisible();
  await expect(live('Floors')).toHaveCount(0);
  await expect(waits('Boss floor')).toBeVisible();
  await show('boss');

  const gameVolume = () => game((running) => running.musicVolume());
  await game((running) => running.enter('floors'));
  await expect(live('Floors')).toBeVisible();
  await mode('Play').click();
  await expect.poll(gameVolume).toBeGreaterThan(0);
  expect(await songs()).toEqual([]);
  await game((running) => running.enter('boss'));
  await expect.poll(songs).toEqual([{ loopEnd: 1, stopped: false }]);
  await expect.poll(gameVolume).toBe(0);
  await game((running) => running.enter('floors'));
  await expect.poll(songs).toEqual([{ loopEnd: 1, stopped: true }]);
  await expect.poll(gameVolume).toBeGreaterThan(0);

  await mode('Edit').click();
  await expect(live('Floors')).toBeVisible();
  await expect(waits('Boss floor')).toBeVisible();
});
