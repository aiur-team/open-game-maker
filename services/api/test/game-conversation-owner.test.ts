import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const owner = 'u_53000000-0000-4000-8000-000000000001';
const member = 'u_53000000-0000-4000-8000-000000000002';
const admin = 'u_53000000-0000-4000-8000-000000000003';
const player = 'u_53000000-0000-4000-8000-000000000004';
const gameId = 'g_53000000-0000-4000-8000-000000000005';
const playPath = `/api/v1/games/${gameId}/conversation/messages`;
const editPath = `${playPath}?branch=main`;

async function setup() {
  const answer = vi.fn().mockResolvedValue({ reply: 'Hello!' });
  const deps = makeDeps();
  deps.gameConversation = { answer };
  deps.config.gameConversationEnabled = true;
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: owner,
      title: 'Example',
      visibility: 'listed',
      repoVisibility: 'private',
      publishedReleaseId: 'release-1',
      createdAt: '2026-12-19T00:00:00.000Z',
    })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
    { kind: 'user', userId: member, platformRole: 'none', capability: 'creator', email: 'member@example.test' },
    { kind: 'user', userId: admin, platformRole: 'admin', capability: 'creator', email: 'admin@example.test' },
    { kind: 'user', userId: player, platformRole: 'none', capability: 'player', email: 'player@example.test' },
  ]);
  const at = new Date();
  deps.db
    .insert(schema.user)
    .values({ id: member, email: 'member@example.test', name: 'M', emailVerified: true, createdAt: at, updatedAt: at })
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId, email: 'member@example.test', access: 'edit', updatedBy: owner, updatedAt: '2026-12-19' })
    .run();
  const { app } = await makeApp(deps);
  const send = (url: string, userId: string) =>
    app.request(url, {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: `from-${userId.slice(-1)}`, message: 'Hi' }),
    });
  return { deps, answer, send };
}

// Chat replies cost model tokens, so only the game's owner and administrators get one. Turning the chats on for the
// New Game talk step must not also answer every editor and player on the same API.
it('answers editor and play chat for the owner and administrators only', async () => {
  const { deps, answer, send } = await setup();
  for (const [url, userId] of [
    [editPath, member],
    [playPath, member],
    [playPath, player],
  ] as const) {
    const refused = await send(url, userId);
    expect(refused.status, `${userId} on ${url}`).toBe(403);
    expect(await refused.json(), `${userId} on ${url}`).toMatchObject({ error: 'conversation_owner_only' });
  }
  expect(answer).not.toHaveBeenCalled();
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toEqual([]);

  expect(await (await send(editPath, owner)).json()).toMatchObject({ reply: 'Hello!' });
  expect(await (await send(playPath, owner)).json()).toMatchObject({ reply: 'Hello!' });
  expect(await (await send(editPath, admin)).json()).toMatchObject({ reply: 'Hello!' });
  expect(await (await send(playPath, admin)).json()).toMatchObject({ reply: 'Hello!' });
  expect(answer).toHaveBeenCalledTimes(4);
});

// Ownership can change while the model answers; the reply must not reach someone who is no longer the owner.
it('keeps the reply from a caller who stopped owning the game during the provider call', async () => {
  const { deps, answer, send } = await setup();
  let finish!: (value: { reply: string }) => void;
  answer.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const pending = send(playPath, owner);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  deps.sqlite.prepare('UPDATE games SET owner_id = ? WHERE id = ?').run(member, gameId);
  finish({ reply: 'Private reply' });
  expect((await pending).status).toBe(403);
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toMatchObject([{ reply: null }]);
});
