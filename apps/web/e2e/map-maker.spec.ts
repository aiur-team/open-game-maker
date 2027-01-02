import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type BrowserContext } from '@playwright/test';

import type { GameToHost, HostToGame } from '@ogm/contracts/bridge';
import { commitScene, emptyScene, sha256Canonical } from '@ogm/design-log';

import { agentScene, at, drag, installScene, openEditor, pieces, proof, real, still, tap } from './support/map-scene';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

/**
 * Kevin's map maker flow (#1209): open a scene document, place, move, turn and delete pieces, paint terrain, undo,
 * save and reload. Saves go through #1207's `commitScene` as the API does, so the head the agent's `gm scene pull`
 * reads is checked too. `OGM_MAP_PROOF=<dir>` swaps in a real scene (`scene.json`: doc and sprite paths) and writes
 * stills and the saved scene files there.
 */

test('places and saves a 3D model scene for the running game to read', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test uses the desktop viewport');
  await openEditor(page);
  const store = agentScene();
  store.head = {
    rev: 1,
    doc: {
      ...emptyScene('dusk-helm', 'goblin-cave', 'models-3d'),
      bounds: { width: 8, height: 8 },
      layers: { objects: { kind: 'objects', order: 0 } },
    },
  };
  const saves = await installScene(page, store);
  const asset = 't3:fixture/models/wall';
  const modelUrl = '/api/v1/games/game/scenery/assets/0/hash/wall.glb';
  await page.route('**/api/v1/games/game/editor/scenes/goblin-cave', (route) =>
    route.fulfill({
      json: {
        rev: store.head.rev,
        doc: store.head.doc,
        author: 'agent:1208',
        sprites: {},
        models: { [asset]: modelUrl },
      },
    }),
  );
  await page.route(`**${modelUrl}`, (route) =>
    route.fulfill({
      contentType: 'model/gltf-binary',
      body: readFileSync(new URL('../../../packages/sdk/test/fixtures/cube.meshopt.glb', import.meta.url)),
    }),
  );
  await page.goto('/g/game?mode=edit&scene=goblin-cave&test', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  const model = page.getByRole('option', { name: 'Wall' });
  await expect(model.locator('img')).toBeVisible({ timeout: 30_000 });
  await model.click();
  await tap(page, 2, 4);
  await page.getByRole('button', { name: 'Select and move' }).click();
  await tap(page, 2, 4);
  await page.getByRole('button', { name: 'Turn' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled();
  expect(saves).toHaveLength(1);
  expect(Object.values(store.head.doc.objects)).toEqual([
    expect.objectContaining({ asset, layer: 'objects', pose: { x: 2, y: 4 }, rotation: 90, lockedBy: 'creator' }),
  ]);

  const pool = '/api/v1/games/game/scenes';
  const ref = { scene: store.head.doc.scene, rev: store.head.rev, hash: sha256Canonical(store.head.doc) };
  await page.route(
    (url) => url.pathname === pool,
    (route) => route.fulfill({ json: { scenes: [ref] } }),
  );
  await page.route(
    (url) => url.pathname.startsWith(`${pool}/`),
    (route) => {
      const url = new URL(route.request().url());
      if (url.pathname !== `${pool}/${ref.scene}`) return route.fulfill({ status: 404 });
      if (url.searchParams.get('rev') !== String(ref.rev) || url.searchParams.get('hash') !== ref.hash)
        return route.fulfill({ status: 409 });
      return route.fulfill({ json: { head: store.head } });
    },
  );
  type Request = Extract<GameToHost, { t: 'scenes.request' }>['payload'];
  type Result = Extract<HostToGame, { t: 'scenes.result' }>['payload'];
  type FixtureBridge = {
    messages: HostToGame[];
    send(type: 'scenes.request', payload: Request): void;
  };
  const game = page.frameLocator('iframe[title="Game"]').locator('body');
  await expect
    .poll(() =>
      game.evaluate(() =>
        (window as Window & { __fixture?: FixtureBridge }).__fixture?.messages.some(
          (message) => message.t === 'hello' && message.payload.capabilities.includes('scenes'),
        ),
      ),
    )
    .toBe(true);
  const requestScene = async (request: Request, expected: Result) => {
    await game.evaluate((_, payload) => {
      (window as Window & { __fixture: FixtureBridge }).__fixture.send('scenes.request', payload);
    }, request);
    await expect
      .poll(() =>
        game.evaluate((_, requestId) => {
          const fixture = (window as Window & { __fixture: FixtureBridge }).__fixture;
          const result = fixture.messages.find(
            (message): message is Extract<HostToGame, { t: 'scenes.result' }> =>
              message.t === 'scenes.result' && message.payload.requestId === requestId,
          );
          return result?.payload;
        }, request.requestId),
      )
      .toEqual(expected);
  };
  await requestScene({ requestId: 'list', kind: 'list' }, { requestId: 'list', ok: true, kind: 'list', scenes: [ref] });
  await requestScene(
    { requestId: 'read', kind: 'read', ref },
    { requestId: 'read', ok: true, kind: 'read', head: store.head },
  );
  await requestScene(
    { requestId: 'missing', kind: 'read', ref: { ...ref, scene: 'missing-room' } },
    { requestId: 'missing', ok: false },
  );
});

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
]) {
  test(`Kevin edits a scene and the agent's next pull sees it (${viewport.name})`, async ({
    browser,
    page: shared,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets its own viewport');
    const size = { width: viewport.width, height: viewport.height };
    /* A proof run draws a real pack's sprites and records the flow at its own size, for a clip to watch on a phone. */
    let recording: BrowserContext | undefined;
    if (proof) {
      test.setTimeout(180_000);
      recording = await browser.newContext({
        ...(testInfo.project.use.baseURL ? { baseURL: testInfo.project.use.baseURL } : {}),
        viewport: size,
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
        recordVideo: { dir: join(proof, 'out', 'video', viewport.name), size },
      });
    }
    const page = recording ? await recording.newPage() : shared;
    await page.setViewportSize(size);
    const store = agentScene();
    await openEditor(page);
    const saves = await installScene(page, store);
    await page.goto('/g/game?mode=edit&scene=goblin-cave&test', { waitUntil: 'domcontentloaded' });
    /* The app shell boots first; a loaded runner can take a while. */
    await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
    await still(page, `${viewport.name}-1-open`, testInfo);

    // Place: pick the chest from the tray and tap a cell.
    await page.getByRole('tab', { name: 'Decor' }).click();
    await page.getByRole('option', { name: real ? /^Chest a1, smallscaleint fantasy/i : /^Chest a1$/i }).click();
    await tap(page, ...(at.place as [number, number]));
    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();

    // Move: drag it two cells over with the select tool.
    await page.getByRole('button', { name: 'Select and move' }).click();
    await drag(page, [at.place, at.via, at.to] as [number, number][]);
    // Turn it.
    await expect(page.getByRole('toolbar', { name: 'Selected piece' })).toBeVisible();
    await still(page, `${viewport.name}-2-selected`, testInfo);
    await page.getByRole('button', { name: 'Turn' }).click();

    // Delete the rock.
    await tap(page, ...(at.rock as [number, number]));
    await page.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('toolbar', { name: 'Selected piece' })).toHaveCount(0);

    // Paint terrain in one stroke, undo it, and redo it.
    await page.getByRole('tab', { name: 'Floor' }).click();
    await page
      .getByRole('option', {
        name: new RegExp(`^${pieces.ground.split('/').at(-1)!.replace(/@.*$/, '').replace('-', ' ')}$`, 'i'),
      })
      .click();
    await drag(page, at.strip as [number, number][]);
    await still(page, `${viewport.name}-3-painted`, testInfo);
    await page.locator('.map-topbar').getByRole('button', { name: 'Undo' }).click();
    await still(page, `${viewport.name}-4-undone`, testInfo);
    await page.locator('.map-topbar').getByRole('button', { name: 'Redo' }).click();

    // Save.
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled();
    expect(saves).toHaveLength(1);
    expect(saves[0]!.baseRev).toBe(1);
    const decor = store.head.doc.layers.decor!.tiles!;
    expect(decor[`${at.to[0]},${at.to[1]}`]).toEqual({ asset: pieces.chest, facing: 'N', lockedBy: 'creator' });
    expect(decor[`${at.place[0]},${at.place[1]}`]).toBeUndefined();
    expect(decor[`${at.rock[0]},${at.rock[1]}`]).toBeUndefined();
    for (const cell of at.strip.map(([x, y]) => `${x},${y}`)) {
      expect(store.head.doc.layers.floor!.tiles![cell]).toEqual({
        asset: pieces.ground,
        facing: 'E',
        lockedBy: 'creator',
      });
    }

    // Reload: the saved head opens, with the chest where Kevin left it.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
    await expect(page.locator('.map-topbar').getByRole('button', { name: 'Undo' })).toBeDisabled();
    await tap(page, ...(at.to as [number, number]));
    await expect(page.getByRole('toolbar', { name: 'Selected piece' })).toBeVisible();
    await still(page, `${viewport.name}-5-reloaded`, testInfo);

    // The agent's next pull starts from Kevin's revision: his units are locked against its pushes.
    expect(store.log.map((revision) => [revision.rev, revision.author, revision.source])).toEqual([
      [1, 'agent:1208', 'cli'],
      [2, 'kevin', 'editor'],
    ]);
    const agent = structuredClone(store.head.doc);
    agent.layers.decor!.tiles![`${at.to[0]},${at.to[1]}`] = { asset: pieces.chest, facing: 'S' };
    const refused = commitScene({
      ...store,
      doc: agent,
      baseRev: 2,
      author: 'agent:1300',
      source: 'cli',
      label: '',
      now: new Date(),
    });
    expect(refused.ok).toBe(false);
    if (proof) {
      const scenes = join(proof, 'out', viewport.name, 'games', 'dusk-helm', 'scenes');
      mkdirSync(scenes, { recursive: true });
      writeFileSync(join(proof, 'out', viewport.name, 'games', 'dusk-helm', 'gm.manifest.json'), '{}');
      writeFileSync(join(scenes, 'goblin-cave.scene.json'), `${JSON.stringify(store.head, null, 2)}\n`);
      writeFileSync(
        join(scenes, 'goblin-cave.revs.jsonl'),
        store.log.map((revision) => `${JSON.stringify(revision)}\n`).join(''),
      );
    }
    await recording?.close();
  });
}

test('edits made while a save is on its way are kept for the next save', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop' || real, 'one synthetic run covers the race');
  await page.setViewportSize({ width: 1280, height: 800 });
  const store = agentScene();
  await openEditor(page);
  const saves = await installScene(page, store);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let first = true;
  await page.route('**/api/v1/games/game/editor/scenes/goblin-cave/revisions', async (route) => {
    // Kevin's first save is slow; he keeps painting before it lands.
    if (first) {
      first = false;
      await held;
    }
    await route.fallback();
  });
  await page.goto('/g/game?mode=edit&scene=goblin-cave&test', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  await page.getByRole('tab', { name: 'Decor' }).click();
  await page.getByRole('option', { name: /^Chest a1$/i }).click();
  await tap(page, ...(at.place as [number, number]));
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('tab', { name: 'Floor' }).click();
  await page.getByRole('option', { name: /^Ground b1$/i }).click();
  await tap(page, 6, 6);
  release();
  await expect.poll(() => saves.length).toBe(1);
  // The answer to the first save must not wipe the cell painted after it was sent.
  await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled();
  expect(saves).toHaveLength(2);
  expect(saves[1]!.baseRev).toBe(2);
  expect(store.head.doc.layers.floor!.tiles!['6,6']).toMatchObject({ asset: pieces.ground });
  expect(store.head.doc.layers.decor!.tiles![`${at.place[0]},${at.place[1]}`]).toMatchObject({ asset: pieces.chest });
});
