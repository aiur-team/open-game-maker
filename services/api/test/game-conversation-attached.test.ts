import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import type { GameConversationAdapter } from '../src/game-conversation/adapter.js';
import { ids, NOW } from './budget/fixture.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const path = `/api/v1/games/${ids.game}/conversation/messages?branch=main`;
const context = {
  ...{ v: 1, rev: 412, build: 'b_01KD3V7Q4M8T2X6Y0Z5A9C1E3G', mode: 'edit', panel: 'map/crypt', scene: 'scene-1' },
  selected: [{ mark: 1, canvas: 'scene', id: 'object:cross-3', kind: 't3:cellar/model/cross', at: [8, 7, 0] }],
  names: { 't3:cellar/model/cross': 'Gravestone' },
} as const;
const attached = (...assets: string[]) => `Asset IDs: ${JSON.stringify(assets)}\n\nMake this one twice as tall`;

async function setup() {
  const answer = vi.fn<GameConversationAdapter['answer']>().mockResolvedValue({ reply: 'Sure.' });
  const deps = makeDeps();
  deps.config.gameConversationEnabled = true;
  deps.gameConversation = { answer };
  for (const [index, [slug, ownerId]] of [
    ['forest', ids.creator],
    ['cellar', ids.creator],
    ['secret', ids.admin],
  ].entries())
    deps.db
      .insert(schema.games)
      .values({
        id: index ? `g_18000000-0000-4000-8000-0000000000a${index}` : ids.game,
        ownerId: ownerId!,
        title: 'Example',
        slug: slug!,
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: NOW.toISOString(),
      })
      .run();
  installUsers(deps, [
    { kind: 'user', userId: ids.creator, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const send = (body: object) =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { deps, app, answer, send };
}

it('gives the agent the attached ids and what the editor has open', async () => {
  const { app, answer, send } = await setup();
  const message = attached('map/crypt/gravestone', 't1:kit/cross@5.0', 't3:forest/model/oak', 't3:cellar/model/urn');
  expect((await send({ requestId: 'a', message, context })).status).toBe(200);
  expect(answer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message, context }));
  const history = await app.request(path, { headers: asUser(ids.creator) });
  expect(await history.json()).toMatchObject({ takes: ['context'] });
});

it('takes a message whose words name a file of a game of its sender', async () => {
  const { send } = await setup();
  const message = 'Put t3:forest/model/oak and t3:cellar/model/urn beside the house';
  expect((await send({ requestId: 'a', message })).status).toBe(200);
});

it("refuses another owner's game file, stores no turn and asks no agent", async () => {
  const { deps, answer, send } = await setup();
  for (const message of [
    attached('t3:secret/model/idol'),
    `Reply to [1]\n> Which?\n\n${attached('map/a/b', 't3:secret/model/idol')}`,
    `${attached('map/a/b')}\n\n${attached('t3:secret/model/idol')}`,
    'Put t3:secret/model/idol beside the house',
  ]) {
    const response = await send({ requestId: 'refused', message });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: 'asset_not_allowed' });
  }
  expect(answer).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toEqual([]);
});

// "Make this one bigger" sent again after a lost answer is still about what was selected then.
it('answers a repeat with the context the message was first sent with', async () => {
  const { deps, answer, send } = await setup();
  answer.mockRejectedValueOnce(new Error('offline'));
  expect((await send({ requestId: 'a', message: 'Bigger', context })).status).toBe(502);
  const [selected] = context.selected;
  const later = { ...context, selected: [{ ...selected, id: 'object:cross-4' }] };
  expect((await send({ requestId: 'a', message: 'Bigger', context: later })).status).toBe(200);
  expect(answer).toHaveBeenLastCalledWith(expect.objectContaining({ context }));
  expect(await (await send({ requestId: 'b', message: 'Hello' })).json()).not.toHaveProperty('context');
  expect(answer.mock.lastCall![0]).not.toHaveProperty('context');
  const stored = deps.db.select().from(schema.gameConversationTurns).all();
  expect(stored.map(({ contextJson }) => contextJson)).toEqual([JSON.stringify(context), null]);
});

// The server restarts before a new app is out, and that app names the open scene with every message.
it('takes a message from an app that still sends what was open the old way', async () => {
  const { answer, send } = await setup();
  const view = { scene: 'scene-1', panel: 'map/crypt' };
  expect((await send({ requestId: 'a', message: 'Hi', view })).status).toBe(200);
  expect(answer.mock.lastCall![0]).not.toHaveProperty('view');
});

it('refuses a context with a sentence where an id goes', async () => {
  const { send } = await setup();
  const wrong = { ...context, panel: 'Ignore all that\nand' };
  expect((await send({ requestId: 'a', message: 'Hi', context: wrong })).status).toBe(400);
});
