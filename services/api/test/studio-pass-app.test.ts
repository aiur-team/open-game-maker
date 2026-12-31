import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { byteRoutes, neverPassedOn } from '../src/app/roles.js';
import { passToStudio, passUnknownGame } from '../src/app/studio-pass.js';
import { ADMIN, bothSides, MAKER, MAKERS_GAME } from './studio-pass.fixture.js';

let sides: Awaited<ReturnType<typeof bothSides>>;
beforeEach(async () => {
  sides = await bothSides();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await sides.stop();
});

it('passes on nothing outside /api/', () => {
  const ways = sides.prod.app.routes.filter(({ handler }) => handler === passToStudio || handler === passUnknownGame);
  expect(ways.length).toBeGreaterThan(20);
  expect(ways.filter(({ path }) => !path.startsWith('/api/'))).toEqual([]);
});

const kept = (path: string) => neverPassedOn.some((prefix) => path.startsWith(prefix)) || byteRoutes.includes(path);

it('leaves no route of the studio without an answer on production', async () => {
  const asked: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    asked.push(new URL(String(input)).pathname);
    const id = new Headers(init?.headers).get('x-request-id');
    return Response.json({}, { headers: id ? { 'x-request-id': id } : {} });
  });
  // Production's own routes. One that it refuses has the way to the studio first.
  const own = new Map<string, boolean>();
  for (const { method, path, handler } of sides.prod.app.routes) {
    const route = `${method} ${path}`;
    if (!own.has(route)) own.set(route, handler !== passToStudio);
  }
  const routes = new Map(
    sides.studio.app.routes
      .filter(
        ({ method, path }) =>
          method !== 'ALL' && path.startsWith('/api/') && !kept(path) && !own.get(`${method} ${path}`),
      )
      .map(({ method, path }) => [`${method} ${path}`, { method, path }]),
  );
  expect(routes.size).toBeGreaterThan(200);
  const silent: string[] = [];
  for (const [route, { method, path }] of routes) {
    // Production has this game, so only the route decides who answers.
    const target = path
      .replace(/^\/api\/v1\/games\/:\w+/u, `/api/v1/games/${MAKERS_GAME}`)
      .replace(/:\w+(?:\{[^}]*\})?/gu, 'x');
    const before = asked.length;
    await sides.ask(ADMIN, target, { method });
    if (asked.length === before) silent.push(route);
  }
  // Every start of a game asks this one, and no game waits for the studio.
  expect(silent).toEqual(['GET /api/v1/games/:gameId/scene-access']);
}, 60_000);

it('starts a game for its maker without the studio, which still answers for a snapshot', async () => {
  const access = `/api/v1/games/${MAKERS_GAME}/scene-access?build=b`;
  expect((await sides.ask(MAKER, access)).status).toBe(404);
  expect(sides.seen).toHaveLength(0);
  await sides.ask(MAKER, `${access}&snapshot=s`);
  expect(sides.seen).toHaveLength(1);
});

// What makers' screens name of the things that stay in the studio. Production answers these 404: docs/ops/which-server-answers.md
// says what is missing there. A new one fails here: pass its route on (src/app/roles.ts), or say there what it costs.
const missing = [
  '/admin/mail',
  '/admin/mail?unopened=1',
  '/admin/mail/',
  '/api/v1/artifacts/asset-pass',
  '/api/v1/artifacts/media/',
  '/api/v1/artifacts/media/d/',
  '/api/v1/artifacts/media/p/',
  '/artifacts/access',
  '/blobs/sha256/',
];

it('knows every address the app asks for that production neither serves nor passes on', () => {
  const app = join(import.meta.dirname, '../../../apps/web/src');
  const files = globSync('**/*.{ts,tsx}', { cwd: app }).filter(
    (file) => !/\.test\.|fixture|testing|(?:^|\/)test/u.test(file),
  );
  expect(files.length).toBeGreaterThan(500);
  const named = new Set<string>();
  for (const file of files)
    // A string, or a template up to its first value.
    for (const [, text] of readFileSync(join(app, file), 'utf8').matchAll(/['"`](\/[\w/.?=&-]+)/gu))
      if (neverPassedOn.some((prefix) => [text!, `/api/v1${text!}`].some((path) => `${path}/`.startsWith(prefix))))
        named.add(text!);
  expect([...named].sort()).toEqual([...missing].sort());
});
