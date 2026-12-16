import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { makeApp } from './helpers.js';
import { artifact, list, SNIVEL, writeLock } from './private-assets-fixture.js';
import { insertBuild, publish, setup } from './release-fixtures.js';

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
    expect(checkRights).toHaveBeenCalledWith(artifact(deps), 'private');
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
