import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { createPublishJob } from '../../src/operator/publish.js';
import operatorRoutes, { prefix } from '../../src/operator/routes.js';
import { ids, SHA, world } from '../builds/fixtures.js';
import { INTERNAL_TOKEN } from '../helpers.js';
import { seededApp, X } from '../admin-fixture.js';

it('keeps an active operator publish bound while either game changes a shared daemon', async () => {
  const { app, deps } = await seededApp();
  const body = {
    slug: 'fixture',
    title: 'Fixture',
    repo: { owner: 'example', name: 'games', path: 'games/fixture' },
    daemon: { port: 4011, checkoutPath: '/srv/games' },
    ownerId: X.owner.userId,
    repoVisibility: 'private',
  };
  const send = (payload: unknown) =>
    app.request('/internal/operator/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
      body: JSON.stringify(payload),
    });
  expect((await send(body)).status).toBe(201);
  const other = { ...body, slug: 'other', repo: { ...body.repo, path: 'games/other' } };
  expect((await send(other)).status).toBe(201);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.slug, 'fixture')).get()!;
  const jobId = createPublishJob(deps, game, 'a'.repeat(40));
  expect((await send(body)).status).toBe(200);
  expect((await send({ ...body, repoVisibility: 'public' })).status).toBe(409);
  const changed = { ...other, daemon: { ...other.daemon, port: 4012 } };
  expect((await send(changed)).status).toBe(409);
  deps.db.update(schema.jobs).set({ state: 'done' }).where(eq(schema.jobs.id, jobId)).run();
  expect((await send(changed)).status).toBe(200);
});

it('rejects a stale publish binding before creating a job, and keeps a matching publish active', async () => {
  const { app, deps } = world();
  app.route(prefix, operatorRoutes);
  const checkout = realpathSync(mkdtempSync(join(tmpdir(), 'ogm-publish-binding-')));
  try {
    deps.db
      .update(schema.games)
      .set({ githubOwner: 'example', githubRepo: 'fixture', githubPath: '', repoVisibility: 'private' })
      .where(eq(schema.games.id, ids.game))
      .run();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'castle-game',
        repo: 'example/fixture',
        port: 4210,
        checkoutPath: checkout,
        unit: 'fixture.service',
        envFile: '/tmp/fixture.env',
        status: 'running',
        createdAt: new Date().toISOString(),
      })
      .run();
    const binding = {
      gameId: ids.game,
      slug: 'castle-game',
      repo: 'example/fixture',
      repoVisibility: 'private',
      repoPath: '',
      checkout,
      daemonPort: 4210,
    };
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const jobsBefore = deps.db.select().from(schema.jobs).all().length;
    const facts = await app.request(`${prefix}/games/castle-game`, { headers: { 'x-ogm-internal': INTERNAL_TOKEN } });
    expect(await facts.json()).toMatchObject({ publishBindingVersion: 1 });
    const response = await app.request(`${prefix}/games/castle-game/builds`, {
      method: 'POST',
      headers: {
        'x-ogm-internal': INTERNAL_TOKEN,
        'x-gm-sha': SHA,
        'x-gm-expected-binding': encode({ ...binding, repo: 'example/other' }),
      },
      body: 'archive',
    });
    expect(response.status).toBe(409);
    expect(deps.db.select().from(schema.jobs).all()).toHaveLength(jobsBefore);
    const empty = await app.request(`${prefix}/games/castle-game/builds`, {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'x-gm-sha': SHA, 'x-gm-expected-binding': '' },
      body: 'archive',
    });
    expect(empty.status).toBe(400);
    expect(deps.db.select().from(schema.jobs).all()).toHaveLength(jobsBefore);
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
    const jobId = createPublishJob(deps, game, SHA, undefined, encode(binding));
    expect(deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get()).toMatchObject({
      gameId: ids.game,
      state: 'filed',
    });
    deps.db.update(schema.games).set({ repoVisibility: 'public' }).where(eq(schema.games.id, ids.game)).run();
    expect(() => createPublishJob(deps, game, SHA, undefined, encode(binding))).toThrow('publish_binding_changed');
    deps.db.update(schema.games).set({ repoVisibility: 'private' }).where(eq(schema.games.id, ids.game)).run();
    deps.db.update(schema.gameDaemons).set({ port: 4211 }).where(eq(schema.gameDaemons.slug, 'castle-game')).run();
    expect(() => createPublishJob(deps, game, SHA, undefined, encode(binding))).toThrow('publish_binding_changed');
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});
