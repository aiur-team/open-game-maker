import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import sharp from 'sharp';
import { expect, it } from 'vitest';

import { NullRepoProvisioner } from '../../src/games/repo-provisioner.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// Kevin, 2026-12-20: logos come from words "+ optional image upload". The broker keeps at most four references.
it("puts the creator's image first, before the look's rights-checked pack art", async () => {
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'owner',
      displayName: 'owner',
      email: 'owner@example.test',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  deps.registry.repoProvisioner = new NullRepoProvisioner();
  const { app } = await makeApp(deps);
  const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
  const assetsRoot = (deps.config.assetsRoot = join(deps.config.gamesRoot, 'assets'));
  const card = await readFile(
    new URL(
      '../../../../packages/asset-cards/test/fixtures/library/packs/kenney-mini-dungeon/collection.card.json',
      import.meta.url,
    ),
    'utf8',
  );
  for (const id of ['kenney-mini-dungeon', 'kenney-mini-characters']) {
    await mkdir(join(assetsRoot, 'packs', id), { recursive: true });
    await writeFile(join(assetsRoot, 'packs', id, 'collection.card.json'), card.replaceAll('kenney-mini-dungeon', id));
    await writeFile(join(assetsRoot, 'packs', id, 'icon.png'), 'synthetic pack image');
  }
  const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: 'teal' } })
    .png()
    .toBuffer();
  const response = await app.request('/api/v1/new-game/logos', {
    method: 'POST',
    headers: { ...asUser('owner'), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Lantern Bay',
      lookId: 'kenney-colormap',
      image: { mime: 'image/png', data: png.toString('base64') },
    }),
  });
  const { id } = await response.json();
  const queued = JSON.parse(await readFile(join(workspace, '.gm-mock', 'requests', `${id}.json`), 'utf8'));
  // The broker accepts only this exact path for this request beside pack art.
  expect(queued.refs[0]).toBe(join(await realpath(join(workspace, '.gm-mock', 'uploads')), `${id}.png`));
  expect(queued.refs.slice(1)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('/packs/kenney-mini-dungeon/'),
      expect.stringContaining('/packs/kenney-mini-characters/'),
    ]),
  );
  expect(queued.refs.length).toBeLessThanOrEqual(4);
});
