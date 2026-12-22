import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { migrate, openDb, schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { NullRepoProvisioner } from '../src/games/repo-provisioner.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';

// The prod cutover (#3319) relies on two promises tested here against the real `ops/bin/ogm-db`: the maintenance
// flag stops writes without stopping reads, and a snapshot restores into a data directory the API can boot from.
const ogmDb = fileURLToPath(new URL('../../../ops/bin/ogm-db', import.meta.url));
const creator: TestUser = {
  kind: 'user',
  userId: 'u-creator',
  displayName: 'Creator',
  email: 'creator@example.com',
  platformRole: 'none',
  capability: 'creator',
};

function runOgmDb(dataDir: string, ...args: string[]): string {
  return execFileSync(ogmDb, args, {
    encoding: 'utf8',
    // eslint-disable-next-line no-restricted-properties -- the CLI child inherits PATH and the test's temp root.
    env: { ...process.env, OGM_DATA_DIR: dataDir, OGM_ENV_DIR: join(dataDir, 'no-env') },
  });
}

// The API as main.ts boots it: a file database in a data directory, migrated, with every route mounted.
async function bootApi(dataDir: string) {
  const { sqlite, db } = openDb(join(dataDir, 'ogm.sqlite3'));
  migrate({ sqlite });
  const deps = { ...makeDeps(), sqlite, db };
  installUsers(deps, [creator]);
  deps.registry.repoProvisioner = new NullRepoProvisioner();
  return { ...(await makeApp(deps)), sqlite };
}

function createGame(app: Awaited<ReturnType<typeof bootApi>>['app'], title: string) {
  return app.request('/api/v1/games', {
    method: 'POST',
    headers: { ...asUser(creator.userId), 'content-type': 'application/json' },
    body: JSON.stringify({ title, repoVisibility: 'private' }),
  });
}

describe('prod database cutover', () => {
  it('refuses writes with 503 and keeps serving reads while the maintenance flag is on', async () => {
    const dataDir = testTempDir('ogm-maintenance-');
    const { app, sqlite } = await bootApi(dataDir);
    try {
      const created = await createGame(app, 'Before');
      expect(created.status).toBe(201);
      const { id } = (await created.json()) as { id: string };

      expect(runOgmDb(dataDir, 'maintenance', 'on')).toContain('maintenance on');
      const refused = await createGame(app, 'During');
      expect(refused.status).toBe(503);
      expect(refused.headers.get('retry-after')).toBe('60');
      expect(await refused.json()).toEqual({ error: 'maintenance' });
      const read = await app.request(`/api/v1/games/${id}`, { headers: asUser(creator.userId) });
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject({ title: 'Before' });
      expect((await app.request('/healthz')).status).toBe(200);
      expect(sqlite.prepare('SELECT count(*) AS n FROM games').get()).toEqual({ n: 1 });

      runOgmDb(dataDir, 'maintenance', 'off');
      expect((await createGame(app, 'After')).status).toBe(201);
    } finally {
      sqlite.close();
    }
  });

  it('restores a snapshot into an empty data directory that the API boots and reads from', async () => {
    const liveDir = testTempDir('ogm-live-');
    const live = openDb(join(liveDir, 'ogm.sqlite3'));
    migrate({ sqlite: live.sqlite });
    live.db
      .insert(schema.games)
      .values({
        id: 'g-drill',
        ownerId: creator.userId,
        title: 'Restore Drill',
        slug: 'restore-drill',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-12-17T00:00:00.000Z',
      })
      .run();

    // The live database stays open in WAL mode, as the API holds it during an online snapshot.
    const snap = join(testTempDir('ogm-snap-'), 'ogm.sqlite3');
    const manifest = JSON.parse(runOgmDb(liveDir, 'snapshot', '--out', snap)) as Record<string, unknown>;
    live.sqlite.close();
    expect(manifest).toMatchObject({ integrityCheck: 'ok', foreignKeyViolations: {} });
    expect(manifest.sha256).toMatch(/^[0-9a-f]{64}$/);

    const restoredDir = join(testTempDir('ogm-restore-'), 'data');
    const restored = runOgmDb(liveDir, 'restore', snap, '--data-dir', restoredDir);
    expect(restored).toContain(`"sha256":"${manifest.sha256 as string}"`);
    expect(restored).toContain('"migrated"');

    const { app, sqlite } = await bootApi(restoredDir);
    try {
      const read = await app.request('/api/v1/games/g-drill', { headers: asUser(creator.userId) });
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject({ title: 'Restore Drill' });
    } finally {
      sqlite.close();
    }
  });
});
