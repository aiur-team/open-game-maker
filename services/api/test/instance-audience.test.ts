import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { asUser, makeApp } from './helpers.js';
import { artifact, list, SNIVEL, writeLock } from './private-assets-fixture.js';
import { ids, insertBuild, publish, setup } from './release-fixtures.js';

it.each([
  { instanceAudience: 'private', repoVisibility: 'public', status: 201 },
  { instanceAudience: 'public', repoVisibility: 'private', status: 422 },
  { instanceAudience: undefined, repoVisibility: 'private', status: 422 },
] as const)('applies $instanceAudience instance audience to a listed $repoVisibility repo', async (row) => {
  const checkRights = vi.fn(async (_artifact: string, audience: 'public' | 'private') =>
    audience === 'private' ? [] : [{ code: 'rights' as const, detail: `${SNIVEL}: needs private delivery` }],
  );
  const { deps, source, commit } = setup({ checkRights });
  deps.config.instanceAudience = row.instanceAudience;
  deps.config.requireGameGrants = true;
  deps.db.update(schema.games).set({ visibility: 'listed', repoVisibility: row.repoVisibility }).run();
  insertBuild(deps, source);
  writeLock(artifact(deps), { lock: 'private' });
  const { app } = await makeApp(deps);

  const response = await publish(app);
  expect(response.status).toBe(row.status);
  if (row.status === 201) {
    expect(checkRights).toHaveBeenCalledWith(artifact(deps), 'private', 'games/castle-game');
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'release', privateInstance: true }));
    expect(deps.db.select().from(schema.games).get()?.repoVisibility).toBe('public');
  } else {
    expect(await response.json()).toMatchObject({
      rights: [{ detail: `${SNIVEL}: rights prohibit redistribution` }],
    });
    expect(commit).not.toHaveBeenCalled();
  }
});

it('refuses to list a live build with a private lock on a public instance', async () => {
  const { deps, source } = setup();
  deps.config.instanceAudience = 'public';
  insertBuild(deps, source);
  writeLock(artifact(deps), { lock: 'private' });
  const { app } = await makeApp(deps);
  expect((await publish(app)).status).toBe(201);

  const refused = await list(app);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ error: 'private_assets_locked', details: { assets: [SNIVEL] } });
});

it('refuses restricted loading media when the main lock declares a public audience', async () => {
  const { deps, source } = setup();
  deps.config.instanceAudience = 'private';
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  insertBuild(deps, source);
  writeLock(artifact(deps), { lock: 'public', redistribution: 'free' });
  writeFileSync(
    join(artifact(deps), 'loading-assets.json'),
    JSON.stringify({
      audience: 'private',
      assets: [{ id: SNIVEL, rights: { audience: 'private', redistribution: 'none' } }],
    }),
  );
  const { app } = await makeApp(deps);

  const response = await publish(app);
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ rights: [{ detail: `${SNIVEL}: rights prohibit redistribution` }] });
});

it('preserves the previous release when the game is relisted during a manual publish', async () => {
  const { deps, source, runtime } = setup();
  deps.config.instanceAudience = 'public';
  insertBuild(deps, source);
  writeLock(artifact(deps), { lock: 'private' });
  runtime.commit.execute = async (op) => {
    if (op.kind === 'release') deps.db.update(schema.games).set({ visibility: 'listed' }).run();
    return { ok: true, sha: 'c'.repeat(40) };
  };
  const { app } = await makeApp(deps);

  const response = await publish(app);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'release_policy_changed' });
  expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBeNull();
});

it('refuses the rollback tag when the game is relisted during restoration', async () => {
  const { deps, source, runtime } = setup();
  deps.config.instanceAudience = 'public';
  insertBuild(deps, source);
  writeLock(artifact(deps), { lock: 'private' });
  insertBuild(deps, source, { id: ids.build2 });
  const { app } = await makeApp(deps);
  const first = await publish(app);
  expect(first.status).toBe(201);
  const { id: firstId } = (await first.json()) as { id: string };
  const second = await publish(app, ids.build2);
  expect(second.status).toBe(201);
  const { id: secondId } = (await second.json()) as { id: string };
  runtime.commit.execute = vi.fn(async (op) => {
    if (op.kind === 'restore_game') deps.db.update(schema.games).set({ visibility: 'listed' }).run();
    return { ok: true, sha: 'c'.repeat(40) };
  });

  const response = await app.request(`/api/v1/games/${ids.game}/rollback`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ releaseId: firstId }),
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'release_policy_changed' });
  expect(runtime.commit.execute).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'release' }));
  expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBe(secondId);
});
