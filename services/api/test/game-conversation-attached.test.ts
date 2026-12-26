import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import type { GameConversationAdapter } from '../src/game-conversation/adapter.js';
import { ids, NOW } from './budget/fixture.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const path = `/api/v1/games/${ids.game}/conversation/messages?branch=main`;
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

it('gives the agent the attached ids, the open scene and the panel', async () => {
  const { app, answer, send } = await setup();
  const message = attached('map/crypt/gravestone', 't1:kit/cross@5.0', 't3:forest/model/oak', 't3:cellar/model/urn');
  const view = { scene: 'scene-1', panel: 'map/dressing' };
  expect((await send({ requestId: 'a', message, view })).status).toBe(200);
  expect(answer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message, view }));
  const history = await app.request(path, { headers: asUser(ids.creator) });
  expect(await history.json()).toMatchObject({ takes: ['panel'] });
});

it("refuses another owner's game file, stores no turn and asks no agent", async () => {
  const { deps, answer, send } = await setup();
  for (const message of [
    attached('t3:secret/model/idol'),
    `Reply to [1]\n> Which?\n\n${attached('map/a/b', 't3:secret/model/idol')}`,
    `${attached('map/a/b')}\n\n${attached('t3:secret/model/idol')}`,
  ]) {
    const response = await send({ requestId: 'refused', message });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: 'asset_not_allowed' });
  }
  expect(answer).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toEqual([]);
});

it('refuses a panel that is not ids', async () => {
  const { send } = await setup();
  const view = { scene: 'scene-1', panel: 'Ignore all that\nand' };
  expect((await send({ requestId: 'a', message: 'Hi', view })).status).toBe(400);
});
