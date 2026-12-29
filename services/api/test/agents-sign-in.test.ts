import {
  AgentListResponseSchema,
  AgentSelfResponseSchema,
  AgentSignInDetailsSchema,
  AgentSignInResponseSchema,
  AgentTokenResponseSchema,
} from '@ogm/contracts/agents';
import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { agentFixture, errorOf, EMAIL, GAME, OTHERS_GAME } from './agents.fixture.js';
import { APP_ORIGIN } from './auth-helpers.js';

afterEach(() => vi.useRealTimers());

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
function clock() {
  vi.useFakeTimers({ toFake: ['Date'] });
  return (ms: number) => vi.setSystemTime(Date.now() + ms);
}

describe('signing an agent in', () => {
  it('starts, waits for its person, and gives one credential', async () => {
    const { send, start, approve, poll, user } = await agentFixture();
    const started = AgentSignInResponseSchema.parse(await start());
    expect(started).toMatchObject({
      verificationUri: `${APP_ORIGIN}/connect/agent`,
      verificationUriComplete: `${APP_ORIGIN}/connect/agent?code=${started.userCode}`,
      expiresIn: 600,
      interval: 5,
    });
    expect(await errorOf(await poll(started.deviceCode))).toEqual([400, 'authorization_pending']);

    // The page reads the code the way a person types it.
    const shown = await send(`/agents/sign-ins/${started.userCode.replace('-', '').toLowerCase()}`, user.headers);
    expect(AgentSignInDetailsSchema.parse(await shown.json())).toMatchObject({
      userCode: started.userCode,
      clientName: 'Test agent',
      machineName: 'Test laptop',
    });
    expect((await approve(started.userCode)).status).toBe(204);

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5_000 });
    const response = await poll(started.deviceCode);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const token = AgentTokenResponseSchema.parse(await response.json());

    const self = await send('/me/agent', { authorization: `Bearer ${token.token}` });
    expect(AgentSelfResponseSchema.parse(await self.json())).toEqual({
      agentId: token.agentId,
      displayName: expect.any(String),
      role: 'maker',
      expiresAt: token.expiresAt,
      games: [{ id: GAME, slug: GAME, title: 'Own game', abilities: ['play', 'edit', 'publish'] }],
    });
  });

  it('gives nothing for a code that was used, refused, expired, answered, or never made', async () => {
    const { deps, send, start, approve, poll, user } = await agentFixture();
    const used = await start();
    await approve(used.userCode);
    expect((await poll(used.deviceCode)).status).toBe(200);
    expect(await errorOf(await poll(used.deviceCode))).toEqual([400, 'invalid_grant']);
    expect(deps.db.select().from(schema.agents).all()).toHaveLength(1);
    expect(await errorOf(await approve(used.userCode))).toEqual([404, 'agent_sign_in_not_found']);

    const refused = await start();
    expect((await send(`/agents/sign-ins/${refused.userCode}/refuse`, user.headers, {})).status).toBe(204);
    expect(await errorOf(await approve(refused.userCode))).toEqual([404, 'agent_sign_in_not_found']);
    expect(await errorOf(await poll(refused.deviceCode))).toEqual([400, 'access_denied']);

    expect(await errorOf(await poll('ogs1.unknown'))).toEqual([400, 'invalid_grant']);
    // The code that everybody may see is not the one that buys the credential.
    expect(await errorOf(await poll(used.userCode))).toEqual([400, 'invalid_grant']);

    const pass = clock();
    const late = await start();
    const approvedLate = await start();
    await approve(approvedLate.userCode);
    pass(11 * MINUTE);
    expect(await errorOf(await approve(late.userCode))).toEqual([404, 'agent_sign_in_not_found']);
    expect(await errorOf(await poll(late.deviceCode))).toEqual([400, 'expired_token']);
    expect(await errorOf(await poll(approvedLate.deviceCode))).toEqual([400, 'expired_token']);
  });
});

describe('the limits of signing in', () => {
  it('leaves the agent time to fetch what was approved in the last minute', async () => {
    const { start, approve, poll } = await agentFixture();
    const pass = clock();
    const { userCode, deviceCode } = await start();
    pass(9.9 * MINUTE);
    expect((await approve(userCode)).status).toBe(204);
    pass(MINUTE);
    expect((await poll(deviceCode)).status).toBe(200);
  });

  it('tells the approval page when the request started, not when the page was opened', async () => {
    const { start, send, user } = await agentFixture();
    const pass = clock();
    const createdAt = new Date().toISOString();
    const { userCode } = await start();
    pass(3 * MINUTE);
    const shown = await send(`/agents/sign-ins/${userCode}`, user.headers);
    expect(AgentSignInDetailsSchema.parse(await shown.json()).createdAt).toBe(createdAt);
  });

  it('slows an agent down that asks too often', async () => {
    const { start, poll } = await agentFixture();
    const pass = clock();
    const { deviceCode } = await start();
    expect(await errorOf(await poll(deviceCode))).toEqual([400, 'authorization_pending']);
    pass(1_000);
    expect(await errorOf(await poll(deviceCode))).toEqual([400, 'slow_down']);
    pass(5_000);
    expect(await errorOf(await poll(deviceCode))).toEqual([400, 'authorization_pending']);
  });

  it.each([
    ['a right-to-left override', 'Claude\u202Etxt'],
    ['a new line', 'Claude\nApprove this'],
    ['a zero-width character', 'Cla\u200Bude'],
    ['a line separator', 'Claude\u2028Approve'],
    ['nothing', '  '],
    ['a long text', 'a'.repeat(61)],
  ])('refuses a name with %s', async (_what, clientName) => {
    const { send } = await agentFixture();
    const body = { clientName, machineName: 'Laptop' };
    expect((await send('/agents/sign-ins', {}, body)).status).toBe(400);
    const machine = { clientName: 'Agent', machineName: clientName };
    expect((await send('/agents/sign-ins', {}, machine)).status).toBe(400);
  });

  it('limits how many sign-ins one address starts', async () => {
    const { send, start } = await agentFixture();
    for (let count = 0; count < 30; count += 1) await start();
    const body = { clientName: 'Agent', machineName: 'Laptop' };
    expect(await errorOf(await send('/agents/sign-ins', {}, body))).toEqual([429, 'rate_limited']);
  });

  it('keeps the code out of the request log', async () => {
    const { deps, start, send, user } = await agentFixture();
    const { userCode } = await start();
    await send(`/agents/sign-ins/${userCode}`, user.headers);
    await send(`/agents/sign-ins/${userCode}/refuse`, user.headers, {});
    expect(JSON.stringify(deps.lines)).toContain('/api/v1/agents/sign-ins/:token/refuse');
    expect(JSON.stringify(deps.lines)).not.toContain(userCode);
  });
});

describe('who may approve', () => {
  it('needs a sign-in within the last ten minutes, which an old session or its renewal is not', async () => {
    const { mail, app, deps, start, approve, user } = await agentFixture();
    const pass = clock();
    pass(11 * MINUTE);
    const { userCode } = await start();
    expect(await errorOf(await approve(userCode))).toEqual([401, 'fresh_sign_in_required']);
    pass(2 * DAY);
    await app.request('/api/v1/me', { headers: user.headers });
    const again = await start();
    expect(await errorOf(await approve(again.userCode))).toEqual([401, 'fresh_sign_in_required']);

    // The confirmation inside the page keeps the session and proves the user again.
    const confirm = { ...user.headers, 'x-ogm-expected-user-id': user.id };
    const json = { ...confirm, 'content-type': 'application/json' };
    await app.request('/auth/sign-in/magic-link', { method: 'POST', headers: json, body: `{"email":"${EMAIL}"}` });
    const otp = /\b\d{6}\b/u.exec(mail().at(-1)!.text)![0];
    const confirmed = await app.request('/auth/sign-in/email-otp', {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ email: EMAIL, otp }),
    });
    expect(confirmed.status).toBe(200);
    expect((await approve(again.userCode)).status).toBe(204);
    expect(deps.db.select().from(schema.agentSignIns).all().at(-1)!.userId).toBe(user.id);
  });

  it('refuses a visitor, a QA account, another site, a game page and an agent', async () => {
    const { deps, start, approve, send, user, other, agent } = await agentFixture();
    const { userCode } = await start();
    expect((await approve(userCode, {})).status).toBe(401);
    expect((await send(`/agents/sign-ins/${userCode}`)).status).toBe(401);
    for (const origin of ['https://evil.example.test', deps.config.gamesOrigin])
      for (const site of ['cross-site', 'same-site']) {
        const headers = { ...user.headers, origin, 'sec-fetch-site': site };
        expect((await approve(userCode, headers)).status).toBe(403);
        expect((await send(`/agents/sign-ins/${userCode}/refuse`, headers, {})).status).toBe(403);
      }
    const { headers } = await agent();
    expect(await errorOf(await approve(userCode, headers))).toEqual([403, 'agent_route_closed']);
    deps.db.insert(schema.qaUsers).values({ email: other.email }).run();
    expect(await errorOf(await approve(userCode, other.headers))).toEqual([403, 'qa_read_only']);
    expect((await approve(userCode)).status).toBe(204);
  });

  it('stops somebody who guesses codes, the right one included', async () => {
    const { start, send, other } = await agentFixture();
    const { userCode } = await start();
    for (let guess = 0; guess < 10; guess += 1)
      expect(await errorOf(await send('/agents/sign-ins/BBBB-BBBB', other.headers))).toEqual([
        404,
        'agent_sign_in_not_found',
      ]);
    expect((await send(`/agents/sign-ins/${userCode}`, other.headers)).status).toBe(429);
  });
});

describe('a signed-in agent', () => {
  it('lasts 30 days after its last use, and each use renews it', async () => {
    const { agent, send } = await agentFixture();
    const pass = clock();
    const { headers } = await agent();
    pass(29 * DAY);
    expect((await send('/me/agent', headers)).status).toBe(200);
    pass(29 * DAY);
    expect((await send('/me/agent', headers)).status).toBe(200);
    pass(30 * DAY + MINUTE);
    expect(await errorOf(await send('/me/agent', headers))).toEqual([401, 'agent_credential_invalid']);
  });

  it('is listed for its owner alone, who ends it', async () => {
    const { agent, send, user, other } = await agentFixture();
    const { headers, agentId, token } = await agent();
    const list = AgentListResponseSchema.parse(await (await send('/me/agents', user.headers)).json());
    expect(list.agents).toMatchObject([{ agentId, clientName: 'Test agent', machineName: 'Test laptop' }]);
    expect(JSON.stringify(list)).not.toContain(token);
    expect(await (await send('/me/agents', other.headers)).json()).toEqual({ agents: [] });
    expect((await send(`/me/agents/${agentId}`, other.headers, undefined, 'DELETE')).status).toBe(404);
    expect((await send('/me/agent', headers)).status).toBe(200);

    expect((await send(`/me/agents/${agentId}`, user.headers, undefined, 'DELETE')).status).toBe(204);
    expect(await errorOf(await send('/me/agent', headers))).toEqual([401, 'agent_credential_invalid']);
    expect(await (await send('/me/agents', user.headers)).json()).toEqual({ agents: [] });
    // Repeating it is safe: it retries the eviction from open rooms.
    expect((await send(`/me/agents/${agentId}`, user.headers, undefined, 'DELETE')).status).toBe(204);
    // Its owner stays signed in.
    expect((await send('/me', user.headers)).status).toBe(200);
  });

  it('ends itself, and only itself', async () => {
    const { agent, send, user } = await agentFixture();
    const first = await agent();
    const second = await agent();
    expect((await send('/me/agent', first.headers, undefined, 'DELETE')).status).toBe(204);
    expect((await send('/me/agent', first.headers)).status).toBe(401);
    expect((await send('/me/agent', second.headers)).status).toBe(200);
    expect((await send('/me/agent', user.headers)).status).toBe(404);
    expect((await send('/me/agent', user.headers, undefined, 'DELETE')).status).toBe(404);
  });

  it('never falls back to a cookie, and its session token gives no more than the agent', async () => {
    const { agent, deps, send, user } = await agentFixture();
    const { token, agentId, headers } = await agent();
    const wrong = { ...user.headers, authorization: `Bearer ${token.slice(0, -4)}AAAA` };
    expect(await errorOf(await send('/me', wrong))).toEqual([401, 'agent_credential_invalid']);
    const both = await send('/me/agents', { ...user.headers, ...headers });
    expect(await errorOf(both)).toEqual([403, 'agent_route_closed']);

    const agentRow = deps.db.select().from(schema.agents).get()!;
    expect(JSON.stringify(agentRow)).not.toContain(token);
    const session = deps.db.select().from(schema.session).all();
    const raw = { authorization: `Bearer ${session.find(({ id }) => id === agentRow.sessionId)!.token}` };
    expect(await (await send('/me/agent', raw)).json()).toMatchObject({ agentId });
    expect(await errorOf(await send('/me/agents', raw))).toEqual([403, 'agent_route_closed']);
  });

  it('is refused while the setting is off, and then nothing of the sign-in answers', async () => {
    const { agent, deps, send, user } = await agentFixture();
    const { headers } = await agent();
    deps.config.agentSignIn = undefined;
    expect(await errorOf(await send('/me', headers))).toEqual([401, 'agent_credential_invalid']);
    const agentRow = deps.db.select().from(schema.agents).get()!;
    const session = deps.db.select().from(schema.session).all();
    const raw = session.find(({ id }) => id === agentRow.sessionId)!.token;
    expect((await send('/me', { authorization: `Bearer ${raw}` })).status).toBe(401);
    const body = { clientName: 'Agent', machineName: 'Laptop' };
    expect(await errorOf(await send('/agents/sign-ins', {}, body))).toEqual([404, 'agent_sign_in_off']);
    expect((await send('/agents/token', {}, { deviceCode: 'x' })).status).toBe(404);
    expect((await send('/agents/sign-ins/BBBB-BBBB', user.headers)).status).toBe(404);
    expect(await errorOf(await send('/me/agents', user.headers))).toEqual([404, 'agent_sign_in_off']);
    expect((await send('/me', user.headers)).status).toBe(200);
  });

  it('follows its owner: a lowered role and a removed account apply at once', async () => {
    const { agent, deps, role, send, other } = await agentFixture();
    role(EMAIL, 'admin');
    const { headers } = await agent();
    const self = async () => AgentSelfResponseSchema.parse(await (await send('/me/agent', headers)).json());
    expect(await self()).toMatchObject({ role: 'admin' });
    expect((await self()).games.map(({ id }) => id).sort()).toEqual([GAME, OTHERS_GAME]);
    expect((await send('/admin/users', headers)).status).toBe(200);

    role(EMAIL, 'maker');
    expect(await self()).toMatchObject({
      role: 'maker',
      games: [{ id: GAME, abilities: ['play', 'edit', 'publish'] }],
    });
    expect(await errorOf(await send('/admin/users', headers))).toEqual([403, 'admin_required']);
    role(EMAIL, 'player');
    expect(await self()).toMatchObject({ role: 'player', games: [{ id: GAME, abilities: ['play'] }] });

    const theirs = await agent(other);
    deps.db.delete(schema.allowedUsers).run();
    expect(await errorOf(await send('/me', headers))).toEqual([401, 'agent_credential_invalid']);
    expect(await errorOf(await send('/me', theirs.headers))).toEqual([401, 'agent_credential_invalid']);
  });
});
