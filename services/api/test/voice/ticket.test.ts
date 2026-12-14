import type { AiurClient } from '@ogm/aiur-client';
import type { VoiceTarget } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { listSince } from '../../src/build-chat/store.js';
import { buildBriefing } from '../../src/voice/briefing-push.js';
import { ticketSession } from '../../src/voice/ticket.js';
import { ids } from '../budget/fixture.js';
import { asUser, makeApp } from '../helpers.js';
import { worked } from './access-fixture.js';

const SECRET = 'voice-internal-secret-for-tests';
const defaults = { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'America/Los_Angeles' };
const target = { kind: 'ticket', game_id: 'core', daemon: 'pc', ticket: '7', creator_id: ids.creator } as const;
const key = 'ticket:core:pc:fixture/pc-core:7';

async function setup() {
  const deps = worked();
  Object.assign(deps.config, {
    instanceOwnerId: ids.creator,
    voiceInternalSecret: SECRET,
    voiceTokenSecret: 'ogm-test-secret-0123456789abcdef0123',
    voiceWsUrl: 'wss://voice.example.test/ws/voice',
  });
  const message = vi.fn().mockResolvedValue({ request_id: 'message-one' });
  const client = {
    message,
    issue: vi.fn().mockResolvedValue({ status: 'in-progress' }),
    ticketTranscript: vi.fn().mockResolvedValue({
      events: [
        { role: 'assistant', body: 'Blue is in.', turn_id: null },
        { role: 'user', body: 'Make it blue', turn_id: null },
      ],
      nextCursor: null,
    }),
  } as unknown as AiurClient;
  deps.registry.coreAiurClients = [{ id: 'pc', client, repo: { owner: 'fixture', name: 'pc-core' } }];
  deps.registry.trackerTickets = async () => ({
    stale: false,
    tickets: [
      {
        ticket: '7',
        title: 'Deep links',
        labels: [],
        closedAt: null,
        updatedAt: '2026-10-31T20:00:00.000Z',
        outcome: 'Open',
        url: 'https://example.test/7',
      },
    ],
  });
  const { app } = await makeApp(deps);
  const post = (path: string, body: unknown, headers: Record<string, string>) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const internal = (path: string, body: unknown) => post(path, body, { 'x-ogm-internal': SECRET });
  return { deps, message, post, internal };
}

describe("two-way voice with a core ticket's Conversation (#2275)", () => {
  it('mints a token only for the instance owner and a ticket the Conversation can reach', async () => {
    const { post } = await setup();
    expect((await post('/api/v1/voice/token', { target }, asUser(ids.creator))).status).toBe(200);
    expect(
      (await post('/api/v1/voice/token', { target: { ...target, ticket: '8' } }, asUser(ids.creator))).status,
    ).toBe(404);
    expect(
      (await post('/api/v1/voice/token', { target: { ...target, creator_id: ids.other } }, asUser(ids.other))).status,
    ).toBe(403);
  });

  it("checks a game's ticket as its Conversation does", async () => {
    const { post } = await setup();
    const game = { kind: 'ticket', game_id: ids.game, ticket: '7', creator_id: ids.creator };
    expect((await post('/api/v1/voice/token', { target: game }, asUser(ids.creator))).status).toBe(503);
    expect(
      (await post('/api/v1/voice/token', { target: { ...game, creator_id: ids.other } }, asUser(ids.other))).status,
    ).toBe(404);
  });

  it("sends a confirmed instruction to the ticket's worker once, as a sent Conversation message", async () => {
    const { deps, message, internal } = await setup();
    const instruct = (creator = ids.creator) =>
      internal('/internal/voice/instruct', {
        target: { ...target, creator_id: creator },
        text: 'Make the links blue',
        idempotency_key: 'voice-one',
        kind: 'instruct',
      });
    expect(await (await instruct()).json()).toMatchObject({ status: 'delivered' });
    expect(await (await instruct()).json()).toMatchObject({ status: 'delivered' });
    expect(message).toHaveBeenCalledTimes(1);
    expect(message).toHaveBeenCalledWith('7', 'Make the links blue', expect.any(String), expect.anything());
    expect(listSince(deps.sqlite, key, 0, 10)).toEqual([
      expect.objectContaining({ actor: 'creator', text: 'Make the links blue', mirrorState: 'sent' }),
    ]);
    expect((await instruct(ids.other)).status).toBe(403);
  });

  it('keeps no transcript of the call in the Conversation', async () => {
    const { deps, internal } = await setup();
    const response = await internal('/internal/voice/transcript', {
      target,
      conversation_id: 'conversation-one',
      turn_id: 'user-1',
      actor: 'creator',
      text: 'What is it doing?',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ inserted: false });
    expect(listSince(deps.sqlite, key, 0, 10)).toEqual([]);
  });

  it("briefs the voice agent with the ticket's state and its worker's latest replies", async () => {
    const { deps } = await setup();
    const briefing = await buildBriefing(
      {
        db: deps.db,
        defaults,
        instanceOwnerId: ids.creator,
        ticketSession: (ticket) => ticketSession(deps, ticket),
      },
      target as VoiceTarget,
    );
    expect(briefing).toMatchObject({
      target_key: 'ticket:core:pc:7',
      summary: 'Core ticket #7',
      current_task: 'in-progress',
      extra: expect.arrayContaining([{ title: 'Latest worker replies', text: 'Blue is in.' }]),
    });
  });
});
