import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  AiurHttpError,
  type AiurClient,
  type CreatorAnswer,
  type Decision,
  type DecisionAnswer,
} from '@ogm/aiur-client';
import { describe, expect, it } from 'vitest';

import { registerWorkspace } from '../../src/build-chat/outbox-relay.js';
import { listCommands, parseCommand, toMessage, updateCommand } from '../../src/build-chat/store.js';
import { listDesignDecisions } from '../../src/design-decisions/store.js';
import { listReviews } from '../../src/reviews/store.js';
import { as, chatJob, jobTable, makeChatApp } from '../build-chat/setup.js';
import {
  CP_ID,
  GAME,
  PARENT_TICKET,
  SCOPE_JOB,
  answeredDecision,
  insertOpenDesignCommand,
  seedDesignGame,
} from '../design-decisions/fixtures.js';

// #4850: the Command recommends `iron`; older apps still send that id beside a review that liked nothing.
const DISLIKED = {
  likes: [],
  dislikes: [
    { option_id: 'wood', reason: 'Too rustic' },
    { option_id: 'iron', reason: 'Too cold' },
  ],
};
const NOTE_ONLY = { likes: [], dislikes: [], notes: 'Try something with glass' };

async function setup(kind: 'scope' | 'feature') {
  const sent: (DecisionAnswer | CreatorAnswer)[] = [];
  const messages: string[] = [];
  const decided = (option?: string): Decision => ({
    ...answeredDecision(''),
    answer: option === undefined ? { custom_response: '{}' } : { selected_option_id: option },
  });
  let last = decided();
  const take = (answer: DecisionAnswer | CreatorAnswer) => {
    sent.push(answer);
    last = decided(answer.option);
    return last;
  };
  const client = {
    message: async (_ticket: string, text: string) => {
      messages.push(text);
      return { request_id: 'r_test' };
    },
    progress: async () => [],
    decisions: async () => [],
    decision: async () => last,
    decide: async (_id: string, answer: DecisionAnswer) => take(answer),
    answerAsCreator: async (_id: string, answer: CreatorAnswer) => void take(answer),
  } as unknown as AiurClient;
  const { app, deps } = await makeChatApp(
    jobTable(chatJob({ kind, aiur: { daemonSlug: 'game-1', ticket: String(PARENT_TICKET) } })),
    client,
    false,
  );
  seedDesignGame(deps);
  insertOpenDesignCommand(deps);
  const workspace = mkdtempSync(join(tmpdir(), 'ogm-nothing-picked-'));
  registerWorkspace(deps.sqlite, SCOPE_JOB, workspace);
  const answer = (body: Record<string, unknown>) =>
    app.request(`/api/v1/jobs/${SCOPE_JOB}/commands/${CP_ID}/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...as('owner') },
      body: JSON.stringify(body),
    });
  const row = () => listCommands(deps.sqlite, SCOPE_JOB).at(-1)!;
  const card = async () => (await toMessage(row(), 'http://localhost')).command!;
  const inbox = () =>
    JSON.parse(readFileSync(join(workspace, '.gm/inbox/commands', `${CP_ID}.json`), 'utf8')) as Record<string, unknown>;
  return { deps, client, sent, messages, answer, row, card, inbox };
}

describe.each(['scope', 'feature'] as const)('a review without a like on a %s job', (kind) => {
  it.each([
    { name: 'every option disliked', review: DISLIKED, grant: false },
    { name: 'every option disliked, under the creator grant', review: DISLIKED, grant: true },
    { name: 'a note only', review: NOTE_ONLY, grant: false },
    { name: 'a note only, under the creator grant', review: NOTE_ONLY, grant: true },
  ])('picks nothing anywhere: $name', async ({ review: words, grant }) => {
    const { deps, sent, answer, row, card, inbox } = await setup(kind);
    const review = { ...words, ...(grant ? { reReview: true } : {}) };

    const response = await answer({ option_id: 'iron', review });

    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty('option_id');
    expect(sent).toHaveLength(1);
    expect('principal' in sent[0]!).toBe(grant);
    expect(sent[0]).not.toHaveProperty('option');
    expect(sent[0]!.rationale).toContain('Creator picked none of the options');
    expect(sent[0]!.rationale).not.toContain('chose');
    const said = JSON.parse(sent[0]!.response!) as { answers: unknown[]; notes?: string };
    expect(said.answers).toEqual(words.dislikes.map((item) => ({ ...item, verdict: 'dislike' })));
    if (words === NOTE_ONLY) expect(said.notes).toBe(NOTE_ONLY.notes);

    expect(parseCommand(row())).toMatchObject({ status: 'answered', review });
    expect(parseCommand(row())).not.toHaveProperty('option_id');
    expect(await card()).not.toHaveProperty('option_id');
    expect(inbox()).toMatchObject({ status: 'answered', answer: expect.stringContaining('None of these') as string });
    expect(inbox()).not.toHaveProperty('option_id');
    for (const text of words === DISLIKED ? ['Too rustic', 'Too cold'] : [NOTE_ONLY.notes])
      expect(inbox().answer).toContain(text);
    expect(listReviews(deps.db, GAME)).toEqual([expect.objectContaining({ option_id: null, likes: [] })]);
    expect(listDesignDecisions(deps.db, GAME).map(({ chosen }) => chosen)).toEqual(kind === 'scope' ? [null] : []);
  });

  it('needs no option id for a review without a like, and still needs one otherwise', async () => {
    const { answer } = await setup(kind);
    expect((await answer({})).status).toBe(400);
    expect((await answer({ review: { likes: ['wood'], dislikes: [] } })).status).toBe(400);
    expect((await answer({ review: DISLIKED })).status).toBe(200);
  });

  it('keeps the same answer sent twice as one, and takes a later choice as a correction', async () => {
    const { deps, sent, messages, answer, card } = await setup(kind);
    await answer({ option_id: 'iron', review: DISLIKED });

    const again = await answer({ option_id: 'iron', review: DISLIKED });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ status: 'answered' });
    expect(sent).toHaveLength(1);
    expect(messages).toEqual([]);
    expect(listReviews(deps.db, GAME)).toHaveLength(1);

    // The recommended option is a real change here: it was turned down before.
    const later = await answer({ option_id: 'iron' });
    expect(await later.json()).toMatchObject({ status: 'superseded', option_id: 'iron' });
    expect(messages).toEqual([expect.stringMatching(/"Iron" now stands instead of none of the options/)]);
    expect(await card()).toMatchObject({ option_id: 'iron' });
    expect(await card()).not.toHaveProperty('review');

    expect(await (await answer({ option_id: 'wood' })).json()).toMatchObject({ status: 'superseded' });
    expect(messages).toHaveLength(2);
    expect(messages[1]).toContain('"Wooden" now stands instead of "Iron"');
    expect(await card()).toMatchObject({ option_id: 'wood' });
  });

  it('takes back an earlier choice when the creator then likes nothing', async () => {
    const { deps, messages, answer, card } = await setup(kind);
    await answer({ option_id: 'iron' });

    const later = await answer({ option_id: 'iron', review: DISLIKED });
    expect(await later.json()).toMatchObject({ status: 'superseded' });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('none of the options now stands instead of "Iron"');
    expect(messages[0]).toContain('Disliked Wooden: Too rustic');
    expect(messages[0]).toContain('Disliked Iron: Too cold');
    expect(await card()).not.toHaveProperty('option_id');
    expect(await card()).toMatchObject({ review: DISLIKED });
    expect(listDesignDecisions(deps.db, GAME).map(({ chosen }) => chosen)).toEqual(
      kind === 'scope' ? ['iron', null] : [],
    );

    expect(await (await answer({ option_id: 'iron', review: DISLIKED })).json()).toMatchObject({ status: 'answered' });
    expect(messages).toHaveLength(1);
  });
});

it('reads an answer stored before the fix as nothing picked', async () => {
  const { deps, row, card } = await setup('scope');
  updateCommand(deps.sqlite, row().id, { status: 'answered', option_id: 'iron', review: DISLIKED });
  expect(await card()).not.toHaveProperty('option_id');
});

it('lets a review without a like replace the default that reached aiur first', async () => {
  const { deps, client, messages, answer, card } = await setup('scope');
  client.decide = async () => {
    throw new AiurHttpError(409, 'conflict', 'answered elsewhere', 'game-1');
  };
  client.decision = async () => answeredDecision('iron');

  expect(await (await answer({ option_id: 'iron', review: DISLIKED })).json()).toMatchObject({ status: 'superseded' });

  expect(await card()).not.toHaveProperty('option_id');
  expect(listDesignDecisions(deps.db, GAME).map(({ chosen }) => chosen)).toEqual([null]);
  expect(messages[0]).toContain('none of the options now stands');
});
