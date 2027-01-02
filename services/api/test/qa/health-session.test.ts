import { describe, expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import { authContextFor } from '../../src/auth/routes.js';
import { readQaState } from '../../src/qa/state.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

// The fixed accounts live on the app's own host (the test config's `appOrigin`).
const fixed = (role: string) => `qa-health-${role}@app.example.test`;

async function healthApp() {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  const internal = (
    path: string,
    body: unknown,
    headers: Record<string, string> = { 'x-ogm-internal': INTERNAL_TOKEN },
  ) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const request = (body: unknown, headers?: Record<string, string>) =>
    internal('/internal/qa/health-session', body, headers);
  const emails = () =>
    deps.db
      .select()
      .from(schema.user)
      .all()
      .map((user) => user.email)
      .sort();
  return { app, deps, internal, request, emails };
}

describe('health sessions', () => {
  it('signs in the fixed player, maker and admin accounts and reuses them', async () => {
    const { app, request, emails } = await healthApp();
    for (const [role, expected] of [
      ['player', { platformRole: 'none', capability: 'player' }],
      ['maker', { platformRole: 'none', capability: 'creator' }],
      ['admin', { platformRole: 'admin', capability: 'creator' }],
    ] as const) {
      for (let run = 0; run < 2; run++) {
        const response = await request({ email: fixed(role), role });
        expect(response.status).toBe(200);
        const { cookie } = (await response.json()) as { cookie: { name: string; value: string } };
        const me = await app.request('/api/v1/me', { headers: { cookie: `${cookie.name}=${cookie.value}` } });
        expect(await me.json()).toMatchObject(expected);
      }
    }
    expect(emails()).toEqual([fixed('admin'), fixed('maker'), fixed('player')]);
  }, 60_000);

  it('gives a second maker, with no game, a QA session beside the first (#5222)', async () => {
    const { app, deps, internal } = await healthApp();
    const signedIn = async (role: string) => {
      const response = await internal('/internal/qa/session', { email: fixed(role) });
      expect(response.status).toBe(200);
      return (await response.json()) as { userId: string; gameId?: string; cookie: { name: string; value: string } };
    };
    const first = await signedIn('maker');
    const second = await signedIn('maker-2');
    expect(second.gameId).toBeUndefined();
    expect(readQaState(deps.db)?.userId).toBe(first.userId);
    for (const { userId, cookie } of [first, second]) {
      const me = await app.request('/api/v1/me', { headers: { cookie: `${cookie.name}=${cookie.value}` } });
      expect(await me.json()).toMatchObject({ user: { id: userId }, platformRole: 'none', capability: 'creator' });
    }
  });

  it('refuses any other address, mismatched roles and an unknown account type, making nothing', async () => {
    const { deps, request, emails } = await healthApp();
    for (const [email, role] of [
      ['qa-health-run-7@app.example.test', 'player'],
      [fixed('player'), 'admin'],
      [fixed('maker'), 'player'],
      [fixed('admin'), 'qa'],
    ]) {
      const response = await request({ email, role });
      expect(response.status, `${email} as ${role}`).toBe(409);
      expect(await response.json()).toMatchObject({ error: 'qa_email_not_fixed' });
    }
    expect((await request({ email: fixed('maintainer'), role: 'maintainer' })).status).toBe(400);
    expect((await request({ email: fixed('maker'), role: 'maker' }, {})).status).toBe(401);
    expect(emails()).toEqual([]);
    expect(deps.lines.filter((line) => line.event === 'qa-sign-in-refused')).toHaveLength(4);
  }, 60_000);

  it('never borrows a fixed address a person already holds', async () => {
    const { deps, request, emails } = await healthApp();
    deps.db
      .insert(schema.allowedUsers)
      .values({ email: fixed('admin'), role: 'admin', addedBy: 'u_owner', addedAt: '2026-01-01' })
      .run();
    const response = await request({ email: fixed('admin'), role: 'admin' });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'qa_email_in_use' });
    expect(emails()).toEqual([]);
  }, 60_000);

  it('reuses the fixed platform QA account with its existing read-only marker', async () => {
    const { app, deps, request, emails } = await healthApp();
    const email = fixed('qa');
    deps.db
      .insert(schema.allowedUsers)
      .values({ email, role: 'player', addedBy: 'qa-health', addedAt: '2026-01-01' })
      .run();
    deps.db.insert(schema.qaUsers).values({ email }).run();
    deps.db
      .insert(schema.user)
      .values({ id: 'u_qa', email, name: 'QA', emailVerified: true, createdAt: new Date(), updatedAt: new Date() })
      .run();

    const response = await request({ email, role: 'qa' });
    expect(response.status).toBe(200);
    const { cookie } = (await response.json()) as { cookie: { name: string; value: string } };
    const me = await app.request('/api/v1/me', { headers: { cookie: `${cookie.name}=${cookie.value}` } });
    expect(await me.json()).toMatchObject({ platformRole: 'qa', user: { id: 'u_qa', email } });
    expect(emails()).toEqual([email]);
  }, 60_000);

  it('retains a provisioned account if session minting fails so the next run can retry', async () => {
    const { deps, request, emails } = await healthApp();
    const context = await authContextFor(deps)!.auth.$context;
    const mint = vi.spyOn(context.internalAdapter, 'createSession').mockRejectedValueOnce(new Error('temporary'));
    expect((await request({ email: fixed('maker'), role: 'maker' })).status).toBe(500);
    expect((await request({ email: fixed('maker'), role: 'maker' })).status).toBe(200);
    expect(emails()).toEqual([fixed('maker')]);
    mint.mockRestore();
  }, 60_000);
});

describe('read-only health session', () => {
  it('lets the read-only QA session sign itself out and nothing else', async () => {
    const { app, deps, request } = await healthApp();
    const email = fixed('qa');
    deps.db
      .insert(schema.allowedUsers)
      .values({ email, role: 'player', addedBy: 'qa-health', addedAt: '2026-01-01' })
      .run();
    deps.db.insert(schema.qaUsers).values({ email }).run();
    const signIn = async () => {
      const response = await request({ email, role: 'qa' });
      const { cookie } = (await response.json()) as { cookie: { name: string; value: string } };
      return { cookie: `${cookie.name}=${cookie.value}`, origin: 'https://app.example.test' };
    };
    const [headers, other] = [await signIn(), await signIn()];
    const session = async (from: typeof headers) => (await app.request('/auth/get-session', { headers: from })).json();

    for (const [method, path] of [
      ['PUT', '/auth/sign-out'],
      ['DELETE', '/auth/sign-out'],
      ['POST', '/auth/sign-out/'],
      ['POST', '/auth/revoke-sessions'],
      ['POST', '/auth/revoke-other-sessions'],
      ['POST', '/auth/update-user'],
      ['POST', '/api/v1/games'],
    ] as const) {
      const response = await app.request(path, { method, headers });
      expect(response.status, `${method} ${path}`).toBe(403);
    }
    expect(await session(headers)).not.toBeNull();

    expect((await app.request('/auth/sign-out', { method: 'POST', headers })).status).toBe(200);
    expect(await session(headers)).toBeNull();
    expect(await session(other)).not.toBeNull();
  }, 60_000);
});
