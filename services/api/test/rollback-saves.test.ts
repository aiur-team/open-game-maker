import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { asUser, makeApp } from './helpers.js';
import { ids, insertBuild, publish, setup } from './release-fixtures.js';

/* Going back warns about the saves that load today and no longer will. */
it.each([
  [2, 3, 1],
  [null, null, null],
])(
  'previews affected saves as %s without appending a rollback release or calling commit',
  async (affectedSaves, newer, newerThanLive) => {
    const countSavesAboveSchema = vi.fn(async (_game: string, schemaVersion: number) =>
      schemaVersion === 1 ? newer : newerThanLive,
    );
    const { deps, source, commit } = setup({ countSavesAboveSchema });
    insertBuild(deps, source);
    insertBuild(deps, source, { id: ids.build2, saveSchemaVersion: 2 });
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

it('counts no saves for an earlier version of the same build', async () => {
  const { deps, source } = setup({ countSavesAboveSchema: async () => 8 });
  insertBuild(deps, source);
  const { app } = await makeApp(deps);
  const first = (await (await publish(app)).json()) as { id: string };
  await publish(app);
  const response = await app.request(`/api/v1/games/${ids.game}/rollback-preview?releaseId=${first.id}`, {
    headers: asUser(ids.user),
  });
  expect(await response.json()).toEqual({ affectedSaves: 0 });
});
