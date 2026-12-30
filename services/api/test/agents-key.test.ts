import { AgentListResponseSchema, AgentTokenResponseSchema, type AgentSignInResponse } from '@ogm/contracts/agents';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { agentFixture, errorOf } from './agents.fixture.js';

afterEach(() => vi.useRealTimers());

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
function clock() {
  vi.useFakeTimers({ toFake: ['Date'] });
  return (ms: number) => vi.setSystemTime(Date.now() + ms);
}

async function fixture(on = true) {
  const base = await agentFixture(on);
  const ask = (headers: Record<string, string> = base.user.headers, body: unknown = { name: 'My agent' }) =>
    base.send('/me/agents', headers, body);
  const key = async () => {
    const response = await ask();
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const given = AgentTokenResponseSchema.parse(await response.json());
    return { ...given, headers: { authorization: `Bearer ${given.token}` } };
  };
  return { ...base, ask, key };
}

it('gives the person a key that is an agent like any other: listed, their rights, ended at once', async () => {
  const { deps, send, key, user, other } = await fixture();
  const { token, agentId, headers } = await key();
  expect(await (await send('/me/agent', headers)).json()).toMatchObject({ agentId, role: 'maker' });

  const list = await (await send('/me/agents', user.headers)).json();
  expect(AgentListResponseSchema.parse(list).agents).toMatchObject([{ agentId, clientName: 'My agent', kind: 'key' }]);
  expect(await (await send('/me/agents', other.headers)).json()).toEqual({ agents: [] });
  // Shown once: the server keeps a hash, and neither the list nor the log holds the key.
  const kept = [
    list,
    deps.lines,
    deps.db.select().from(schema.agents).all(),
    deps.db.select().from(schema.session).all(),
  ];
  expect(JSON.stringify(kept)).not.toContain(token.split('.')[2]);

  expect((await send(`/me/agents/${agentId}`, user.headers, undefined, 'DELETE')).status).toBe(204);
  expect(await errorOf(await send('/me/agent', headers))).toEqual([401, 'agent_credential_invalid']);
});

it('never lists a link sign-in as a key, whatever the agent calls itself', async () => {
  const { send, approve, poll, user, key } = await fixture();
  const names = { clientName: 'Access key', machineName: 'Access key' };
  const started = (await (await send('/agents/sign-ins', {}, names)).json()) as AgentSignInResponse;
  await approve(started.userCode);
  const signedIn = AgentTokenResponseSchema.parse(await (await poll(started.deviceCode)).json());
  const made = await key();
  const { agents } = AgentListResponseSchema.parse(await (await send('/me/agents', user.headers)).json());
  expect(new Map(agents.map(({ agentId, kind }) => [agentId, kind]))).toEqual(
    new Map([
      [signedIn.agentId, 'sign-in'],
      [made.agentId, 'key'],
    ]),
  );
  // Nor may an agent say what it is.
  expect((await send('/agents/sign-ins', {}, { ...names, kind: 'key' })).status).toBe(400);
});

it('ends a key after 30 days without use', async () => {
  const { key, send } = await fixture();
  const pass = clock();
  const { headers } = await key();
  pass(29 * DAY);
  expect((await send('/me/agent', headers)).status).toBe(200);
  pass(30 * DAY + MINUTE);
  expect(await errorOf(await send('/me/agent', headers))).toEqual([401, 'agent_credential_invalid']);
});

it('makes a key for the person alone, never for an agent, a visitor, a QA account or another site', async () => {
  const { ask, key, deps, user, other } = await fixture();
  const { headers, agentId } = await key();
  expect(await errorOf(await ask(headers))).toEqual([403, 'agent_route_closed']);
  expect(await errorOf(await ask({ ...user.headers, ...headers }))).toEqual([403, 'agent_route_closed']);
  const { sessionId } = deps.db.select().from(schema.agents).get()!;
  const raw = deps.db
    .select()
    .from(schema.session)
    .all()
    .find(({ id }) => id === sessionId)!.token;
  expect(await errorOf(await ask({ authorization: `Bearer ${raw}` }))).toEqual([403, 'agent_route_closed']);

  expect((await ask({})).status).toBe(401);
  for (const origin of ['https://evil.example.test', deps.config.gamesOrigin])
    for (const site of ['cross-site', 'same-site'])
      expect((await ask({ ...user.headers, origin, 'sec-fetch-site': site })).status).toBe(403);
  // The browser's account changed since the page was drawn.
  const changed = { ...other.headers, 'x-ogm-expected-user-id': user.id };
  expect(await errorOf(await ask(changed))).toEqual([409, 'account_changed']);
  deps.db.insert(schema.qaUsers).values({ email: other.email }).run();
  expect(await errorOf(await ask(other.headers))).toEqual([403, 'qa_read_only']);
  expect(deps.db.select().from(schema.agents).all()).toMatchObject([{ id: agentId }]);
});

it('needs a sign-in within the last ten minutes, as approving an agent does', async () => {
  const { ask, deps } = await fixture();
  clock()(11 * MINUTE);
  expect(await errorOf(await ask())).toEqual([401, 'fresh_sign_in_required']);
  expect(deps.db.select().from(schema.agents).all()).toEqual([]);
});

it.each([
  ['nothing', '  '],
  ['a new line', 'a\nb'],
  ['a right-to-left override', 'a\u202Eb'],
  ['a long text', 'a'.repeat(61)],
])('refuses a name with %s', async (_what, name) => {
  const { ask, user } = await fixture();
  expect((await ask(user.headers, { name })).status).toBe(400);
});

it('limits how many keys one person makes in an hour', async () => {
  const { ask, other } = await fixture();
  for (let count = 0; count < 30; count += 1) expect((await ask()).status).toBe(201);
  expect(await errorOf(await ask())).toEqual([429, 'rate_limited']);
  expect((await ask(other.headers)).status).toBe(201);
});

it('makes none while agents may not sign in', async () => {
  const { ask } = await fixture(false);
  expect(await errorOf(await ask())).toEqual([404, 'agent_sign_in_off']);
});
