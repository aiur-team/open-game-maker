import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { asUser, makeApp } from './helpers.js';
import { ids, insertBuild, publish, setup } from './release-fixtures.js';

// "8 saves will stop loading", between two versions of the same build (#4520).
it('counts only the saves that load now and will not after the rollback', async () => {
  const above: Record<number, number> = { 1: 10, 2: 8 };
  const { deps, source } = setup({ countSavesAboveSchema: async (_game, version) => above[version]! });
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2, saveSchemaVersion: 2 });
  const { app } = await makeApp(deps);
  const releases = [];
  for (const build of [ids.build, ids.build2, ids.build2])
    releases.push((await (await publish(app, build)).json()) as { id: string });
  const affected = async (release: { id: string }) => {
    const url = `/api/v1/games/${ids.game}/rollback-preview?releaseId=${release.id}`;
    return ((await (await app.request(url, { headers: asUser(ids.user) })).json()) as { affectedSaves: number })
      .affectedSaves;
  };
  expect([await affected(releases[0]!), await affected(releases[1]!)]).toEqual([2, 0]);
});

it.each([3, null])(
  'previews affected saves as %s without appending a rollback release or calling commit',
  async (affectedSaves) => {
    const countSavesAboveSchema = vi.fn(async (_game: string, version: number) => (version === 1 ? affectedSaves : 0));
    const { deps, source, commit } = setup({ countSavesAboveSchema });
    for (const [n, id] of [ids.build, ids.build2].entries())
      insertBuild(deps, source, { id, saveSchemaVersion: n + 1 });
    const { app } = await makeApp(deps);
    const first = (await (await publish(app)).json()) as { id: string };
    const second = (await (await publish(app, ids.build2)).json()) as { id: string };
    const commitCalls = commit.mock.calls.length;

    const response = await app.request(`/api/v1/games/${ids.game}/rollback-preview?releaseId=${first.id}`, {
      headers: asUser(ids.user),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ affectedSaves });
    expect(countSavesAboveSchema).toHaveBeenCalledWith(ids.game, 1);
    expect(deps.db.select().from(schema.releases).all()).toHaveLength(2);
    expect(deps.db.select().from(schema.games).get()?.publishedReleaseId).toBe(second.id);
    expect(commit).toHaveBeenCalledTimes(commitCalls);
  },
);
