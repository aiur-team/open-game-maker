import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { listCommands, listSince } from '../../src/build-chat/store.js';
import { stopTarget } from '../../src/costs/controls.js';
import type { DraftReply } from '../../src/new-game/draft-conversation.js';
import { DRAFT_LIMIT_TEXT, DRAFT_PAUSED_TEXT, DRAFT_TURN_MAX_MICRO_USD } from '../../src/new-game/draft-budget.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { agreedBody, choices, headers, setup } from './ticketless-setup.js';

// The New Game talk step with aiur off (#3435): the draft is a conversation this API answers, never a ticket.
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

  it('answers a typed game idea and prepares the scope without explicit agreement, surviving a reload', async () => {
    const { deps, app, answer, start, say, agentTexts } = await setup([
      { reply: 'Hi! What game do you imagine?' },
      { reply: 'That is enough for a plan.', scope: agreedBody as DraftReply['scope'] },
    ]);
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));

    expect((await say(jobId, 'A bakery on floating islands.')).status).toBe(201);
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));

    expect(answer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        turns: [
          { who: 'assistant', text: 'Hi! What game do you imagine?' },
          { who: 'creator', text: 'A bakery on floating islands.' },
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

  it('prepares a plan from the opening choices and revises it until Finish', async () => {
    const scope = agreedBody as DraftReply['scope'];
    const { deps, start, say, agentTexts } = await setup([
      { reply: 'These choices give us enough to make a plan.', scope },
      { reply: 'What do you race?' },
      { reply: 'Cloud racers it is.', scope: { ...scope!, title: 'Racing' } },
    ]);
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'agreed', revision: 1 });
    await say(jobId, 'Actually make it a racing game.');
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'open', scope: null });

    await say(jobId, 'Cloud racers.');
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(3));

    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'agreed', revision: 2 });
    expect(JSON.parse(gameDrafts.get(deps.db, draftId)!.scope!)).toMatchObject({ title: 'Racing' });
  });
});

it('persists the agent’s short answer choices with the text question, and accepts the chosen label as chat', async () => {
  const reply = 'Should the bakery defend against goblins in real time or turns?';
  const options = ['Real-time', 'Turn-based', 'You pick'];
  const { deps, app, answer, start, say, agentTexts } = await setup([
    { reply, options },
    { reply: 'Tell me what the village looks like.' },
  ]);
  const { jobId } = await start();
  await vi.waitFor(() => expect(agentTexts(jobId)).toEqual([reply]));
  const read = async () =>
    (await app.request(`/api/v1/jobs/${encodeURIComponent(jobId)}/chat/messages`, { headers })).json();
  expect(await read()).toMatchObject({
    messages: [
      {
        kind: 'text',
        text: reply,
        command: {
          decision_id: '',
          question: reply,
          options: options.map((label, i) => ({ id: String(i + 1), label })),
        },
      },
    ],
  });
  expect(listCommands(deps.sqlite, jobId)).toEqual([]);
  expect((await say(jobId, 'Real-time')).status).toBe(201);
  await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));
  expect(answer.mock.calls[1]![0].turns.at(-1)).toEqual({ who: 'creator', text: 'Real-time' });
  const history = (await read()) as { messages: { command?: unknown }[] };
  expect(history.messages[2]?.command).toBeUndefined();
});

describe('ticketless New Game draft fences and cleanup', () => {
  it('stops answering once the draft reservation is used up', async () => {
    const { deps, answer, start, say, agentTexts } = await setup();
    answer.mockImplementationOnce(async ({ charge }) => {
      charge(10_000);
      return { reply: 'Ready to make the plan.', scope: agreedBody as DraftReply['scope'] };
    });
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    expect(gameDrafts.get(deps.db, draftId)?.status).toBe('agreed');
    deps.db.update(schema.draftBudget).set({ capMicroUsd: 150_000 }).run();

    await say(jobId, 'Add a dragon.');
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));

    expect(agentTexts(jobId)[1]).toBe(DRAFT_LIMIT_TEXT);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'open', scope: null });
  });

  it.each([
    { name: 'no reported cost', costs: [], expected: DRAFT_TURN_MAX_MICRO_USD },
    {
      name: 'a measured attempt followed by an unknown retry',
      costs: [{ microUsd: 10_000 }, { microUsd: 4_000, unknown: true as const }],
      expected: DRAFT_TURN_MAX_MICRO_USD,
    },
    { name: 'a measured cost', costs: [{ microUsd: 10_000 }], expected: 10_000 },
  ])('charges a failed turn with $name and replies with an apology', async ({ costs, expected }) => {
    const { deps, answer, start, agentTexts } = await setup();
    answer.mockImplementationOnce(async ({ charge }) => {
      for (const { microUsd, unknown } of costs) charge(microUsd, unknown);
      throw new Error('backend down');
    });
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    expect(agentTexts(jobId)[0]).toMatch(/^Sorry/u);
    expect(deps.db.select().from(schema.draftTurnCharges).all()).toMatchObject([{ draftId, costMicroUsd: expected }]);
  });

  it('turns a failed model call into a plain apology and withdraws the previous plan', async () => {
    const { deps, answer, start, say, agentTexts } = await setup([
      { reply: 'The plan is ready.', scope: agreedBody as DraftReply['scope'] },
    ]);
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    answer.mockRejectedValueOnce(new Error('backend down'));
    await say(jobId, 'Change the goal.');
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));
    expect(agentTexts(jobId)[1]).toMatch(/^Sorry/u);
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'open', scope: null });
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

describe('New Game draft creation preferences', () => {
  it('persists chosen font and asset preferences for the private designer', async () => {
    const { app, deps, answer, agentTexts } = await setup();
    const form = {
      ...choices,
      fonts: { gameText: { assetId: 'font:nunito', family: 'Nunito', bold: false, italic: false } },
      assetPreferences: [
        { id: 'category:props', name: 'Props', review: 'want', categoryPath: ['visual', 'props'] },
        { id: 'track:waltz', name: 'Waltz', note: 'Only in menus' },
      ],
    };
    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ choices: form }),
    });
    expect(response.status).toBe(201);
    const { draftId, jobId } = (await response.json()) as { draftId: string; jobId: string };
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    expect(answer).toHaveBeenCalledWith(expect.objectContaining({ choices: form }));
    expect(JSON.parse(gameDrafts.get(deps.db, draftId)!.choices)).toEqual(form);
  });

  it('rejects an oversized draft body before creating a draft or launching a model turn', async () => {
    const { app, deps, answer } = await setup();
    const response = await app.request('/api/v1/game-drafts', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        choices: { ...choices, assetPreferences: [{ id: 'track:waltz', name: 'Waltz', note: 'x'.repeat(1_110_000) }] },
      }),
    });
    expect(response.status).toBe(413);
    expect(deps.db.select().from(schema.gameDrafts).all()).toEqual([]);
    expect(answer).not.toHaveBeenCalled();
  });
});

it('answers a new game idea without a model while an admin has stopped the agents (#3721)', async () => {
  const { deps, answer, start, say, agentTexts } = await setup([{ reply: 'Hi!' }, { reply: 'More?' }]);
  const { jobId } = await start();
  await vi.waitFor(() => expect(agentTexts(jobId)).toEqual(['Hi!']));
  stopTarget(deps.db, 'agents', { userId: 'u-admin' }, new Date());
  expect((await say(jobId, 'A bakery.')).status).toBe(201);
  await vi.waitFor(() => expect(agentTexts(jobId)).toEqual(['Hi!', DRAFT_PAUSED_TEXT]));
  expect(answer).toHaveBeenCalledOnce();
});
