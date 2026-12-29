import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createAdaptorServer } from '@hono/node-server';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { createApp } from '../src/app/app.js';
import { publicFetch } from '../src/app/public-fetch.js';
import type { ApiRole } from '../src/app/roles.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { notePull } from '../src/identity-sync/age.js';
import { applyIdentitySnapshot, readIdentitySnapshot } from '../src/identity-sync/snapshot.js';
import { APP_ORIGIN, signIn } from './auth-helpers.js';
import { INTERNAL_TOKEN, makeDeps } from './helpers.js';

export const PROMOTION_TOKEN = 'promotion-token-for-tests-0123456789';
export const STATEMENT_KEY = 'statement-key-for-tests-0123456789abcdef';
export const [ADMIN, MAKER, PLAYER] = ['kevin@example.com', 'kim@example.com', 'sam@example.com'] as const;
export const [ADMINS_GAME, MAKERS_GAME, DRAFT] = ['g_admins', 'g_makers', 'g_draft'] as const;

async function side(role: ApiRole) {
  const deps = makeDeps();
  Object.assign(deps.config, {
    appOrigin: APP_ORIGIN,
    promotionToken: PROMOTION_TOKEN,
    studioStatementKey: STATEMENT_KEY,
  });
  if (role === 'studio') deps.config.identitySource = 'prod';
  else Object.assign(deps.config, { commitInternalUrl: undefined, commitServiceToken: undefined });
  const app = createApp(deps);
  await scanRoutes(app, { deps, role });
  return { app, deps };
}

/** Production and the studio, each with its own database, and the studio's public listener on a port of this machine. */
export async function bothSides(on = true) {
  const [prod, studio] = [await side('prod'), await side('studio')];
  const seen: Request[] = [];
  const answer = publicFetch(studio.app.fetch, INTERNAL_TOKEN);
  const server = createAdaptorServer({
    fetch: (request) => {
      if (new URL(request.url).pathname !== '/healthz') seen.push(request);
      return answer(request);
    },
  }) as Server;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  if (on) prod.deps.config.studioApiUrl = studio.deps.config.studioApiUrl = url;

  const mail = () =>
    prod.deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY rowid').all() as { text: string }[];
  const cookies: Record<string, string> = {};
  const ids: Record<string, string> = {};
  for (const email of [ADMIN, MAKER, PLAYER]) {
    cookies[email] = (await signIn(prod.app, mail, email)).session;
    ids[email] = prod.deps.db.select().from(schema.user).where(eq(schema.user.email, email)).get()!.id;
  }
  const role = (where: typeof prod, email: string, value: 'player' | 'maker' | 'admin') =>
    where.deps.db.update(schema.allowedUsers).set({ role: value }).where(eq(schema.allowedUsers.email, email)).run();
  role(prod, ADMIN, 'admin');
  role(prod, PLAYER, 'player');
  const game = (id: string, email: string) => ({
    id,
    slug: id.replace('_', '-'),
    ownerId: ids[email]!,
    title: id,
    visibility: 'private' as const,
    repoVisibility: 'private' as const,
    createdAt: '2026-12-01T00:00:00.000Z',
  });
  const games = [game(ADMINS_GAME, ADMIN), game(MAKERS_GAME, MAKER)];
  prod.deps.db.insert(schema.games).values(games).run();
  applyIdentitySnapshot(studio.deps.sqlite, readIdentitySnapshot(prod.deps.sqlite));
  notePull(studio.deps.db);
  studio.deps.db
    .insert(schema.games)
    .values([...games, game(DRAFT, MAKER)])
    .run();

  /** A request to production, as the app sends it. */
  const ask = (email: string | null, path: string, init: { method?: string; json?: unknown; headers?: object } = {}) =>
    prod.app.request(path, {
      method: init.method ?? (init.json === undefined ? 'GET' : 'POST'),
      headers: {
        origin: APP_ORIGIN,
        ...(email ? { cookie: cookies[email]! } : {}),
        ...(init.json === undefined ? {} : { 'content-type': 'application/json' }),
        ...init.headers,
      },
      ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
    });
  const stop = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  return { prod, studio, seen, url, ids, cookies, role, ask, stop };
}
