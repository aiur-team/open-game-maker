import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import routes from '../src/artifacts/routes.js';
import { signPlayToken } from '../src/play-tokens/token.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

// #3830: a game from Cloudflare registers its frame with the API only when Cloudflare can't give a file. When a newer
// version came out before that, its play token shows that the player already plays the old one.
const SECRET = 'play-token-secret-of-at-least-32-bytes';
const player = 'u_00000000-0000-4000-8000-000000000088';
const stranger = 'u_00000000-0000-4000-8000-000000000099';
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

function world() {
  const { deps, source } = setup();
  deps.config.playTokenSecret = SECRET;
  deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: player }).run();
  insertBuild(deps, source, { id: ids.build, createdAt: hoursAgo(5) });
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).run();
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('sessionId', 'session');
      return {
        kind: 'user',
        userId: c.req.header('x-test-user') ?? player,
        displayName: 'Player',
        platformRole: 'none',
        capability: 'player',
      };
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const headers = { 'x-ogm-artifact-request': '1', 'sec-fetch-site': 'same-origin' };
  return {
    deps,
    /** A newer version replaces the one everybody plays. */
    replace(createdAt = new Date().toISOString()) {
      insertBuild(deps, source, { id: ids.build2, createdAt });
      deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).run();
    },
    register: (held?: unknown, user = player, body: object = {}) =>
      app.request('/api/v1/artifacts/frame-bindings', {
        method: 'POST',
        headers: { ...headers, 'x-test-user': user },
        body: JSON.stringify({ id: 'a'.repeat(32), kind: 'build', game: ids.game, build: ids.build, held, ...body }),
      }),
    read: (binding: string) =>
      app.request(`/api/v1/artifacts/bytes/${ids.game}/${ids.build}/late.png`, {
        headers: { ...headers, 'x-ogm-frame-binding': binding },
      }),
  };
}

const pass = (user = player, buildId: string = ids.build, secondsAgo = 0) =>
  signPlayToken(SECRET, { gameId: ids.game, buildId, userId: user }, Math.floor(Date.now() / 1000) - secondsAgo).token;

afterEach(() => vi.unstubAllGlobals());

describe('registering a frame from the CDN after a newer version came out', () => {
  it('lets the running game read its next file', async () => {
    const { replace, register, read } = world();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('late', { headers: { 'x-ogm-transformed-integrity': 'identity' } })),
    );
    const held = pass();
    replace();
    const registered = await register(held);
    expect(registered.status).toBe(200);
    const { binding } = (await registered.json()) as { binding: string };
    const file = await read(binding);
    expect([file.status, await file.text()]).toEqual([200, 'late']);
  });

  it('refuses without a pass, and with one that is broken, ended, or for somebody or something else', async () => {
    const { deps, replace, register } = world();
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: stranger }).run();
    replace();
    const [body, signature] = pass().split('.') as [string, string];
    const refused = {
      none: undefined,
      empty: '',
      unsigned: body,
      forged: `${pass(stranger).split('.')[0]}.${signature}`,
      'not a string': 7,
      'of another player': pass(stranger),
      'for another version': pass(player, ids.build2),
      ended: pass(player, ids.build, 601),
    };
    for (const [name, held] of Object.entries(refused))
      expect([name, (await register(held)).status]).toEqual([name, 404]);
    expect((await register(pass(), stranger)).status).toBe(404);
    expect((await register(pass(), player, { kind: 'preview', ticket: '7' })).status).toBe(404);
    // Each of them has a pass that works.
    expect((await register(pass())).status).toBe(200);
    expect((await register(pass(stranger), stranger)).status).toBe(200);
  });

  it('refuses a version that was never served, one replaced too long ago, and a player without access', async () => {
    // One that did not pass the input check (#4531) never went to players, also right after the next one came out.
    const neverServed = world();
    neverServed.replace();
    neverServed.deps.inputChecks = { cleared: () => false };
    expect((await neverServed.register(pass())).status).toBe(404);

    const old = world();
    old.replace(hoursAgo(3));
    expect((await old.register(pass())).status).toBe(404);

    const removed = world();
    removed.replace();
    expect((await removed.register(pass())).status).toBe(200);
    removed.deps.db.delete(schema.gameEarlyAccess).run();
    expect((await removed.register(pass())).status).toBe(404);

    const down = world();
    down.replace();
    down.deps.db.update(schema.games).set({ delistedAt: new Date().toISOString() }).run();
    expect((await down.register(pass())).status).toBe(404);
  });
});
