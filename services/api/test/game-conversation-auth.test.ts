import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { createGameRow } from '../src/games/games.js';
import { APP_ORIGIN, signIn } from './auth-helpers.js';
import { makeApp, makeDeps } from './helpers.js';

afterEach(() => vi.useRealTimers());

const DAY_MS = 24 * 60 * 60 * 1000;

it('lets the signed-in owner send editor chat after 24 hours and after session renewal', async () => {
  const deps = makeDeps();
  deps.config.appOrigin = APP_ORIGIN;
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  deps.gameConversation = { answer };
  deps.config.gameConversationEnabled = true;
  const { app } = await makeApp(deps);
  vi.useFakeTimers({ toFake: ['Date'] });
  const signedInAt = Date.now();
  const outbox = () => deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY rowid').all() as { text: string }[];
  const { session: cookie } = await signIn(app, outbox, 'kim@example.com');
  const session = deps.db.select().from(schema.session).get()!;
  const game = createGameRow(deps.db, {
    ownerId: session.userId,
    title: 'Chat auth regression',
    repoVisibility: 'private',
  });
  const path = `/api/v1/games/${game.id}/conversation/messages?branch=main`;
  const headers = {
    cookie,
    origin: APP_ORIGIN,
    'content-type': 'application/json',
    'x-ogm-expected-user-id': session.userId,
  };
  const send = (requestId: string) =>
    app.request(path, { method: 'POST', headers, body: JSON.stringify({ requestId, message: 'Hello' }) });

  vi.setSystemTime(signedInAt + DAY_MS + 60 * 60 * 1000);
  const first = await send('older-than-a-day');
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({ reply: 'Hello!' });
  // The app asks this at every start: it renews the session, and a request to the API doesn't (#4833).
  await app.request('/auth/get-session', { headers: { cookie } });
  const renewed = deps.db.select().from(schema.session).where(eq(schema.session.id, session.id)).get()!;
  expect(renewed.expiresAt.getTime()).toBeGreaterThan(session.expiresAt.getTime());
  const proofKey = `ogm-agent-session:${session.id}`;
  const proof = deps.db.select().from(schema.verification).where(eq(schema.verification.identifier, proofKey)).get()!;
  expect(proof.expiresAt).toEqual(renewed.expiresAt);

  vi.setSystemTime(new Date(session.expiresAt.getTime() + 1000));
  // An unrelated sign-in runs Better Auth's expired verification cleanup.
  await signIn(app, outbox, 'sam@example.com');
  const later = await send('after-original-expiry');
  expect(later.status).toBe(200);
  expect(await later.json()).toMatchObject({ reply: 'Hello!' });
  expect(answer).toHaveBeenCalledTimes(2);

  // A valid owner session alone is still insufficient when its proof is missing.
  deps.db.delete(schema.verification).where(eq(schema.verification.identifier, proofKey)).run();
  expect((await app.request(path, { headers })).status).toBe(200);
  const refused = await send('missing-proof');
  expect(refused.status).toBe(401);
  expect(await refused.json()).toEqual({ error: 'fresh_sign_in_required' });
  expect(answer).toHaveBeenCalledTimes(2);
}, 60_000);
