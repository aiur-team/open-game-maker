import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema, type Sqlite } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { storePublishedDesigns } from '../src/published-design/store.js';
import {
  momentBytes,
  MOMENT_BYTES_PER_ACCOUNT,
  MOMENT_BYTES_TOTAL,
  MOMENTS_PER_MINUTE,
} from '../src/published-moments/limits.js';
import { asUser } from './helpers.js';
import { designDoc, ids, insertBuild, publish, setup } from './release-fixtures.js';

// #3738: size and rate limits for moments kept on prod.
afterEach(() => vi.restoreAllMocks());

async function world() {
  const { deps, source } = setup();
  insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  const folder = join(deps.config.gamesRoot, ids.game, ids.build);
  mkdirSync(join(folder, 'design'));
  writeFileSync(join(folder, 'design', 'design.json'), JSON.stringify(designDoc()));
  const studio = createApp(deps);
  await scanRoutes(studio, { deps, role: 'studio' });
  expect((await publish(studio)).status).toBe(201);
  await storePublishedDesigns(deps, source);
  const app = createApp(deps);
  await scanRoutes(app, { deps, role: 'prod' });
  const post = (path: string, body: string) =>
    app.request(path, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body,
    });
  const moment = {
    buildId: ids.build,
    name: 'At the gate',
    save: { saveSchemaVersion: 1, data: { hp: 3 } },
    playingDesign: { rev: 0, buildId: ids.build, doc: designDoc() },
  };
  const keep = () => post(`/api/v1/games/${ids.game}/snapshots`, JSON.stringify(moment));
  const rows = () => deps.db.select({ id: schema.playSnapshots.id }).from(schema.playSnapshots).all().length;
  return { deps, post, keep, rows };
}

/** As if that much were kept already: the account's sum is asked with its id, everybody's without. */
function alreadyKept(sqlite: Sqlite, account: number, everybody: number) {
  const prepare = sqlite.prepare.bind(sqlite);
  vi.spyOn(sqlite, 'prepare').mockImplementation(((query: string) =>
    query.includes('octet_length')
      ? { get: (...userId: string[]) => ({ bytes: userId.length ? account : everybody }) }
      : prepare(query)) as Sqlite['prepare']);
}

describe('limits of moments on prod', () => {
  it('limits how often an account keeps one', async () => {
    const { keep } = await world();
    for (let i = 0; i < MOMENTS_PER_MINUTE; i += 1) expect((await keep()).status).toBe(201);
    expect((await keep()).status).toBe(429);
  });

  it('counts what is kept, per account and in all', async () => {
    const { deps, keep } = await world();
    expect((await keep()).status).toBe(201);
    const size = JSON.stringify({ hp: 3 }).length;
    expect(momentBytes(deps.sqlite, ids.user)).toBeGreaterThan(size);
    expect(momentBytes(deps.sqlite)).toBe(momentBytes(deps.sqlite, ids.user));
    expect(momentBytes(deps.sqlite, 'u-nobody')).toBe(0);
  });

  it.each([
    ['the account', MOMENT_BYTES_PER_ACCOUNT, MOMENT_BYTES_PER_ACCOUNT],
    ['prod', 0, MOMENT_BYTES_TOTAL],
  ])('refuses a new one once %s is full, and removes none', async (_name, account, everybody) => {
    const { deps, keep, rows } = await world();
    expect((await keep()).status).toBe(201);
    alreadyKept(deps.sqlite, account, everybody);
    expect((await keep()).status).toBe(413);
    expect(rows()).toBe(1);
  });

  it('refuses an access check that is too large', async () => {
    const { post } = await world();
    const body = JSON.stringify({ gameId: ids.game, buildId: ids.build, snapshotId: 'x'.repeat(5_000) });
    expect((await post('/api/v1/artifacts/access', body)).status).toBe(413);
  });
});
