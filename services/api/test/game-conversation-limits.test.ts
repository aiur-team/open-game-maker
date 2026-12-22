import { schema } from '@ogm/db';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { HttpError } from '../src/app/errors.js';
import { hasNoLimit, requireDailyRoom, requireRate } from '../src/game-conversation/limits.js';
import { GENERATION, beginTurn } from '../src/game-conversation/store.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const [owner, maker] = ['u_37910000-0000-4000-8000-000000000001', 'u_37910000-0000-4000-8000-000000000002'];
const [theirs, own] = ['g_37910000-0000-4000-8000-000000000003', 'g_37910000-0000-4000-8000-000000000004'];
const start = Date.parse('2026-12-24T09:00:00.000Z');
const at = (seconds: number) => void vi.setSystemTime(start + seconds * 1000);
const picture = await sharp({ create: { width: 4, height: 3, channels: 3, background: 'red' } })
  .png()
  .toBuffer();

beforeEach(() => void vi.useFakeTimers({ now: start, toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

/** One game of `owner`'s and one of `maker`'s; the owner writes to the agent of their own. */
async function setup() {
  const deps = makeDeps();
  deps.config.gameConversationEnabled = true;
  deps.config.gameConversationDailyTurns = 200;
  const answer = vi.fn().mockResolvedValue({ reply: 'Hi.' });
  deps.gameConversation = { answer };
  const game = {
    title: 'Example',
    visibility: 'private',
    repoVisibility: 'private',
    createdAt: '2026-12-15T00:00:00Z',
  };
  deps.db
    .insert(schema.games)
    .values([
      { ...game, id: theirs, ownerId: owner },
      { ...game, id: own, ownerId: maker },
    ] as (typeof schema.games.$inferInsert)[])
    .run();
  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const path = `/api/v1/games/${theirs}/conversation/messages?branch=main`;
  const send = (requestId: string) =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(owner), 'content-type': 'application/json' },
      body: JSON.stringify({ requestId, message: `secret ${requestId}` }),
    });
  const upload = () =>
    app.request(path.replace('messages', 'uploads'), {
      method: 'POST',
      headers: { ...asUser(owner), 'content-type': 'image/png' },
      body: new Uint8Array(picture),
    });
  /** Turns the agent has answered, as if they were sent now. */
  const answered = (gameId: string, userId: string, count: number, scope = 'edit:main') => {
    const thread = { gameId, userId, scope };
    for (let turn = 0; turn < count; turn += 1) beginTurn(deps.db, thread, `earlier-${turn}`, 'earlier');
    deps.db
      .update(schema.gameConversationTurns)
      .set({ answerClaim: `${GENERATION} earlier` })
      .run();
  };
  return { deps, answer, send, upload, answered };
}

const refusal = (act: () => void) => {
  try {
    act();
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, code: error.code, details: error.details };
    throw error;
  }
  return undefined;
};

// Kevin on #3791, 2026-12-22: "message limit?  remove this limitation".
it('sets the owner of a game no limit an hour and none a day, for messages and pictures', async () => {
  const { answer, send, upload } = await setup();
  for (let sent = 0; sent <= 200; sent += 1) {
    at(sent * 8);
    expect((await send(`m${sent}`)).status, `message ${sent + 1}`).toBe(200);
    if (sent <= 20) expect((await upload()).status, `picture ${sent + 1}`).toBe(201);
  }
  expect(answer).toHaveBeenCalledTimes(201);
});

it('sets admins no limit either, and everybody else one outside their own games', () => {
  const person = (platformRole: 'none' | 'admin' | 'maintainer') =>
    ({ userId: maker, capability: 'creator', platformRole }) as const;
  const free = (['none', 'admin', 'maintainer'] as const).map((role) => hasNoLimit({ ownerId: owner }, person(role)));
  expect(free).toEqual([false, true, true]);
  expect(hasNoLimit({ ownerId: maker }, person('none'))).toBe(true);
});

it('stops a page that sends by itself until the minute is over', async () => {
  const { deps, send, upload } = await setup();
  for (let sent = 0; sent < 10; sent += 1) expect((await send(`m${sent}`)).status).toBe(200);
  // Pictures count too, even if no message ever comes with them.
  for (let sent = 0; sent < 10; sent += 1) expect((await upload()).status).toBe(201);
  at(30);
  const details = { resetsAt: new Date(start + 60_000).toISOString() };
  for (const refused of [await send('m10'), await upload()]) {
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: 'rate_limited', details });
  }
  // The chat gives the refused message back to its sender, so nothing of it is stored.
  expect(deps.db.select().from(schema.gameConversationTurns).all()).toHaveLength(10);
  expect(deps.db.select().from(schema.gameConversationUploads).all()).toHaveLength(10);
  at(60);
  expect([(await send('m10')).status, (await upload()).status]).toEqual([200, 201]);
});

it('counts a message sent again only when the agent is asked again', async () => {
  const { answer, send } = await setup();
  for (let sent = 0; sent < 25; sent += 1) expect((await send('answered')).status).toBe(200);
  expect(answer).toHaveBeenCalledTimes(1);
  // A page that keeps sending a message whose answer fails.
  answer.mockRejectedValue(new Error('every backend refused'));
  for (let sent = 1; sent < 20; sent += 1) expect((await send('failing')).status).toBe(502);
  expect((await send('failing')).status).toBe(429);
  expect(answer).toHaveBeenCalledTimes(20);
  expect((await send('answered')).status).toBe(200);
  at(60);
  answer.mockResolvedValue({ reply: 'Yes.' });
  expect((await send('failing')).status).toBe(200);
});

it.each([
  ['messages', 60, 'rate_limited'],
  ['pictures', 20, 'conversation_upload_limit'],
] as const)('keeps the limit of %s an hour for everybody else: %i', async (name, limit, code) => {
  const { deps } = await setup();
  const send = () => refusal(() => requireRate(deps, name, maker));
  for (let sent = 0; sent < limit; sent += 1) expect(send()).toBeUndefined();
  at(20 * 60);
  const details = { resetsAt: new Date(start + 60 * 60_000).toISOString() };
  expect(send()).toEqual({ status: 429, code, details });
  at(60 * 60);
  expect(send()).toBeUndefined();
});

it('keeps 200 answers a day for everybody else, without the ones in their own games', async () => {
  const { deps, answered } = await setup();
  const next = () => beginTurn(deps.db, { gameId: theirs, userId: maker, scope: 'edit:main' }, 'next', 'one more');
  answered(own, maker, 200);
  expect(refusal(() => requireDailyRoom(deps, next(), false))).toBeUndefined();
  answered(theirs, maker, 199, 'edit:other');
  at(60);
  expect(refusal(() => requireDailyRoom(deps, next(), false))).toBeUndefined();
  answered(theirs, maker, 1, 'play:release');
  // A turn whose answer failed counts too: it may have cost as much. Room comes back a day after the first one.
  const details = { resetsAt: new Date(start + 24 * 60 * 60_000).toISOString() };
  const refused = { status: 429, code: 'conversation_daily_limit', details };
  expect(refusal(() => requireDailyRoom(deps, next(), false))).toEqual(refused);
  at(24 * 60 * 60 + 1);
  expect(refusal(() => requireDailyRoom(deps, next(), false))).toBeUndefined();
});

it('tells the host once when somebody without a limit passes 500 answers in a day, and never what they wrote', async () => {
  const { deps, send, answered } = await setup();
  const busy = () => deps.lines.filter(({ event }) => event === 'conversation_sender_busy');
  answered(theirs, owner, 499);
  expect((await send('m500')).status).toBe(200);
  expect(busy()).toEqual([]);
  expect([(await send('m501')).status, (await send('m502')).status]).toEqual([200, 200]);
  expect(busy()).toEqual([{ event: 'conversation_sender_busy', userId: owner, answersInADay: 500 }]);
  expect(JSON.stringify(deps.lines)).not.toContain('secret');
});
