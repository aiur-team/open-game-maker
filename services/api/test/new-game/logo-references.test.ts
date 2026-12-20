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

// Kevin, 2026-12-20: "the user could go back and tell it to make some changes ... iteration over that image".
it('sends the logo on screen as the one to edit, and only when it is the creator’s own finished logo', async () => {
  const deps = makeDeps();
  installUsers(
    deps,
    ['owner', 'stranger'].map((userId) => ({
      kind: 'user' as const,
      userId,
      displayName: userId,
      email: `${userId}@example.test`,
      platformRole: 'none' as const,
      capability: 'creator' as const,
    })),
  );
  deps.registry.repoProvisioner = new NullRepoProvisioner();
  const { app } = await makeApp(deps);
  const post = (json: unknown, user = 'owner') =>
    app.request('/api/v1/new-game/logos', {
      method: 'POST',
      headers: { ...asUser(user), 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    });
  const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
  const first = (await (await post({ title: 'Lantern Bay', messages: ['a lantern'] })).json()).id;
  const edit = { title: 'Lantern Bay', messages: ['a lantern', 'make it blue'], base: { requestId: first, index: 0 } };
  expect((await post(edit)).status).toBe(409); // still rendering

  const logo = await sharp({ create: { width: 128, height: 128, channels: 4, background: '#00000000' } })
    .composite([
      {
        input: await sharp({ create: { width: 100, height: 100, channels: 4, background: 'red' } })
          .png()
          .toBuffer(),
        left: 14,
        top: 14,
      },
    ])
    .png()
    .toBuffer();
  await mkdir(join(workspace, '.gm-mock', 'new-game-logos'), { recursive: true });
  await writeFile(join(workspace, '.gm-mock', 'new-game-logos', `${first}-0.png`), logo);
  await writeFile(
    join(workspace, '.gm-mock', 'done', `${first}.json`),
    JSON.stringify({ ok: true, model: 'codex-cli', cost_usd: 0 }),
  );
  const shown = await (await app.request(`/api/v1/new-game/logos/${first}`, { headers: asUser('owner') })).json();
  expect(shown.status).toBe('ready');
  expect((await post(edit, 'stranger')).status).toBe(404);

  const { id } = await (await post(edit)).json();
  const queued = JSON.parse(await readFile(join(workspace, '.gm-mock', 'requests', `${id}.json`), 'utf8'));
  const base = join(await realpath(join(workspace, '.gm-mock', 'uploads')), `${id}-base.png`);
  expect(queued).toMatchObject({ edit: true, refs: [base] });
  const stored = await (await app.request(shown.options[0].url, { headers: asUser('owner') })).arrayBuffer();
  expect(await readFile(base)).toEqual(Buffer.from(stored));
});
