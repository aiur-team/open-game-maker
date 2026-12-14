import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { schema } from '@ogm/db';

import { signJobToken } from '../src/app/job-token.js';
import { asUser, installUsers, JOB_SECRET, makeApp, makeDeps } from './helpers.js';

const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
const jobId = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
const userId = 'u_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e03';

const fixture = JSON.parse(
  readFileSync(new URL('../../../packages/contracts/fixtures/analytics/ingest.request.json', import.meta.url), 'utf8'),
) as { events: Array<Record<string, unknown>> };

function jobHeaders(input = { jobId, gameId }) {
  return {
    authorization: `Bearer ${signJobToken(input, JOB_SECRET)}`,
    'content-type': 'application/json',
  };
}

describe('POST /api/v1/analytics/events', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-01T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('accepts the worked fixture and rejects prompt metadata independently', async () => {
    const { app, deps } = await makeApp();
    const invalid = structuredClone(fixture.events[0]);
    invalid.ts = '2026-10-31T09:12:04Z';
    invalid.meta = { command: 'gm verify', prompt: 'make it scarier' };

    const response = await app.request('/api/v1/analytics/events', {
      method: 'POST',
      headers: jobHeaders(),
      body: JSON.stringify({ events: [fixture.events[0], invalid] }),
    });

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      accepted: 1,
      rejected: [{ index: 1, reason: 'meta: unrecognized key prompt' }],
    });
    expect(
      deps.sqlite.prepare('SELECT game_id, job_id, principal_kind, principal_id, meta_json FROM activity_events').get(),
    ).toEqual({
      game_id: gameId,
      job_id: jobId,
      principal_kind: 'job',
      principal_id: jobId,
      meta_json: JSON.stringify({ command: 'gm verify', system: 'combat' }),
    });
    expect(JSON.stringify(deps.lines)).not.toContain('make it scarier');
    deps.sqlite.close();
  });

  it('rejects cross-game and cross-job token events without writing them', async () => {
    const { app, deps } = await makeApp();
    const wrongGame = { ...fixture.events[0], gameId: 'g_00000000-0000-4000-8000-000000000099' };
    const wrongJob = { ...fixture.events[0], jobId: 'j_00000000-0000-4000-8000-000000000099' };
    const response = await app.request('/api/v1/analytics/events', {
      method: 'POST',
      headers: jobHeaders(),
      body: JSON.stringify({ events: [wrongGame, wrongJob] }),
    });

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      accepted: 0,
      rejected: [
        { index: 0, reason: 'game_mismatch' },
        { index: 1, reason: 'job_mismatch' },
      ],
    });
    expect(deps.sqlite.prepare('SELECT count(*) FROM activity_events').pluck().get()).toBe(0);
    deps.sqlite.close();
  });

  it('allows only human jobless events on a game the user may play', async () => {
    const { app, deps } = await makeApp();
    deps.db
      .insert(schema.games)
      .values({
        id: gameId,
        ownerId: userId,
        title: 'Game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-11-01T00:00:00.000Z',
      })
      .run();
    deps.registry.principalResolvers.push(async (c) =>
      c.req.header('x-test-user')
        ? { kind: 'user', userId, displayName: 'Test User', platformRole: 'none', capability: 'creator' }
        : null,
    );
    deps.registry.gameResolver = async (id) => (id === gameId ? { ownerId: userId, visibility: 'private' } : null);
    const agent = { ...fixture.events[0], jobId: undefined };
    const human = { ...agent, ts: '2026-10-31T09:12:04Z', actor: 'human', source: 'editor' };
    const withJob = { ...human, ts: '2026-10-31T09:12:05Z', jobId };
    const response = await app.request('/api/v1/analytics/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': '1' },
      body: JSON.stringify({ events: [agent, withJob, human] }),
    });

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      accepted: 1,
      rejected: [
        { index: 0, reason: 'actor_not_human' },
        { index: 1, reason: 'job_not_allowed' },
      ],
    });
    expect(deps.sqlite.prepare('SELECT principal_kind, principal_id FROM activity_events').get()).toEqual({
      principal_kind: 'user',
      principal_id: userId,
    });

    deps.registry.gameResolver = null;
    const unresolved = await app.request('/api/v1/analytics/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': '1' },
      body: JSON.stringify({ events: [human] }),
    });
    expect(unresolved.status).toBe(403);
    expect(await unresolved.json()).toEqual({ error: 'game_unresolved' });

    // Another person's private game: the user may not play it, so nothing is recorded (core#2272: no family pass).
    deps.registry.gameResolver = async () => ({ ownerId: 'u_someone-else', visibility: 'private' });
    deps.sqlite.prepare("UPDATE games SET owner_id = 'u_someone-else'").run();
    const notPlayable = await app.request('/api/v1/analytics/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-user': '1' },
      body: JSON.stringify({ events: [human] }),
    });
    expect(notPlayable.status).toBe(403);
    expect(await notPlayable.json()).toEqual({ error: 'game_unresolved' });
    deps.sqlite.close();
  });

  /* 2026-12-09: the prod game-health player session got 403 game_unresolved on every Blobs and Goblin Cellar build,
     because ingest only accepted users in the game's family; the play routes let invited and catalogue players in. */
  it('records game events from a player who may play the game', async () => {
    const deps = makeDeps();
    const playerId = 'u_00000000-0000-4000-8000-0000000000ab';
    deps.db
      .insert(schema.games)
      .values({
        id: gameId,
        ownerId: userId,
        title: 'Game',
        slug: 'game',
        githubPath: 'games/game',
        visibility: 'private',
        repoVisibility: 'private',
        releaseState: 'released',
        createdAt: '2026-11-01T00:00:00.000Z',
      })
      .run();
    installUsers(deps, [
      {
        kind: 'user',
        userId: playerId,
        displayName: 'Player',
        platformRole: 'none',
        capability: 'player',
        email: 'player@example.test',
      },
    ]);
    const { app } = await makeApp(deps);
    const human = { ...fixture.events[0], jobId: undefined, actor: 'human', source: 'editor' };
    const send = () =>
      app.request('/api/v1/analytics/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...asUser(playerId) },
        body: JSON.stringify({ events: [human] }),
      });

    const beforeListing = await send();
    expect(beforeListing.status).toBe(403);
    expect(await beforeListing.json()).toEqual({ error: 'game_unresolved' });
    deps.sqlite.prepare("UPDATE games SET visibility = 'listed'").run();

    const played = await send();
    expect(played.status).toBe(202);
    expect(await played.json()).toEqual({ accepted: 1, rejected: [] });
    expect(deps.sqlite.prepare('SELECT game_id, principal_id FROM activity_events').get()).toEqual({
      game_id: gameId,
      principal_id: playerId,
    });

    deps.sqlite.close();
  });

  it('normalizes timestamps, truncates commands, collapses duplicates, and checks bounds', async () => {
    const { app, deps } = await makeApp();
    const longCommand = `gm ${'x'.repeat(150)}`;
    const current = { ...fixture.events[0], ts: new Date().toISOString(), meta: { command: longCommand } };
    const offsetTime = new Date(Date.parse(current.ts) - 7 * 60 * 60 * 1000).toISOString().replace('Z', '-07:00');
    const duplicate = { ...structuredClone(current), ts: offsetTime };
    const old = { ...current, ts: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString() };
    const future = { ...current, ts: new Date(Date.now() + 10 * 60 * 1000).toISOString() };
    const badCommand = { ...current, ts: new Date(Date.now() + 1000).toISOString(), meta: { command: 'npm test' } };
    const response = await app.request('/api/v1/analytics/events', {
      method: 'POST',
      headers: jobHeaders(),
      body: JSON.stringify({ events: [current, duplicate, old, future, badCommand] }),
    });

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      accepted: 1,
      rejected: [
        { index: 2, reason: 'ts_out_of_range' },
        { index: 3, reason: 'ts_out_of_range' },
        { index: 4, reason: 'meta.command_invalid' },
      ],
    });
    const stored = deps.sqlite.prepare('SELECT ts, meta_json FROM activity_events').get() as {
      ts: string;
      meta_json: string;
    };
    expect(stored.ts).toBe(new Date(current.ts).toISOString());
    expect((JSON.parse(stored.meta_json) as { command: string }).command).toHaveLength(120);

    const invalidEnvelope = await app.request('/api/v1/analytics/events', {
      method: 'POST',
      headers: jobHeaders(),
      body: JSON.stringify({ events: [] }),
    });
    expect(invalidEnvelope.status).toBe(400);
    deps.sqlite.close();
  });

  it('rolls back all accepted events when one insert fails', async () => {
    const { app, deps } = await makeApp();
    deps.sqlite.exec(
      `CREATE TRIGGER fail_audio BEFORE INSERT ON activity_events
       WHEN NEW.activity = 'audio' BEGIN SELECT RAISE(ABORT, 'forced insert failure'); END`,
    );
    const first = { ...fixture.events[0], boundary: 'point', source: 'skill' };
    const second = { ...first, ts: '2026-10-31T09:12:04Z', activity: 'audio' };
    const response = await app.request('/api/v1/analytics/events', {
      method: 'POST',
      headers: jobHeaders(),
      body: JSON.stringify({ events: [first, second] }),
    });

    expect(response.status).toBe(500);
    expect(deps.sqlite.prepare('SELECT count(*) FROM activity_events').pluck().get()).toBe(0);
    deps.sqlite.close();
  });
});
