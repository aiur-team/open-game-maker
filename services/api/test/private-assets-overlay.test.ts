import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { list, writeLock } from './private-assets-fixture.js';
import { ids, setup } from './release-fixtures.js';

it('refuses listing a root-registered overlay with a restricted source asset', async () => {
  const { deps } = setup();
  const checkout = mkdtempSync(join(tmpdir(), 'ogm-overlay-'));
  const overlay = join(checkout, 'ogm');
  mkdirSync(overlay);
  writeFileSync(join(overlay, 'gm.manifest.json'), '{}');
  writeLock(overlay, { lock: 'public' });
  deps.db.update(schema.games).set({ githubPath: '' }).where(eq(schema.games.id, ids.game)).run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'castle-game',
      repo: 'its-everdred/open-games',
      checkoutPath: checkout,
      unit: 'ogm-aiur@castle-game',
      envFile: '/dev/null',
      port: 4998,
      status: 'running',
      createdAt: new Date().toISOString(),
    })
    .run();
  const { app } = await makeApp(deps);
  expect((await list(app)).status).toBe(409);
  writeLock(overlay, { lock: 'public', redistribution: 'free' });
  expect((await list(app)).status).toBe(200);
});
