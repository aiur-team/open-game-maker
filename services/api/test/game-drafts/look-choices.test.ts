import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { gameDrafts } from '../../src/new-game/drafts.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

it('returns a current family id for a stored legacy style choice', async () => {
  const deps = makeDeps();
  const user = {
    kind: 'user' as const,
    userId: 'u_draft-look-owner',
    platformRole: 'none' as const,
    capability: 'creator' as const,
    email: 'draft-look@example.test',
  };
  installUsers(deps, [user]);
  const { app } = await makeApp(deps);
  const choices = {
    genre: 'platformer',
    vibe: 'cozy',
    family: 'detailed-low-poly',
    world: 'floating islands',
    players: 'single' as const,
    pov: 'isometric',
  };
  const draft = gameDrafts.create(deps.db, { creatorId: user.userId, choices });
  deps.db
    .update(schema.gameDrafts)
    .set({ choices: JSON.stringify({ ...choices, family: 'simple-low-poly' }) })
    .run();
  const headers = asUser(user.userId);
  const response = await app.request(`/api/v1/game-drafts/${draft.id}`, { headers });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ choices });
});
