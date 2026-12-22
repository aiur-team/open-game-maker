import { afterEach, describe, expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { recordAgentProof } from '../../src/auth/agent-proof.js';
import { APP_ORIGIN, followLink, requestMagicLink, signIn } from '../auth-helpers.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

const fixed = (role: string) => `qa-health-${role}@app.example.test`;

afterEach(() => {
  vi.useRealTimers();
});

async function hardenedApp() {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  const cookieFor = async (role: string) => {
    const response = await app.request('/internal/qa/health-session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
      body: JSON.stringify({ email: fixed(role), role }),
    });
    const { cookie } = (await response.json()) as { cookie: { name: string; value: string } };
    return `${cookie.name}=${cookie.value}`;
  };
  const outbox = () =>
    deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
  const me = async (cookie: string) => (await app.request('/api/v1/me', { headers: { cookie } })).status;
  const post = (path: string, cookie: string, body: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP_ORIGIN, cookie },
      body: JSON.stringify(body),
    });
  return { app, deps, cookieFor, outbox, me, post };
}

describe('QA account hardening', () => {
  it('mails no sign-in link to a QA account and refuses one mailed before it was QA', async () => {
    const { app, deps, cookieFor, outbox } = await hardenedApp();
    await cookieFor('maker');
    await requestMagicLink(app, fixed('maker'));
    expect(outbox()).toEqual([]);

    await requestMagicLink(app, 'kim@example.com');
    deps.db
      .update(schema.allowedUsers)
      .set({ addedBy: 'qa-health' })
      .where(eq(schema.allowedUsers.email, 'kim@example.com'))
      .run();
    const followed = await followLink(app, outbox()[0]!.text);
    expect(followed.headers.get('set-auth-token')).toBeNull();
    expect(deps.db.select().from(schema.session).all()).toHaveLength(1);
    expect(deps.lines.filter((line) => line.event === 'qa-sign-in-refused')).toHaveLength(2);
  }, 60_000);

  it('ends a QA session 24 hours after it was minted, however much it is used', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const { deps, cookieFor, me } = await hardenedApp();
    const cookie = await cookieFor('maker');
    expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'qa-sign-in' }));
    vi.setSystemTime(start + 23 * 3_600_000);
    expect(await me(cookie)).toBe(200);
    vi.setSystemTime(start + 25 * 3_600_000);
    expect(await me(cookie)).toBe(401);
    expect(deps.db.select().from(schema.session).all()).toEqual([]);
  }, 60_000);

  it('gives a QA session only get-session and sign-out on the auth routes, and nothing after 24 hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const { app, cookieFor } = await hardenedApp();
    const cookie = await cookieFor('admin');
    const auth = (path: string) => app.request(path, { headers: { cookie } });
    expect((await auth('/auth/list-sessions')).status).toBe(403);
    expect(await (await auth('/auth/get-session')).json()).toMatchObject({ user: { email: fixed('admin') } });
    vi.setSystemTime(start + 25 * 3_600_000);
    expect(await (await auth('/auth/get-session')).json()).toBeNull();
  }, 60_000);

  it('leaves a person signed in past 24 hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const { app, outbox, me } = await hardenedApp();
    const { session } = await signIn(app, outbox, 'kim@example.com');
    vi.setSystemTime(start + 25 * 3_600_000);
    expect(await me(session)).toBe(200);
  }, 60_000);

  it('lets a QA account add or invite no one, and gives it no passkey or paired device', async () => {
    const { app, deps, cookieFor, post } = await hardenedApp();
    const admin = await cookieFor('admin');
    const newAccount = { email: 'new@example.com', role: 'player' };
    // The host's mint carries no agent proof, so people changes stop there; the QA guard holds even with proof.
    expect((await post('/api/v1/admin/users', admin, newAccount)).status).toBe(401);
    const session = deps.db.select().from(schema.session).get()!;
    recordAgentProof(deps.db, session.id, session.userId);
    const added = await post('/api/v1/admin/users', admin, newAccount);
    expect(added.status).toBe(403);
    expect(
      deps.db.select().from(schema.allowedUsers).where(eq(schema.allowedUsers.email, 'new@example.com')).all(),
    ).toEqual([]);
    const invited = await post('/api/v1/invites', admin, { kind: 'play', gameId: 'g_any', email: 'new@example.com' });
    expect(invited.status).toBe(403);
    expect(deps.db.select().from(schema.invitations).all()).toEqual([]);
    const passkey = await app.request('/auth/passkey/generate-register-options', { headers: { cookie: admin } });
    expect(passkey.status).toBe(403);
    const pair = await post('/api/v1/devices/pair-tokens', admin, { gameIds: ['g_any'] });
    expect(pair.status).toBe(403);
  }, 60_000);
});
