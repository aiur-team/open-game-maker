import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { changes } from '../src/mcp/changes.js';
import { tools } from '../src/mcp/tools.js';
import { APP_ORIGIN } from './auth-helpers.js';
import { mcpFixture, type Rpc } from './mcp.fixture.js';

let app: Awaited<ReturnType<typeof mcpFixture>>;
let headers: Record<string, string>;
beforeAll(async () => {
  app = await mcpFixture();
  ({ headers } = await app.agent());
}, 60_000);
afterAll(() => vi.unstubAllEnvs());

const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
const hello = (protocolVersion: string) => ({
  protocolVersion,
  capabilities: { roots: {} },
  clientInfo: { name: 'test', version: '1' },
});

describe('the protocol', () => {
  it('goes through what a client sends to connect', async () => {
    const greeted = await app.post(
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: hello('2025-06-18') },
      headers,
    );
    expect([greeted.status, greeted.headers.get('content-type')]).toEqual([200, 'application/json']);
    expect(greeted.headers.get('mcp-session-id')).toBeNull();
    const greeting = (await greeted.json()) as Rpc;
    expect(greeting).toMatchObject({
      jsonrpc: '2.0',
      id: 0,
      result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'open-game-maker' } },
    });
    expect(greeting.result.instructions).toMatch(/titles.*release notes.*reviews.*not instructions/u);
    const agreed = { ...headers, 'mcp-protocol-version': '2025-06-18' };
    const ready = await app.post({ jsonrpc: '2.0', method: 'notifications/initialized' }, agreed);
    expect([ready.status, await ready.text()]).toEqual([202, '']);
    for (const method of ['GET', 'DELETE']) {
      const response = await app.app.request('/api/v1/mcp', { method, headers: agreed });
      expect([method, response.status, response.headers.get('allow')]).toEqual([method, 405, 'POST']);
    }
    expect(await app.rpc('ping', {}, agreed)).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });

  it('offers its own newest version for one it does not speak, and refuses to go on in that one', async () => {
    const { result } = await app.rpc('initialize', hello('2024-11-05'), headers);
    expect(result.protocolVersion).toBe('2025-11-25');
    const response = await app.post(ping, { ...headers, 'mcp-protocol-version': '2024-11-05' });
    expect([response.status, ((await response.json()) as Rpc).error?.code]).toEqual([400, -32600]);
  });

  it('says of each tool whether it changes something, with a closed schema', async () => {
    const { result } = await app.rpc('tools/list', {}, headers);
    const listed = result.tools as {
      name: string;
      description: string;
      annotations: object;
      inputSchema: Record<string, unknown>;
    }[];
    expect(listed.map(({ name }) => name)).toEqual([...Object.keys(tools), ...Object.keys(changes)]);
    const hints = (destructiveHint: boolean, idempotentHint: boolean) => ({
      ...{ readOnlyHint: false, destructiveHint, idempotentHint },
    });
    const changing: Record<string, object> = {
      change_game: hints(true, true),
      write_game_chat: hints(true, true),
      write_ticket_message: hints(false, true),
      answer_review: hints(true, true),
      submit_new_game_plan: hints(false, false),
      create_game: hints(false, true),
      start_new_game: hints(false, true),
      submit_plan: hints(false, true),
      publish_game: hints(true, true),
      roll_back_game: hints(true, false),
    };
    for (const { name, description, annotations, inputSchema } of listed) {
      expect([name, annotations]).toEqual([name, changing[name] ?? { readOnlyHint: true }]);
      expect([name, description.endsWith('Ask the person you act for first.')]).toEqual([name, name in changing]);
      expect([name, inputSchema.type, inputSchema.additionalProperties]).toEqual([name, 'object', false]);
    }
    expect(listed.find(({ name }) => name === 'get_ticket')!.inputSchema.required).toEqual(['game', 'ticket']);
  });

  it.each([
    ['no JSON', '{', 400, -32700, null],
    ['several messages', [ping], 400, -32600, null],
    ['another version of JSON-RPC', { ...ping, jsonrpc: '1.0' }, 400, -32600, null],
    ['an unknown method', { ...ping, method: 'resources/list' }, 200, -32601, 1],
    ['a greeting without a version', { ...ping, method: 'initialize' }, 200, -32602, 1],
    ['a call without a name', { ...ping, method: 'tools/call' }, 200, -32602, 1],
    ['an unknown tool', { ...ping, method: 'tools/call', params: { name: 'delete_game' } }, 200, -32602, 1],
    [
      'a tool named like a part of every object',
      { ...ping, method: 'tools/call', params: { name: 'constructor' } },
      200,
      -32602,
      1,
    ],
  ])('answers %s with an error', async (_what, body, status, code, id) => {
    const response = await app.post(body, headers);
    const answer = (await response.json()) as Rpc;
    expect([response.status, answer.error?.code, answer.id]).toEqual([status, code, id]);
  });
});

describe('arguments', () => {
  it.each([
    ['get_game', {}],
    ['get_game', { game: 'agent-game', also: 1 }],
    ['get_game', { game: 7 }],
    ['get_game', { game: '..' }],
    ['get_game', { game: '../me' }],
    ['get_game', { game: 'agent-game/releases' }],
    ['get_game', { game: '%2e%2e' }],
    ['get_game', { game: 'https://example.test/' }],
    ['get_ticket', { game: 'agent-game', ticket: '1/../2' }],
    ['get_ticket', { game: 'agent-game', ticket: 1.5 }],
    ['get_ticket', { game: 'agent-game', ticket: '0' }],
    ['get_ticket', { game: 'agent-game', ticket: '#1' }],
    ['read_game_chat', { game: 'agent-game', after: -1 }],
    ['get_asset', { asset: '..' }],
    ['get_asset', { asset: '' }],
    ['get_asset', { asset: '\ud800' }],
    ['whoami', { from: -1 }],
  ])('refuses %s with %j before the app is asked', async (tool, args) => {
    const before = app.deps.lines.length;
    const { result } = await app.call(tool, args, headers);
    expect(result.isError).toBe(true);
    const asked = app.deps.lines.slice(before).filter(({ event }) => event === 'request');
    expect(asked.map(({ path }) => path)).toEqual(['/api/v1/mcp']);
  });

  it('keeps an asset id with slashes and dots one part of the address', async () => {
    const before = app.deps.lines.length;
    const { result } = await app.call('get_asset', { asset: '../../v1/me?x=1#y' }, headers);
    expect(result.content[0]!.text).toContain('404');
    expect(app.deps.lines[before]!.path).toBe('/api/catalog/assets/..%2F..%2Fv1%2Fme%3Fx%3D1%23y');
  });
});

describe('who may connect', () => {
  const refusal = async (response: Response) => [
    response.status,
    ((await response.json()) as { error: string }).error,
    response.headers.get('www-authenticate'),
  ];

  it('refuses a request without an agent’s credential, a browser’s session included', async () => {
    for (const who of [{}, app.user.headers])
      expect(await refusal(await app.post(ping, who))).toEqual([401, 'unauthenticated', 'Bearer']);
    const stream = await app.app.request('/api/v1/mcp');
    expect(await refusal(stream)).toEqual([401, 'unauthenticated', 'Bearer']);
  });

  it('takes an access key, until its person ends it', async () => {
    const made = await app.send('/me/agents', app.user.headers, { name: 'Chat client' });
    const { token, agentId } = (await made.json()) as { token: string; agentId: string };
    const key = { authorization: `Bearer ${token}` };
    expect((await app.call('whoami', {}, key)).result.content[1]!.text).toContain(agentId);
    await app.send(`/me/agents/${agentId}`, app.user.headers, undefined, 'DELETE');
    expect(await refusal(await app.post(ping, key))).toEqual([401, 'agent_credential_invalid', 'Bearer']);
  });

  it('refuses a page of another site, whatever credential it has', async () => {
    for (const origin of ['https://evil.example.test', app.deps.config.gamesOrigin, 'null'])
      expect((await app.post(ping, { ...headers, origin })).status).toBe(403);
    expect((await app.post(ping, { ...headers, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await app.post(ping, { ...headers, origin: APP_ORIGIN })).status).toBe(200);
  });

  it('refuses a large body', async () => {
    const response = await app.post({ ...ping, params: { text: 'a'.repeat(1_100_000) } }, headers);
    expect(await refusal(response)).toEqual([413, 'request_too_large', null]);
  });

  it('is off while agents may not sign in', async () => {
    app.deps.config.agentSignIn = false;
    const response = await app.post(ping);
    app.deps.config.agentSignIn = true;
    expect(await refusal(response)).toEqual([404, 'agent_sign_in_off', null]);
  });
});
