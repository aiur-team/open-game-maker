import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { asUser, INTERNAL_TOKEN } from './helpers.js';
import { BUILD_HASH, crash, flatWebp, ids, reportsApp } from './reports-helpers.js';

const TOKEN = 'promotion-token-for-tests-0123456789';
const PROD = 'https://prod.example.test';

/** Prod with what it really mounts, and a studio whose `fetch` leads there. Both know the same people and games. */
async function world() {
  const { deps: prod } = await reportsApp();
  const app = createApp(prod);
  await scanRoutes(app, { deps: prod, role: 'prod' });
  const { deps: studio, app: studioApp } = await reportsApp();
  prod.config.promotionToken = TOKEN;
  Object.assign(studio.config, { promotionToken: TOKEN, prodApiUrl: PROD, identitySource: 'prod' });
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe(PROD);
    return app.request(`${url.pathname}${url.search}`, init);
  });
  const file = async (user: string, body: unknown) => {
    const headers = { ...asUser(user), 'content-type': 'application/json' };
    const answer = await app.request('/api/v1/reports', { method: 'POST', headers, body: JSON.stringify(body) });
    expect(answer.status).toBe(201);
    return ((await answer.json()) as { reportId: string }).reportId;
  };
  const pull = async () => {
    const init = { method: 'POST', headers: { 'x-ogm-internal': INTERNAL_TOKEN } };
    const answer = await studioApp.request('/internal/sync/reports/pull', init);
    return [answer.status, await answer.json()];
  };
  const ask = (path: string) => studioApp.request(path, { headers: asUser(ids.owner) });
  const cards = async () =>
    ((await (await ask(`/api/v1/games/${ids.game}/commands`)).json()) as { commands: Record<string, unknown>[] })
      .commands;
  return { prod, app, studio, file, pull, ask, cards };
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T09:00:00.000Z') }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('bug reports from production (#3723)', () => {
  it("shows the owner a player's report and an own one as cards, with the pictures", async () => {
    const { prod, studio, file, pull, ask, cards } = await world();
    const image = `data:image/webp;base64,${(await flatWebp()).toString('base64')}`;
    const report = { gameId: ids.game, buildHash: BUILD_HASH, text: 'The gate stays shut', skipRepair: true };
    await file(ids.player, { ...report, captures: [{ label: 'Now', image }] });
    vi.setSystemTime(new Date('2026-12-24T10:00:00.000Z'));
    await file(ids.owner, crash());

    vi.setSystemTime(new Date('2026-12-24T12:00:00.000Z'));
    expect(await pull()).toEqual([200, { added: 2 }]);
    expect(await cards()).toMatchObject([
      {
        question: 'The gate stays shut',
        report: { created_at: '2026-12-24T09:00:00.000Z', reporter: { role: 'player' } },
      },
      { report: { created_at: '2026-12-24T10:00:00.000Z', reporter: { role: 'creator' } } },
    ]);
    const [first] = studio.db.select().from(schema.reports).orderBy(schema.reports.createdAt).all();
    const still = await ask(`/api/v1/reports/${first!.id}/stills/0`);
    expect([still.status, Buffer.from(await still.arrayBuffer())]).toEqual([200, await flatWebp()]);
    // As with a player's report in the studio, no agent sees either before the owner approves it.
    expect(studio.db.select().from(schema.reports).all()).toMatchObject([{ route: 'stored' }, { route: 'stored' }]);
    expect(studio.db.select().from(schema.jobs).all()).toEqual([]);

    // The next pull brings nothing twice, an answered card stays away, and a report that prod archived never comes.
    const archive = (deps: typeof prod, id: string) =>
      deps.db.update(schema.reports).set({ approval: 'archived' }).where(eq(schema.reports.id, id)).run();
    archive(studio, first!.id);
    archive(prod, await file(ids.player, report));
    expect(await pull()).toEqual([200, { added: 0 }]);
    expect(studio.lines.filter(({ event }) => event === 'prod_report_not_copied')).toEqual([]);
    expect(await cards()).toMatchObject([{ report: { created_at: '2026-12-24T10:00:00.000Z' } }]);
  });

  it('puts a platform error in the platform queue, and goes on after a report it cannot store', async () => {
    const { studio, file, pull, cards } = await world();
    const lost = await file(ids.player, crash(ids.otherGame));
    studio.db.delete(schema.games).where(eq(schema.games.id, ids.otherGame)).run();
    await file(ids.player, { ...crash(ids.game, 'packages/host/src/bridge.js') });
    expect(await pull()).toEqual([200, { added: 1 }]);
    expect(studio.lines).toContainEqual(expect.objectContaining({ event: 'prod_report_not_copied', reportId: lost }));
    expect(studio.db.select().from(schema.platformIssueQueue).all()).toHaveLength(1);
    expect(await cards()).toEqual([]);
  });

  it('answers only the studio, and the studio asks only when prod owns the accounts', async () => {
    const { app, studio, file, pull } = await world();
    const id = await file(ids.player, crash());
    for (const path of ['/internal/sync/reports', `/internal/sync/reports/${id}`]) {
      expect((await app.request(path)).status).toBe(401);
      expect((await app.request(path, { headers: { authorization: `Bearer ${INTERNAL_TOKEN}` } })).status).toBe(401);
      expect((await app.request(path, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(200);
    }
    delete studio.config.identitySource;
    expect((await pull())[0]).toBe(409);
  });
});
