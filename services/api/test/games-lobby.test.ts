import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { asUser, makeApp } from './helpers.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

/* The app asks before the game has loaded: told only by the game, its room panel would show first and then vanish. */
it('says in the game details that a build shows its own room lobby (#3865)', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, ids.main);
  const directory = join(deps.config.gamesRoot, ids.game, ids.build);
  const { app } = await makeApp(deps);
  const detail = async (manifest: object) => {
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify(manifest));
    const response = await app.request(`/api/v1/games/${ids.game}`, { headers: asUser(ids.user) });
    expect(response.status).toBe(200);
    return response.json();
  };
  expect(await detail({ lobbyInGame: true })).toMatchObject({ lobbyInGame: true });
  for (const manifest of [{}, { lobbyInGame: 'yes' }]) expect(await detail(manifest)).not.toHaveProperty('lobbyInGame');
  // Every other fact is already in the display sidecar, which publishing writes without this one.
  writeFileSync(
    join(directory, '.ogm-display.json'),
    JSON.stringify({ description: 'Game', tags: [], loadingMusic: '', logoInArt: true }),
  );
  expect(await detail({ lobbyInGame: true })).toMatchObject({ lobbyInGame: true, logoInArt: true });
});
