import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { migrate, openDb, schema, type Db } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { ingestPlayEvents } from '../../src/creator-analytics/ingest.js';
import { keepForStudio, storeFromProd, waitingForStudio } from '../../src/prod-intake/store.js';
import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { makeDeps } from '../helpers.js';

const script = fileURLToPath(new URL('../../../../ops/bin/ogm-qa-accounts-purge', import.meta.url));
const AT = '2026-12-06T10:00:00.000Z';
const branchId = 'branch_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const frameProps = {
  buckets: [100, 5, 2, 1, 0, 1],
  worstMs: 180,
  width: 1020,
  height: 770,
  dpr: 2,
  deviceKind: 'ipad',
  buildId: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
};

function played(db: Db, userId: string) {
  ingestPlayEvents(db, userId, 'g_real', [
    { ts: AT, branchId, env: 'published', sessionId: `s_${userId}`, name: 'session_start' },
    { ts: AT, branchId, env: 'published', sessionId: `s_${userId}`, name: 'frame_stats', props: frameProps },
  ]);
}

function game(db: Db) {
  db.insert(schema.games)
    .values({
      id: 'g_real',
      ownerId: 'u_owner',
      title: 'g',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: AT,
    })
    .run();
}

const sessions = (db: Db) => ({
  events: db
    .select()
    .from(schema.creatorAnalyticsEvents)
    .all()
    .map(({ sessionId }) => sessionId),
  frames: db
    .select()
    .from(schema.creatorFrameStats)
    .all()
    .map(({ sessionId }) => sessionId),
});
const intake = (db: Db) =>
  db
    .select()
    .from(schema.prodIntake)
    .all()
    .map(({ kind, userId }) => `${kind}:${userId}`);

function prodHost() {
  const dir = testTempDir('ogm-qa-purge-stats-');
  writeFileSync(join(dir, 'api.env'), `OGM_DATA_DIR=${dir}\nOGM_APP_ORIGIN=https://app.example.test\n`);
  const { sqlite, db } = openDb(join(dir, 'ogm.sqlite3'));
  migrate({ sqlite });
  const now = new Date(AT);
  for (const [id, email, addedBy] of [
    ['u_owner', 'owner@example.test', 'env'],
    ['u_old', 'qa@app.example.test', 'qa'],
  ] as const) {
    db.insert(schema.allowedUsers).values({ email, role: 'maker', addedBy, addedAt: AT }).run();
    db.insert(schema.user).values({ id, email, name: id, emailVerified: true, createdAt: now, updatedAt: now }).run();
  }
  game(db);
  return { dir, db };
}

describe('deleting an account deletes its play statistics everywhere', () => {
  it('leaves none on prod, in the queue for the studio, or in the studio copy', () => {
    const prod = prodHost();
    for (const userId of ['u_old', 'u_owner']) {
      played(prod.db, userId);
      keepForStudio(prod.db, 'play', userId, 'g_real', [{ name: 'session_start' }], new Date());
    }
    const studio = makeDeps();
    game(studio.db);
    for (const userId of ['u_old', 'u_owner']) played(studio.db, userId);
    // The studio already took one of the account's earlier requests and keeps its marker.
    studio.db
      .insert(schema.prodIntake)
      .values({ id: 'taken-1', kind: 'play', userId: 'u_old', gameId: 'g_real', receivedAt: AT, body: '' })
      .run();

    execFileSync(process.execPath, [script, '--apply'], { env: { OGM_ENV_DIR: prod.dir }, encoding: 'utf8' });

    expect(sessions(prod.db)).toEqual({ events: ['s_u_owner'], frames: ['s_u_owner'] });
    expect(intake(prod.db).sort()).toEqual(['erase:u_old', 'play:u_owner']);

    const items = waitingForStudio(prod.db);
    expect(storeFromProd(studio, items)).toBe(2);
    expect(sessions(studio.db)).toEqual({ events: ['s_u_owner'], frames: ['s_u_owner'] });
    expect(intake(studio.db).sort()).toEqual(['erase:u_old', 'play:u_owner']);
    // Sent again, nothing changes.
    expect(storeFromProd(studio, items)).toBe(0);
  });
});
