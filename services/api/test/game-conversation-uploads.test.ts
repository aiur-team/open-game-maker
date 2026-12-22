import { schema } from '@ogm/db';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import type { GameConversationAdapter } from '../src/game-conversation/adapter.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const owner = 'u_52000000-0000-4000-8000-000000000001';
const member = 'u_52000000-0000-4000-8000-000000000002';
const gameId = 'g_52000000-0000-4000-8000-000000000003';
const base = `/api/v1/games/${gameId}/conversation`;
const messages = `${base}/messages?branch=main`;
const uploads = `${base}/uploads?branch=main`;
const proposal = {
  kind: 'feature',
  complexity: 1,
  plan: {
    title: 'Match the screenshot',
    summary: 'Make the title look like the attached screenshot.',
    scope: { included: ['title'], excluded: [] },
    tickets: [{ key: 'title', skills: [], dependsOn: [], acceptanceCriteria: ['The title matches.'] }],
  },
} as const;

async function setup(answer: GameConversationAdapter['answer']) {
  const deps = makeDeps();
  deps.gameConversation = { answer };
  deps.config.gameConversationEnabled = true;
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: owner,
      title: 'Example',
      slug: 'forest',
      githubOwner: 'example',
      githubRepo: 'forest',
      visibility: 'listed',
      repoVisibility: 'private',
      publishedReleaseId: 'release-1',
      createdAt: '2026-12-20T00:00:00.000Z',
    })
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId, email: 'member@example.test', access: 'edit', updatedBy: owner, updatedAt: '2026-12-20' })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
    { kind: 'user', userId: member, platformRole: 'none', capability: 'creator', email: 'member@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const upload = (userId: string, body: Uint8Array, type = 'image/png') =>
    app.request(uploads, {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': type, 'x-file-name': 'screenshot.png' },
      body,
    });
  const send = (body: unknown, userId = owner) =>
    app.request(messages, {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { app, deps, upload, send };
}

const screenshot = () =>
  sharp({ create: { width: 64, height: 40, channels: 3, background: { r: 200, g: 40, b: 40 } } })
    .png()
    .toBuffer();

it('shows the owner an attached screenshot after a reload, gives it to the agent and to the work it starts', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'On it: a red title like your screenshot.', proposal });
  const { app, deps, upload, send } = await setup(answer);
  const stored = await upload(owner, await screenshot());
  expect(stored.status).toBe(201);
  const attachment = await stored.json();
  expect(attachment).toMatchObject({ kind: 'image', name: 'screenshot.png', mime: 'image/webp' });

  const sent = await send({ requestId: 'r1', message: 'Make it look like this', attachments: [attachment.id] });
  expect(sent.status).toBe(200);
  const turn = await sent.json();
  expect(turn.jobId).toEqual(expect.any(String));
  const [call] = answer.mock.calls[0] as Parameters<GameConversationAdapter['answer']>;
  expect(call.images).toHaveLength(1);
  expect((await sharp(call.images![0]!.bytes).metadata()).format).toBe('webp');

  // History after a reload carries the thumbnail, and only the owner can open it.
  const history = await (await app.request(messages, { headers: asUser(owner) })).json();
  expect(history.messages).toMatchObject([
    { id: turn.id, attachments: [{ id: attachment.id, url: expect.any(String) }] },
  ]);
  const blob = new URL(history.messages[0].attachments[0].url).pathname;
  const cookie = { cookie: 'session=test' };
  expect((await app.request(blob, { headers: { ...asUser(owner), ...cookie } })).status).toBe(200);
  expect((await app.request(blob, { headers: { ...asUser(member), ...cookie } })).status).toBe(404);

  // The job has the image as the creator's message in its chat, once, even after a resend.
  await send({ requestId: 'r1', message: 'Make it look like this', attachments: [attachment.id] });
  const carried = deps.sqlite
    .prepare('SELECT job_id AS jobId, message_id AS messageId, name FROM build_chat_attachments')
    .all();
  expect(carried).toEqual([{ jobId: turn.jobId, messageId: `m_${turn.id}`, name: 'screenshot.png' }]);
  expect(deps.db.select().from(schema.jobs).all()).toHaveLength(1);
});

it('shows a picture only to the editor who sent it, and only while they may edit the game (#3791)', async () => {
  const { app, deps, upload, send } = await setup(vi.fn().mockResolvedValue({ reply: 'Nice picture.' }));
  const { id } = await (await upload(member, await screenshot())).json();
  expect((await send({ requestId: 'not-mine', message: 'Look', attachments: [id] })).status).toBe(422);
  const turn = await (await send({ requestId: 'mine', message: 'Look', attachments: [id] }, member)).json();
  const headers = (userId: string) => ({ ...asUser(userId), cookie: 'session=test' });
  const blob = new URL(turn.attachments[0].url).pathname;
  const open = async (userId: string) => (await app.request(blob, { headers: headers(userId) })).status;
  expect([await open(member), await open(owner)]).toEqual([200, 404]);
  deps.db.update(schema.gameAccess).set({ access: 'play' }).run();
  expect(await open(member)).toBe(404);
  expect((await upload(member, await screenshot())).status).toBe(403);
});

it('refuses files that are not images or not theirs', async () => {
  const answer = vi.fn().mockResolvedValue({ reply: 'Nice picture.' });
  const { deps, upload, send } = await setup(answer);
  expect((await upload(owner, new TextEncoder().encode('hello'), 'text/plain')).status).toBe(415);
  expect((await upload(owner, new TextEncoder().encode('not a png'))).status).toBe(422);

  const unknown = 'a_52000000-0000-4000-8000-000000000009';
  const refused = await send({ requestId: 'r2', message: 'Look', attachments: [unknown] });
  expect(refused.status).toBe(422);
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toEqual([]);

  // An image already sent with one message cannot be claimed by another.
  const { id } = await (await upload(owner, await screenshot())).json();
  expect((await send({ requestId: 'r3', message: '', attachments: [id] })).status).toBe(200);
  expect((await send({ requestId: 'r4', message: 'again', attachments: [id] })).status).toBe(422);
  expect(answer).toHaveBeenCalledOnce();
});
