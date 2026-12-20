import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { NullRepoProvisioner } from '../../src/games/repo-provisioner.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const wizard = '/api/v1/new-game/logos';

async function publish(workspace: string, id: string, index: number, background: string) {
  const directory = join(workspace, '.gm-mock', 'new-game-logos');
  await mkdir(directory, { recursive: true });
  const logo = await sharp({ create: { width: 100, height: 100, channels: 4, background } })
    .png()
    .toBuffer();
  await sharp({ create: { width: 128, height: 128, channels: 4, background: '#00000000' } })
    .composite([{ input: logo, left: 14, top: 14 }])
    .png()
    .toFile(join(directory, `${id}-${index}.png`));
}

// Kevin, 2026-12-20: "shouldn't take 20 minutes just show". Each logo appears as soon as the broker has it.
it('offers the first logo while the second is still rendering, and keeps its place when the round ends', async () => {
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
  const request = (path: string, json?: unknown) =>
    app.request(path, {
      method: json ? 'POST' : 'GET',
      headers: { ...asUser('owner'), 'Content-Type': 'application/json' },
      ...(json ? { body: JSON.stringify(json) } : {}),
    });
  const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
  const { id } = await (await request(wizard, { title: 'Lantern Bay' })).json();

  await publish(workspace, id, 0, 'red');
  const early = await (await request(`${wizard}/${id}`)).json();
  expect(early).toMatchObject({ status: 'pending', options: [{ index: 0 }] });
  expect(early.options).toHaveLength(1);
  const first = await (await request(early.options[0].url)).arrayBuffer();
  const put = vi.spyOn(deps.blobStore, 'put');
  await request(`${wizard}/${id}`);
  expect(put).not.toHaveBeenCalled(); // an unchanged poll stores nothing again

  // A broker restart renders the round again; the logo already shown keeps its place.
  await publish(workspace, id, 0, 'green');
  await publish(workspace, id, 1, 'blue');
  await writeFile(
    join(workspace, '.gm-mock', 'done', `${id}.json`),
    JSON.stringify({ ok: true, model: 'codex-cli', cost_usd: 0 }),
  );
  const done = await (await request(`${wizard}/${id}`)).json();
  expect(done).toMatchObject({ status: 'ready', options: [{ index: 0 }, { index: 1 }] });
  expect(Buffer.from(await (await request(done.options[0].url)).arrayBuffer())).toEqual(Buffer.from(first));
});
