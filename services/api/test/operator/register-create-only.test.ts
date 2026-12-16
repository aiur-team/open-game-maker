import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { seededApp, X } from '../admin-fixture.js';
import { INTERNAL_TOKEN } from '../helpers.js';

it('leaves an existing standalone registration untouched in create-only mode', async () => {
  const { app, deps } = await seededApp();
  const body = {
    slug: 'fork',
    title: 'Imported game',
    repo: { owner: 'example', name: 'fork-repo', path: '' },
    daemon: { port: 4021, checkoutPath: '/srv/fork-repo' },
    ownerId: X.owner.userId,
    repoVisibility: 'private',
    visibility: 'private',
    createOnly: true,
  };
  const register = (input: typeof body) =>
    app.request('/internal/operator/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
      body: JSON.stringify(input),
    });
  expect((await register(body)).status).toBe(201);
  expect((await register({ ...body, title: 'Replacement', daemon: { ...body.daemon, port: 4022 } })).status).toBe(409);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.slug, body.slug)).get();
  expect(game?.title).toBe(body.title);
  const daemon = deps.db.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.slug, body.slug)).get();
  expect(daemon?.port).toBe(body.daemon.port);
});
