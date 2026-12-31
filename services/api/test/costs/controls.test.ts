import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AdminCosts as PageCosts } from '../../../../apps/web/src/routes/admin/costs/costs.js';
import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { isStopped } from '../../src/costs/stops.js';
import type { CostStopSeams } from '../../src/costs/sync.js';
import { seededApp, X } from '../admin-fixture.js';

const NOW = new Date('2026-12-11T00:00:00.000Z');
const at = NOW.toISOString();
beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

async function setup() {
  const { app, deps, call } = await seededApp();
  const file = join(testTempDir('ogm-cost-stops-'), 'made', 'cost-stops.json');
  const actions = { off: vi.fn(async () => undefined), on: vi.fn(async () => undefined) };
  deps.registry.costStops = { file, actions, lifecycle: { db: deps.db } as CostStopSeams['lifecycle'] };
  const view = async (who = X.admin) => (await (await call(who, 'GET', '/costs')).json()) as PageCosts;
  const line = async (id: string, who = X.admin) => (await view(who)).providers.find((provider) => provider.id === id)!;
  const send = async (method: 'PATCH' | 'POST', path: string, body: unknown = {}, who = X.admin) =>
    (await call(who, method, `/costs/${path}`, body)).status;
  const paused = () => (JSON.parse(readFileSync(file, 'utf8')) as { stopped: string[] }).stopped;
  return { app, deps, call, file, actions, view, line, send, paused };
}

describe('who may change limits and stops', () => {
  it('refuses a maker, a player and a visitor on every change, and changes nothing', async () => {
    const { app, deps, send } = await setup();
    const changes = [
      ['PATCH', 'netlify', { limitUsd: 5, autoStop: true }],
      ['POST', 'netlify/stop', {}],
      ['POST', 'total/stop', {}],
      ['POST', 'netlify/resume', {}],
    ] as const;
    for (const [method, path, body] of changes) {
      for (const who of [X.creator, X.player]) expect(await send(method, path, body, who)).toBe(403);
      expect((await app.request(`/api/v1/admin/costs/${path}`, { method })).status).toBe(401);
    }
    expect(deps.db.select().from(schema.costControls).all()).toEqual([]);
    expect(deps.db.select().from(schema.costEvents).all()).toEqual([]);
  });

  it('refuses an unknown provider, a limit of nothing, and a limit on plans that are paid already', async () => {
    const { deps, send } = await setup();
    expect(await send('POST', 'somebody/stop')).toBe(404);
    for (const limitUsd of [0, -1, 1e9, null])
      expect(await send('PATCH', 'netlify', { limitUsd, autoStop: false })).toBeGreaterThanOrEqual(400);
    expect(await send('PATCH', 'agents', { limitUsd: 5, autoStop: false })).toBe(409);
    expect(await send('POST', 'agents/resume', { limitUsd: 5 })).toBe(409);
    expect(deps.db.select().from(schema.costEvents).all()).toEqual([]);
  });
});

describe('PATCH /admin/costs/:id', () => {
  it('saves the limit with who and when, and shows the name of another admin', async () => {
    const { deps, line, view, send } = await setup();
    expect((await line('netlify')).limitUsd).toBe(25); // a suggestion, until somebody saves one
    expect(await send('PATCH', 'netlify', { limitUsd: 12.34, autoStop: true })).toBe(200);
    expect(await send('PATCH', 'total', { limitUsd: 99, autoStop: false }, X.admin2)).toBe(200);
    const event = { at, kind: 'limit', fromUsd: null };
    expect(await line('netlify')).toMatchObject({
      limitUsd: 12.34,
      autoStop: true,
      stopped: null,
      history: [{ ...event, by: 'you', toUsd: 12.34 }],
    });
    expect((await line('netlify', X.admin2)).history).toMatchObject([{ by: X.admin.displayName }]);
    expect((await view()).total).toMatchObject({ limitUsd: 99, history: [{ by: X.admin2.displayName, toUsd: 99 }] });
    // The switch alone has no line on the page, but it is logged with who and when like everything else.
    expect(await send('PATCH', 'netlify', { limitUsd: 12.34, autoStop: false }, X.admin2)).toBe(200);
    expect(deps.db.select().from(schema.costEvents).all().at(-1)).toMatchObject({
      provider: 'netlify',
      kind: 'auto_stop_off',
      by: X.admin2.userId,
      at,
    });
    expect((await line('netlify')).history).toHaveLength(1);
  });
});

describe('the emergency stop', () => {
  it('stops one provider for the server and the scripts, and keeps the first stop', async () => {
    const { deps, line, send, paused } = await setup();
    expect(await send('POST', 'netlify/stop')).toBe(200);
    expect(await send('POST', 'netlify/stop', {}, X.admin2)).toBe(200);
    expect(await line('netlify')).toMatchObject({
      stopped: { at, by: 'you' },
      history: [{ at, by: 'you', kind: 'stopped' }],
    });
    expect([isStopped(deps.db, 'netlify'), isStopped(deps.db, 'railway')]).toEqual([true, false]);
    expect(paused()).toEqual(['netlify']);
    expect(await send('POST', 'netlify/resume', { limitUsd: 40 })).toBe(200);
    const events = (await line('netlify')).history;
    expect(events.map(({ kind }) => kind)).toEqual(['resumed', 'limit', 'stopped']);
    expect(await line('netlify')).toMatchObject({ stopped: null, limitUsd: 40 });
    expect(paused()).toEqual([]);
  });

  it('stops all, and turning all back on leaves a provider stopped that was stopped by itself', async () => {
    const { deps, view, send, paused } = await setup();
    await send('POST', 'images/stop');
    await send('POST', 'total/stop');
    expect(paused()).toHaveLength(8);
    expect((await view()).total.stopped).toEqual({ at, by: 'you' });
    await send('POST', 'total/resume');
    expect(paused()).toEqual(['images']);
    expect([isStopped(deps.db, 'images'), isStopped(deps.db, 'agents')]).toEqual([true, false]);
  });

  it('keeps the app, sign-in and the admin page open after Stop all', async () => {
    const { app, call, send } = await setup();
    await send('POST', 'total/stop');
    expect((await app.request('/healthz')).status).toBe(200);
    expect((await call(X.admin, 'GET', '/games')).status).toBe(200);
    expect((await call(X.admin, 'GET', '/costs')).status).toBe(200);
    expect((await app.request('/api/v1/games')).status).toBeLessThan(500);
  });

  it('does not say that the checks are off when GitHub refused to turn them off', async () => {
    const { actions, line, send } = await setup();
    actions.off.mockRejectedValue(new Error('Resource not accessible'));
    expect(await send('POST', 'actions/stop')).toBe(502);
    expect(await line('actions')).toMatchObject({ stopped: null, history: [] });
    actions.off.mockResolvedValue(undefined);
    expect(await send('POST', 'actions/stop')).toBe(200);
    expect((await line('actions')).stopped).not.toBeNull();
  });

  it('answers with an error when this host cannot be told, but stays stopped', async () => {
    const { deps, file, send } = await setup();
    writeFileSync(join(file, '..', '..', 'made'), 'a file where the folder should be');
    expect(await send('POST', 'netlify/stop')).toBe(500);
    expect(isStopped(deps.db, 'netlify')).toBe(true);
    expect(deps.lines).toContainEqual(expect.objectContaining({ code: 'cost_stop_file_failed' }));
  });
});
