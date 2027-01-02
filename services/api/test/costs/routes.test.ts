import { schema } from '@ogm/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type AdminCosts as PageCosts,
  costRows as pageRows,
  PROVIDERS,
  readingText,
  totalNote,
} from '../../../../apps/web/src/routes/admin/costs/costs.js';
import type { ReadResult } from '../../src/costs/reading.js';
import { type ReadProvider, saveFailure, saveResult, takeTurn } from '../../src/costs/store.js';
import { seededApp, X } from '../admin-fixture.js';

// Ten of December's 31 days are over. All amounts are invented.
const NOW = new Date('2026-12-11T00:00:00.000Z');
const HOUR_AGO = new Date('2026-12-10T23:00:00.000Z');
const NEW_YEAR = '2027-01-01T00:00:00.000Z';

beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type App = Awaited<ReturnType<typeof seededApp>>;
const costs = async ({ call }: App) => {
  const response = await call(X.admin, 'GET', '/costs');
  expect(response.status).toBe(200);
  // The page's own type: the route answers what the page on main reads.
  return (await response.json()) as PageCosts;
};
const line = (view: PageCosts, id: string) => view.providers.find((provider) => provider.id === id)!;

function save({ deps }: App, provider: ReadProvider, result: Partial<Exclude<ReadResult, string>>, now = NOW) {
  takeTurn(deps.db, provider, now);
  saveResult(
    deps.db,
    provider,
    {
      basis: 'reported',
      spentUsd: 0,
      periodStart: new Date('2026-12-01T00:00:00Z'),
      periodEnd: new Date(NEW_YEAR),
      ...result,
    },
    now,
  );
}

describe('GET /admin/costs', () => {
  it('refuses a maker, a player and a visitor', async () => {
    const { app, call } = await seededApp();
    expect((await call(X.creator, 'GET', '/costs')).status).toBe(403);
    expect((await call(X.player, 'GET', '/costs')).status).toBe(403);
    expect((await app.request('/api/v1/admin/costs')).status).toBe(401);
  });

  it('answers every line the page knows, with no reading instead of zero, and asks no provider', async () => {
    const request = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', request);
    const view = await costs(await seededApp());
    expect(view.providers.map(({ id }) => id).sort()).toEqual(Object.keys(PROVIDERS).sort());
    for (const provider of view.providers)
      expect(provider).toMatchObject({ spentUsd: null, forecastUsd: null, readAt: null, resetsAt: NEW_YEAR });
    expect(view.total).toMatchObject({ spentUsd: null, forecastUsd: null, estimatedUsd: 0, resetsAt: NEW_YEAR });
    expect(readingText(line(view, 'netlify'))).toBe('No reading');
    expect(pageRows(view).every(({ flag }) => flag?.word === 'No reading')).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it('adds up plans, bills and estimates, and says which part is estimated', async () => {
    const app = await seededApp();
    app.deps.db
      .insert(schema.energyCaps)
      .values([
        { id: 'claude/plan', limit: 30, updatedAt: 't' },
        { id: 'codex/plan', limit: 12.5, updatedAt: 't' },
      ])
      .run();
    save(app, 'railway', { spentUsd: 10 });
    save(app, 'images', { basis: 'estimated', spentUsd: 2 });
    const view = await costs(app);
    expect(line(view, 'agents')).toMatchObject({ basis: 'fixed', spentUsd: 42.5, forecastUsd: 42.5, limitUsd: null });
    // 10 days for $10 is $31 for 31 days.
    expect(line(view, 'railway')).toMatchObject({ basis: 'reported', spentUsd: 10, forecastUsd: 31 });
    expect(view.total).toMatchObject({ spentUsd: 54.5, forecastUsd: 79.7, estimatedUsd: 2 });
    expect(totalNote(view)).toBe(
      'Forecast $80 · $2.00 of it estimated · OpenRouter, ElevenLabs voice, Netlify, Cloudflare R2 and Workers, GitHub Actions not counted',
    );
  });

  it('forecasts a fee once, and takes no rate from the first hours of a period', async () => {
    const app = await seededApp();
    save(app, 'elevenlabs', { basis: 'estimated', spentUsd: 11, fixedUsd: 11 });
    save(app, 'railway', { spentUsd: 1, periodStart: HOUR_AGO, periodEnd: new Date('2027-01-09T23:00:00Z') });
    const view = await costs(app);
    expect(line(view, 'elevenlabs').forecastUsd).toBe(11);
    expect(line(view, 'railway').forecastUsd).toBe(30);
  });

  it('keeps an old figure with its age after a failed read, and drops one of an earlier period', async () => {
    const app = await seededApp();
    save(app, 'railway', { spentUsd: 10 }, HOUR_AGO);
    saveFailure(app.deps.db, 'railway', NOW);
    save(app, 'actions', { spentUsd: 5, periodEnd: new Date('2026-12-10T00:00:00Z') }, HOUR_AGO);
    saveFailure(app.deps.db, 'actions', NOW);
    const view = await costs(app);
    expect(line(view, 'railway')).toMatchObject({
      spentUsd: 10,
      readAt: HOUR_AGO.toISOString(),
      failedAt: NOW.toISOString(),
    });
    expect(line(view, 'actions')).toMatchObject({ spentUsd: null, readAt: null, resetsAt: NEW_YEAR });
    expect(readingText(line(view, 'actions'), NOW.getTime() + 5 * 60_000)).toBe('Tried 5 min ago');
  });
});
