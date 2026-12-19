import { readFileSync } from 'node:fs';

import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';
import { createChatJobDirectory } from '../../src/build-chat/job-directory.js';
import { listSince } from '../../src/build-chat/store.js';
import type { DraftConversation, DraftReply } from '../../src/new-game/draft-conversation.js';
import { DRAFT_LIMIT_TEXT } from '../../src/new-game/draft-turns.js';
import { gameDrafts } from '../../src/new-game/drafts.js';

// The New Game talk step with aiur off (#3435): the draft is a conversation this API answers, never a ticket.
const user = {
  kind: 'user' as const,
  userId: 'u_draft-owner',
  platformRole: 'none' as const,
  capability: 'creator' as const,
  email: 'owner@example.test',
};
const choices = {
  genre: 'platformer',
  vibe: 'cozy',
  family: 'chunky-low-poly',
  world: 'floating islands',
  players: 'single',
  pov: 'isometric',
};
const agreedBody = JSON.parse(
  readFileSync(new URL('../../../../packages/contracts/fixtures/scope/agreed.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;
// The server owns the draft's id and revision; the model writes the rest.
delete agreedBody.session_id;
delete agreedBody.revision;
const headers = asUser(user.userId);

async function setup(replies: DraftReply[] = []) {
  const deps = makeDeps();
  installUsers(deps, [user]);
  deps.registry.chatJobs = createChatJobDirectory(deps.db);
  const answer = vi.fn<DraftConversation['answer']>(async () => replies.shift() ?? { reply: 'Tell me more.' });
  deps.draftConversation = { answer };
  const close = vi.fn().mockResolvedValue(undefined);
  deps.registry.draftScopeAssistant = { close, transcript: vi.fn().mockResolvedValue([]) };
  const { app } = await makeApp(deps);
  const start = async () => {
    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    expect(response.status).toBe(201);
    return (await response.json()) as { draftId: string; jobId: string };
  };
  const say = (jobId: string, text: string) =>
    app.request(`/api/v1/jobs/${encodeURIComponent(jobId)}/chat`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  const agentTexts = (jobId: string) =>
    listSince(deps.sqlite, jobId, 0)
      .filter((row) => row.actor === 'agent')
      .map((row) => row.text);
  return { deps, app, answer, close, start, say, agentTexts };
}

describe('ticketless New Game drafts', () => {
  it('opens the talk step with a greeting and no ticket, games row or daemon', async () => {
    const { deps, answer, start, agentTexts } = await setup([{ reply: 'Hi! What game do you imagine?' }]);
    const { draftId, jobId } = await start();

    expect(jobId).toBe(`draft:${draftId}`);
    await vi.waitFor(() => expect(agentTexts(jobId)).toEqual(['Hi! What game do you imagine?']));
    expect(answer).toHaveBeenCalledWith(expect.objectContaining({ choices, turns: [] }));
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'open', ticketRepo: null, ticketNumber: null });
    expect(deps.db.select().from(schema.games).all()).toEqual([]);
    expect(deps.db.select().from(schema.gameDaemons).all()).toEqual([]);
  });

  it('answers a typed message and agrees the scope from the final turn, surviving a reload', async () => {
    const { deps, app, answer, start, say, agentTexts } = await setup([
      { reply: 'Hi! What game do you imagine?' },
      { reply: 'Here is the plan; building it now.', scope: agreedBody as DraftReply['scope'] },
    ]);
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));

    expect((await say(jobId, 'A bakery on floating islands. Go ahead.')).status).toBe(201);
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));

    expect(answer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        turns: [
          { who: 'assistant', text: 'Hi! What game do you imagine?' },
          { who: 'creator', text: 'A bakery on floating islands. Go ahead.' },
        ],
      }),
    );
    expect(listSince(deps.sqlite, jobId, 0).find((row) => row.actor === 'creator')).toMatchObject({
      mirrorState: 'sent',
      aiurTicket: null,
    });
    // Reload: the page re-reads the draft and the chat history; both come from this API alone.
    for (let reload = 0; reload < 2; reload += 1) {
      const session = await app.request(`/api/v1/game-drafts/${draftId}`, { headers });
      expect(await session.json()).toMatchObject({
        status: 'agreed',
        revision: 1,
        scope: { session_id: draftId, revision: 1, title: agreedBody.title },
      });
      const history = await app.request(`/api/v1/jobs/${encodeURIComponent(jobId)}/chat/messages`, { headers });
      expect(((await history.json()) as { messages: { actor: string }[] }).messages.map((m) => m.actor)).toEqual([
        'agent',
        'creator',
        'agent',
      ]);
    }
  });

  it('keeps the agreed scope: a message after agreement starts no model turn', async () => {
    const { deps, answer, start, say, agentTexts } = await setup([
      { reply: 'Agreed.', scope: agreedBody as DraftReply['scope'] },
    ]);
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(gameDrafts.get(deps.db, draftId)?.status).toBe('agreed'));

    await say(jobId, 'Actually make it a racing game.');
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(answer).toHaveBeenCalledTimes(1);
    expect(agentTexts(jobId)).toEqual(['Agreed.']);
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'agreed', revision: 1 });
  });
});

describe('ticketless New Game draft fences and cleanup', () => {
  it('stops answering once the draft reservation is used up', async () => {
    const { deps, answer, start, say, agentTexts } = await setup();
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    deps.db.update(schema.draftBudget).set({ capMicroUsd: 150_000 }).run();

    await say(jobId, 'Add a dragon.');
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));

    expect(agentTexts(jobId)[1]).toBe(DRAFT_LIMIT_TEXT);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(gameDrafts.get(deps.db, draftId)?.status).toBe('open');
  });

  it('turns a failed model call into a plain apology instead of a stuck chat', async () => {
    const { answer, start, agentTexts } = await setup();
    answer.mockRejectedValueOnce(new Error('backend down'));
    const { jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    expect(agentTexts(jobId)[0]).toMatch(/^Sorry/u);
  });

  it('abandons a ticketless draft without any ticket to close', async () => {
    const { deps, app, close, start, agentTexts } = await setup();
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));

    const response = await app.request(`/api/v1/game-drafts/${draftId}/abandon`, { method: 'POST', headers });

    expect(response.status).toBe(204);
    expect(close).not.toHaveBeenCalled();
    expect(gameDrafts.get(deps.db, draftId)).toBeNull();
    expect(listSince(deps.sqlite, jobId, 0)).toEqual([]);
    expect(deps.db.select().from(schema.draftBudget).get()?.settledAt).not.toBeNull();
  });

  it('refuses to start a draft when no conversation backend is configured', async () => {
    const { deps, app } = await setup();
    delete deps.draftConversation;
    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ choices }),
    });
    expect(response.status).toBe(503);
    expect(deps.db.select().from(schema.draftBudget).all()).toEqual([]);
  });
});
