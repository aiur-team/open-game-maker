import { schema } from '@ogm/db';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { hasNoLimit, hasNoLimitNow, requireDailyRoom } from '../src/game-conversation/limits.js';
import { GENERATION, beginTurn } from '../src/game-conversation/store.js';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from './helpers.js';

const owner = 'u_37910000-0000-4000-8000-000000000001';
const admin = 'u_37910000-0000-4000-8000-000000000002';
const maker = 'u_37910000-0000-4000-8000-000000000003';
const users: TestUser[] = [
  { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
  { kind: 'user', userId: admin, platformRole: 'admin', capability: 'creator', email: 'admin@example.test' },
  { kind: 'user', userId: maker, platformRole: 'none', capability: 'creator', email: 'maker@example.test' },
];
const start = Date.parse('2026-12-24T09:00:00.000Z');
const at = (seconds: number) => void vi.setSystemTime(start + seconds * 1000);
const picture = await sharp({ create: { width: 4, height: 3, channels: 3, background: 'red' } })
  .png()
  .toBuffer();

beforeEach(() => void vi.useFakeTimers({ now: start, toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

const gameOf = (userId: string) => userId.replace('u_', 'g_');

/** The instance's owner, an admin and a maker, each with a game of their own. */
async function setup() {
  const deps = makeDeps();
  const answer = vi.fn().mockResolvedValue({ reply: 'Hi.' });
  deps.gameConversation = { answer };
  Object.assign(deps.config, {
    gameConversationEnabled: true,
    gameConversationDailyTurns: 200,
    instanceOwnerId: owner,
  });
  for (const { userId } of users)
    deps.db
      .insert(schema.games)
      .values({
        id: gameOf(userId),
        ownerId: userId,
        title: 'Example',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-12-15T00:00:00Z',
      })
      .run();
  installUsers(deps, users);
  seedAccounts(deps, users);
  const { app } = await makeApp(deps);
  const path = (whose: string, what: string) => `/api/v1/games/${gameOf(whose)}/conversation/${what}?branch=main`;
  const send = (userId: string, requestId: string, attachments?: string[], headers = {}, whose = userId) =>
    app.request(path(whose, 'messages'), {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ requestId, message: `secret ${requestId}`, attachments }),
    });
  const upload = (userId: string, headers = {}) =>
    app.request(path(userId, 'uploads'), {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': 'image/png', ...headers },
      body: new Uint8Array(picture),
    });
  const mayEdit = (whose: string, email: string) =>
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: gameOf(whose), email, access: 'edit', updatedBy: whose, updatedAt: '2026-12-15T00:00:00Z' })
      .run();
  return { deps, answer, send, upload, mayEdit };
}

// Kevin on #3791, 2026-12-22: "message limit?  remove this limitation".
it.each([
  ['the instance’s owner', owner],
  ['an admin', admin],
])('sets %s no limit an hour and none a day, for messages and pictures', async (_name, userId) => {
  const { answer, send, upload } = await setup();
  for (let sent = 0; sent <= 200; sent += 1) {
    at(sent * 8);
    expect((await send(userId, `m${sent}`)).status, `message ${sent + 1}`).toBe(200);
    if (sent <= 20) expect((await upload(userId)).status, `picture ${sent + 1}`).toBe(201);
  }
  expect(answer).toHaveBeenCalledTimes(201);
});

it('keeps the limits of every other maker, in their own game too', async () => {
  const { deps, send, upload } = await setup();
  for (let sent = 0; sent < 60; sent += 1) expect((await send(maker, `m${sent}`)).status).toBe(200);
  for (let sent = 0; sent < 20; sent += 1) expect((await upload(maker)).status).toBe(201);
  const inAnHour = { resetsAt: new Date(start + 60 * 60_000).toISOString() };
  expect(await (await send(maker, 'm60')).json()).toEqual({ error: 'rate_limited', details: inAnHour });
  expect(await (await upload(maker)).json()).toEqual({ error: 'conversation_upload_limit', details: inAnHour });

  const thread = { gameId: gameOf(maker), userId: maker, scope: 'edit:main' };
  for (let sent = 60; sent < 200; sent += 1) beginTurn(deps.db, thread, `m${sent}`, 'earlier');
  deps.db
    .update(schema.gameConversationTurns)
    .set({ answerClaim: `${GENERATION} earlier` })
    .run();
  at(60 * 60);
  const inADay = { resetsAt: new Date(start + 24 * 60 * 60_000).toISOString() };
  expect(await (await send(maker, 'm200')).json()).toEqual({ error: 'conversation_daily_limit', details: inADay });
});

it.each([
  ['the instance’s owner', owner],
  ['an admin', admin],
])('sets %s none in somebody else’s game either, where they may write', async (_name, userId) => {
  const { deps, send, mayEdit } = await setup();
  deps.config.gameConversationDailyTurns = 60;
  mayEdit(maker, 'owner@example.test');
  for (let sent = 0; sent <= 60; sent += 1) {
    at(sent * 4);
    expect((await send(userId, `m${sent}`, undefined, {}, maker)).status, `message ${sent + 1}`).toBe(200);
  }
});

it('adds up what a maker sends in their own game and in others', async () => {
  const { send, mayEdit } = await setup();
  mayEdit(owner, 'maker@example.test');
  for (let sent = 0; sent < 60; sent += 1)
    expect((await send(maker, `m${sent}`, undefined, {}, sent % 2 ? maker : owner)).status).toBe(200);
  expect([(await send(maker, 'm60')).status, (await send(maker, 'm60', undefined, {}, owner)).status]).toEqual([
    429, 429,
  ]);
});

it('asks who somebody is, not whose game it is', async () => {
  const { deps } = await setup();
  const free = (userId: string, platformRole: 'none' | 'admin' | 'maintainer') =>
    hasNoLimit(deps, { userId, capability: 'creator', platformRole });
  // Admins and maintainers are the ones who may open /admin.
  expect([free(maker, 'admin'), free(maker, 'maintainer'), free(owner, 'none')]).toEqual([true, true, true]);
  expect(free(maker, 'none')).toBe(false);
  expect(users.map(({ userId }) => hasNoLimitNow(deps, userId))).toEqual([true, true, false]);
  delete deps.config.instanceOwnerId;
  expect(free(owner, 'none')).toBe(false);
});

it('stops a page that sends by itself until the minute is over', async () => {
  const { deps, send } = await setup();
  for (let sent = 0; sent < 20; sent += 1) expect((await send(owner, `m${sent}`)).status).toBe(200);
  at(30);
  const refused = await send(owner, 'm20');
  expect(refused.status).toBe(429);
  const details = { resetsAt: new Date(start + 60_000).toISOString() };
  expect(await refused.json()).toEqual({ error: 'rate_limited', details });
  // The chat gives the refused message back to its sender, so nothing of it is stored.
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toHaveLength(20);
  at(60);
  expect((await send(owner, 'm20')).status).toBe(200);
});

it('counts messages for that, and not the pictures in them', async () => {
  const { send, upload } = await setup();
  const add = async () => ((await (await upload(owner)).json()) as { id: string }).id;
  for (let sent = 0; sent < 20; sent += 1) {
    const pictures: string[] = [];
    while (sent < 3 && pictures.length < 8) pictures.push(await add());
    expect((await send(owner, `m${sent}`, pictures.length ? pictures : undefined)).status).toBe(200);
  }
  expect((await send(owner, 'm20')).status).toBe(429);
  expect((await upload(owner)).status).toBe(201);
});

// A page can also keep sending one message: before its answer, or after it, when its task could not be filed.
it('counts a message sent again as well', async () => {
  const { answer, send } = await setup();
  answer.mockRejectedValueOnce(new Error('every backend refused'));
  expect((await send(owner, 'again')).status).toBe(502);
  for (let sent = 1; sent < 20; sent += 1) expect((await send(owner, 'again')).status).toBe(200);
  expect((await send(owner, 'again')).status).toBe(429);
  expect(answer).toHaveBeenCalledTimes(2);
});

it.each([
  ['with a limit', maker, 60],
  ['without one', owner, 20],
])('counts nothing that is refused anyway, for somebody %s', async (_name, userId, tries) => {
  const { deps, send, upload } = await setup();
  const elsewhere = { origin: deps.config.gamesOrigin };
  for (let sent = 0; sent < tries; sent += 1) {
    expect((await send(userId, `m${sent}`, undefined, elsewhere)).status).toBe(403);
    expect((await upload(userId, elsewhere)).status).toBe(403);
  }
  expect(deps.db.select().from(schema.gameConversationUploads).all()).toEqual([]);
  expect([(await send(userId, 'mine')).status, (await upload(userId)).status]).toEqual([200, 201]);
});

it('tells the host once when somebody without a limit passes 500 answers in a day, and never what they wrote', async () => {
  const { deps, send } = await setup();
  const busy = () => deps.lines.filter(({ event }) => event === 'conversation_sender_busy');
  // One message whose answer keeps failing counts every time.
  const again = beginTurn(deps.db, { gameId: gameOf(owner), userId: owner, scope: 'edit:main' }, 'again', 'secret');
  for (let asked = 1; asked < 500; asked += 1) requireDailyRoom(deps, again, true);
  expect((await send(owner, 'm500')).status).toBe(200);
  expect(busy()).toEqual([]);
  expect([(await send(owner, 'm501')).status, (await send(owner, 'm502')).status]).toEqual([200, 200]);
  expect(busy()).toEqual([{ event: 'conversation_sender_busy', userId: owner, answersInADay: 500 }]);
  expect(JSON.stringify(deps.lines)).not.toContain('secret');
});
