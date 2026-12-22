import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { recordFileGrants } from '../src/games/file-grants.js';
import { fork, world } from './forks-fixtures.js';
import { ids } from './release-fixtures.js';

it('refuses a release that may hold files the host granted before anything is copied (#3732)', async () => {
  const { deps, app, operations } = await world();
  recordFileGrants(deps.db, ids.game);
  const refused = await fork(app, { visibility: 'private' });
  expect(refused.status).toBe(422);
  expect(await refused.json()).toEqual({ error: 'host_file_grants' });
  expect(operations).toEqual([]);
  expect(deps.db.select().from(schema.games).all()).toHaveLength(1);
  const releaseNotesJson = JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [], hostFileGrants: false });
  deps.db.update(schema.builds).set({ releaseNotesJson }).run();
  expect((await fork(app, { visibility: 'private' })).status).toBe(201);
});
