import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { STATEMENT_HEADER, signStatement } from '../src/app/studio-statement.js';
import { APP_ORIGIN, SESSION_COOKIE } from './auth-helpers.js';
import {
  ADMIN,
  ADMINS_GAME,
  bothSides,
  DRAFT,
  MAKER,
  MAKERS_GAME,
  PLAYER,
  PROMOTION_TOKEN,
} from './studio-pass.fixture.js';

type Sides = Awaited<ReturnType<typeof bothSides>>;
let sides: Sides;
const servers: Server[] = [];
afterEach(async () => {
  await sides.stop();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

const branches = (game: string) => `/api/v1/games/${game}/branches`;
const COMMANDS = `/api/v1/games/${MAKERS_GAME}/commands`;
const unavailable = async (response: Response) => {
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: 'studio_unavailable' });
};

/** Something else at the studio's address. */
const instead = async (handler: Parameters<typeof createServer>[1]) => {
  const server = createServer(handler!);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  sides.prod.deps.config.studioApiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

describe('production passes the work of makers on to the studio', () => {
  it('answers as the studio does for the maker of a game and for an administrator', async () => {
    sides = await bothSides();
    sides.studio.deps.config.instanceOwnerId = sides.ids[MAKER];
    const own = await sides.ask(MAKER, branches(MAKERS_GAME));
    expect(own.status).toBe(200);
    expect(await own.json()).toMatchObject({ branches: expect.any(Array) });
    expect((await sides.ask(MAKER, COMMANDS)).status).toBe(200);
    // Somebody else's private game: the studio's own rules refuse a maker and let an administrator in.
    expect((await sides.ask(MAKER, branches(ADMINS_GAME))).status).toBe(404);
    expect((await sides.ask(ADMIN, branches(MAKERS_GAME))).status).toBe(200);
    // A route that only administrators have, in a context that production mounts for other routes.
    expect((await sides.ask(MAKER, '/api/v1/admin/games?includeDelisted=1')).status).toBe(403);
    const list = await sides.ask(ADMIN, '/api/v1/admin/games?includeDelisted=1');
    expect(list.status).toBe(200);
    expect(JSON.stringify(await list.json())).toContain(DRAFT);
  });

  it('changes what the studio holds, and never production', async () => {
    sides = await bothSides();
    const renamed = await sides.ask(MAKER, `/api/v1/games/${MAKERS_GAME}`, { method: 'PATCH', json: { title: 'New' } });
    expect(renamed.status).toBe(200);
    const title = (side: Sides['prod']) =>
      side.deps.db.select().from(schema.games).where(eq(schema.games.id, MAKERS_GAME)).get()?.title;
    expect([title(sides.studio), title(sides.prod)]).toEqual(['New', MAKERS_GAME]);
  });

  it('asks the studio about a game that production does not have yet', async () => {
    sides = await bothSides();
    expect((await sides.ask(MAKER, `/api/v1/games/${DRAFT}`)).status).toBe(200);
    expect(sides.seen).toHaveLength(1);
    expect((await sides.ask(PLAYER, `/api/v1/games/${DRAFT}`)).status).toBe(404);
    expect((await sides.ask(MAKER, `/api/v1/games/${MAKERS_GAME}`)).status).toBe(200);
    expect(sides.seen).toHaveLength(1);
  });

  it('gives a visitor and a player the answer they get today, and the studio hears nothing', async () => {
    const paths = [branches(MAKERS_GAME), COMMANDS, '/api/v1/jobs', '/api/v1/admin/games', '/api/catalog/packs'];
    paths.push('/api/v1/me/tasks', '/api/v1/no-such-route', `/api/v1/games/${DRAFT}`);
    const answers = async () => {
      const all: unknown[] = [];
      for (const email of [null, PLAYER])
        for (const path of paths) {
          const response = await sides.ask(email, path);
          all.push([email, path, response.status, await response.json()]);
        }
      return all;
    };
    sides = await bothSides(false);
    const today = await answers();
    await sides.stop();
    sides = await bothSides();
    expect(await answers()).toEqual(today);
    expect(sides.seen).toEqual([]);
  });

  it('is off until the address is set', async () => {
    sides = await bothSides(false);
    expect((await sides.ask(ADMIN, branches(MAKERS_GAME))).status).toBe(404);
    expect((await sides.ask(ADMIN, '/api/v1/admin/games')).status).toBe(404);
    expect(sides.seen).toEqual([]);
  });

  it('sends no cookie, token, address or statement of the browser, and gives no cookie back', async () => {
    sides = await bothSides();
    const headers = { [STATEMENT_HEADER]: 'forged', 'x-forwarded-for': '203.0.113.7', 'x-ogm-internal': 'guess' };
    const response = await sides.ask(MAKER, COMMANDS, { headers: { ...headers, 'x-ogm-expected-user-id': 'u' } });
    expect(response.headers.getSetCookie()).toEqual([]);
    const sent = Object.fromEntries(sides.seen[0]!.headers);
    for (const name of ['cookie', 'authorization', 'x-forwarded-for', 'x-ogm-internal', 'origin'])
      expect(sent).not.toHaveProperty(name);
    expect(sent['x-ogm-expected-user-id']).toBe('u');
    expect(sent[STATEMENT_HEADER]).not.toBe('forged');
    const secret = decodeURIComponent(sides.cookies[MAKER]!)
      .slice(SESSION_COOKIE.length + 1)
      .split('.')[0]!;
    expect(JSON.stringify(sent)).not.toContain(secret);
  });

  it('never passes on what belongs to the studio itself, or a request that a game makes', async () => {
    sides = await bothSides();
    for (const path of [
      '/api/v1/me/agents',
      '/api/v1/artifacts/asset-pass',
      '/api/v1/admin/mail',
      '/internal/operator/games',
      '/blobs/daemon/x',
    ])
      expect((await sides.ask(ADMIN, path)).status, path).toBe(404);
    const byGame = await sides.ask(MAKER, COMMANDS, { headers: { origin: 'https://games.example.test' } });
    expect(byGame.status).toBe(404);
    expect(sides.seen).toEqual([]);
  });
});

describe('the studio believes only production', () => {
  const request = (method: string, target: string, headers: Record<string, string> = {}) =>
    sides.studio.app.request(target, { method, headers });
  const statement = (
    over: Partial<Parameters<typeof signStatement>[1]> = {},
    secret = PROMOTION_TOKEN,
    now?: number,
  ) => ({
    [STATEMENT_HEADER]: signStatement(
      secret,
      { sub: sides.ids[MAKER]!, role: 'none', fresh: true, method: 'GET', target: branches(MAKERS_GAME), ...over },
      now,
    ),
  });

  it('takes a statement once, for the one request it names', async () => {
    sides = await bothSides();
    const target = branches(MAKERS_GAME);
    const good = statement();
    expect((await request('GET', target, good)).status).toBe(200);
    expect((await request('GET', target, good)).status).toBe(401);
    expect((await request('GET', `${target}?x=1`, statement())).status).toBe(401);
    expect((await request('POST', target, statement())).status).toBe(401);
  });

  it('refuses a forged, an expired and a changed one', async () => {
    sides = await bothSides();
    const target = branches(MAKERS_GAME);
    expect((await request('GET', target, statement({}, 'another-secret-of-the-same-length-01'))).status).toBe(401);
    expect((await request('GET', target, statement({}, PROMOTION_TOKEN, Date.now() - 120_000))).status).toBe(401);
    // From a clock far ahead: it would stay good for too long.
    expect((await request('GET', target, statement({}, PROMOTION_TOKEN, Date.now() + 3_600_000))).status).toBe(401);
    const [payload, mac] = statement()[STATEMENT_HEADER]!.split('.') as [string, string];
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as object;
    const other = Buffer.from(JSON.stringify({ ...claims, sub: sides.ids[ADMIN] })).toString('base64url');
    expect((await request('GET', target, { [STATEMENT_HEADER]: `${other}.${mac}` })).status).toBe(401);
  });

  it('believes nobody while it is off, or while its accounts are its own', async () => {
    sides = await bothSides();
    const { config } = sides.studio.deps;
    config.identitySource = undefined;
    expect((await request('GET', branches(MAKERS_GAME), statement())).status).toBe(401);
    Object.assign(config, { identitySource: 'prod', studioApiUrl: undefined });
    expect((await request('GET', branches(MAKERS_GAME), statement())).status).toBe(401);
    // Production never takes one, whoever signed it.
    const atProd = await sides.prod.app.request('/api/v1/me', { headers: statement({ target: '/api/v1/me' }) });
    expect(atProd.status).toBe(401);
  });

  it('gives the rights that both sides give now', async () => {
    sides = await bothSides();
    const { prod, studio, role, ask } = sides;
    // Taken away on production, which the studio's copy does not know yet: nothing arrives.
    role(prod, MAKER, 'player');
    expect((await ask(MAKER, branches(MAKERS_GAME))).status).toBe(404);
    expect(sides.seen).toEqual([]);
    role(prod, MAKER, 'maker');
    // An administrator there who is a maker on production now is no administrator here.
    role(prod, ADMIN, 'maker');
    expect((await ask(ADMIN, branches(MAKERS_GAME))).status).toBe(404);
    expect((await ask(ADMIN, branches(ADMINS_GAME))).status).toBe(200);
    // Taken away on the studio.
    role(studio, MAKER, 'player');
    expect((await ask(MAKER, '/api/v1/jobs')).status).toBe(403);
    studio.deps.db.delete(schema.allowedUsers).where(eq(schema.allowedUsers.email, MAKER)).run();
    await unavailable(await ask(MAKER, branches(MAKERS_GAME)));
  });

  it('asks for a fresh sign-in where the studio does', async () => {
    sides = await bothSides();
    sides.studio.deps.config.instanceOwnerId = sides.ids[ADMIN];
    expect((await sides.ask(ADMIN, '/api/v1/me/commands')).status).toBe(200);
    expect((await sides.ask(MAKER, '/api/v1/me/commands')).status).toBe(403);
    sides.prod.deps.db.delete(schema.verification).run();
    const stale = await sides.ask(ADMIN, '/api/v1/me/commands');
    expect([stale.status, await stale.json()]).toEqual([401, { error: 'fresh_sign_in_required' }]);
  });
});

describe('long answers and uploads', () => {
  it('passes an answer on while it is written, and ends it with the right to see it', async () => {
    sides = await bothSides();
    let write!: (text: string) => void;
    await instead((request, response) => {
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'x-request-id': request.headers['x-request-id'],
        'set-cookie': 'studio=1',
      });
      write = (text) => void response.write(text);
      write('data: 1\n\n');
    });
    const response = await sides.ask(MAKER, COMMANDS);
    expect(response.headers.getSetCookie()).toEqual([]);
    const reader = response.body!.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await read()).toBe('data: 1\n\n');
    write('data: 2\n\n');
    expect(await read()).toBe('data: 2\n\n');
    sides.role(sides.prod, MAKER, 'player');
    write('data: 3\n\n');
    expect((await reader.read()).done).toBe(true);
  });

  it('describes an answer that something in between has packed as it passes it on', async () => {
    sides = await bothSides();
    await instead((request, response) => {
      const packed = gzipSync('{"commands":[]}');
      response.writeHead(200, {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
        'content-length': packed.length,
        'x-request-id': request.headers['x-request-id'],
      });
      response.end(packed);
    });
    const response = await sides.ask(MAKER, COMMANDS);
    expect(await response.json()).toEqual({ commands: [] });
    for (const name of ['content-encoding', 'content-length']) expect(response.headers.get(name)).toBeNull();
  });

  it('sends an upload on before it is complete', async () => {
    sides = await bothSides();
    let first!: () => void;
    const arrived = new Promise<void>((resolve) => (first = resolve));
    await instead((request, response) => {
      if (request.url === '/healthz') return void response.end('{}');
      let size = 0;
      request.on('data', (chunk: Buffer) => {
        size += chunk.length;
        first();
      });
      request.on('end', () => {
        response.writeHead(200, { 'x-request-id': request.headers['x-request-id'] });
        response.end(`${size} of ${request.headers['content-length']}`);
      });
    });
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(new Uint8Array(1000));
        await arrived;
        controller.enqueue(new Uint8Array(500));
        controller.close();
      },
    });
    const response = await sides.prod.app.request(`/api/v1/games/${MAKERS_GAME}/conversation/uploads`, {
      method: 'POST',
      headers: {
        origin: APP_ORIGIN,
        cookie: sides.cookies[MAKER]!,
        'content-type': 'image/png',
        'content-length': '1500',
      },
      body,
      duplex: 'half',
    } as RequestInit);
    expect(await response.text()).toBe('1500 of 1500');
  });
});

describe('a studio that does not answer', () => {
  it('says so when nothing, somebody else or a studio that hangs is there; nothing is sent to one that hangs', async () => {
    sides = await bothSides();
    await sides.stop();
    await unavailable(await sides.ask(MAKER, COMMANDS));
    await unavailable(await sides.ask(MAKER, '/api/v1/games', { json: { title: 'New' } }));
    await instead((_, response) => void response.writeHead(502).end('<html>bad gateway</html>'));
    await unavailable(await sides.ask(MAKER, COMMANDS));
    const got: string[] = [];
    await instead((request) => void got.push(request.url!));
    const both = [sides.ask(MAKER, COMMANDS), sides.ask(MAKER, '/api/v1/games', { json: { title: 'New' } })];
    for (const response of await Promise.all(both)) await unavailable(response);
    expect(got.sort()).toEqual([COMMANDS, '/healthz'].sort());
  }, 20_000);

  it('plays, saves and lists games without the studio', async () => {
    sides = await bothSides();
    await sides.stop();
    for (const path of ['/api/v1/me', '/api/v1/games', `/api/v1/games/${MAKERS_GAME}`])
      expect((await sides.ask(MAKER, path)).status, path).toBe(200);
    const saves = await sides.ask(MAKER, `/api/v1/games/${MAKERS_GAME}/saves`);
    expect(saves.status).not.toBe(503);
    const room = await sides.ask(MAKER, `/api/v1/games/${MAKERS_GAME}/rooms`, { json: {} });
    expect(room.status).toBe(400);
  });
});
