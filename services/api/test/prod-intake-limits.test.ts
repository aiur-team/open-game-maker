import { schema } from '@ogm/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import {
  INTAKE_BYTES_PER_ACCOUNT,
  INTAKE_BYTES_TOTAL,
  LOAD_TIMES_PER_MINUTE,
  PLAY_BATCHES_PER_MINUTE,
} from '../src/prod-intake/limits.js';
import { asUser } from './helpers.js';
import { ids, reportsApp } from './reports-helpers.js';

// #3738: size and rate limits for the production intake.
const play = (over: Record<string, unknown> = {}) => ({
  ts: '2026-12-24T09:00:00.000Z',
  branchId: 'branch_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  env: 'published',
  sessionId: 's1',
  name: 'session_start',
  ...over,
});
const load = {
  ts: '2026-12-24T09:00:00.000Z',
  gameId: ids.game,
  actor: 'human',
  activity: 'playtesting',
  boundary: 'point',
  source: 'editor',
  meta: {},
};

async function world() {
  const { deps } = await reportsApp();
  const app = createApp(deps);
  await scanRoutes(app, { deps, role: 'prod' });
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(ids.player), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const sendPlay = (events: unknown[]) => post(`/api/v1/games/${ids.game}/play-events`, { events });
  const sendLoad = (extra: Record<string, unknown> = {}) =>
    post('/api/v1/analytics/events', { events: [load], ...extra });
  const waiting = (userId: string, bytes: number) =>
    deps.db
      .insert(schema.prodIntake)
      .values({ id: userId, kind: 'client', userId, receivedAt: new Date().toISOString(), body: '[]', bytes })
      .run();
  const rows = () => deps.db.select().from(schema.prodIntake).all().length;
  return { sendPlay, sendLoad, waiting, rows };
}

// Events that are more than a week old are left out, so the clock stands where these events are.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(load.ts) }));
afterEach(() => {
  vi.useRealTimers();
});

describe('limits of the production intake', () => {
  it('takes what the app sends at its largest', async () => {
    const { sendPlay } = await world();
    const label = 'é'.repeat(64);
    const event = play({ name: 'attempt_end', scope: label, marker: label, outcome: 'complete' });
    const answer = await sendPlay(Array.from({ length: 65 }, () => event));
    expect(await answer.json()).toMatchObject({ accepted: 65, rejected: 0 });
  });

  it('refuses a body that is too large', async () => {
    const { sendPlay, sendLoad, rows } = await world();
    expect((await sendPlay([play({ filler: 'x'.repeat(130 * 1024) })])).status).toBe(413);
    expect((await sendLoad({ events: [{ ...load, filler: 'x'.repeat(70 * 1024) }] })).status).toBe(413);
    expect(rows()).toBe(0);
  });

  it.each(['sessionId', 'scope', 'marker'])('rejects an event whose %s is too long', async (field) => {
    const { sendPlay } = await world();
    const answer = await sendPlay([play({ [field]: 'x'.repeat(129) })]);
    expect(await answer.json()).toMatchObject({ accepted: 0, reasons: [{ reason: 'text_too_long' }] });
  });

  it('counts play batches per account and game, whatever their session', async () => {
    const { sendPlay } = await world();
    for (let i = 0; i < PLAY_BATCHES_PER_MINUTE; i += 1)
      expect((await sendPlay([play({ sessionId: `s${i}` })])).status).toBe(202);
    expect((await sendPlay([play({ sessionId: 'fresh' })])).status).toBe(429);
  });

  it('refuses many sessions in one request', async () => {
    const { sendPlay } = await world();
    expect((await sendPlay([1, 2, 3, 4, 5].map((i) => play({ sessionId: `s${i}` })))).status).toBe(429);
  });

  it('limits load times per account', async () => {
    const { sendLoad } = await world();
    for (let i = 0; i < LOAD_TIMES_PER_MINUTE; i += 1) expect((await sendLoad()).status).toBe(202);
    expect((await sendLoad()).status).toBe(429);
  });

  it.each([
    ['one account', ids.player, INTAKE_BYTES_PER_ACCOUNT],
    ['all accounts', ids.owner, INTAKE_BYTES_TOTAL],
  ])('takes no more once what waits for %s is full', async (_name, userId, bytes) => {
    const { sendPlay, sendLoad, waiting, rows } = await world();
    waiting(userId, bytes);
    expect((await sendPlay([play()])).status).toBe(429);
    expect((await sendLoad()).status).toBe(429);
    expect(rows()).toBe(1);
  });
});
