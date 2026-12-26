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

function played(db: Db, userId: string, sessionId = `s_${userId}`) {
  ingestPlayEvents(db, userId, 'g_real', [
    { ts: AT, branchId, env: 'published', sessionId, name: 'session_start' },
    { ts: AT, branchId, env: 'published', sessionId, name: 'frame_stats', props: frameProps },
  ]);
}

/** Plays before and after the game's salt rotates, so each account has rows under two pseudonyms. */
function playedAcrossRotation(db: Db, users: readonly string[]) {
  for (const userId of users) played(db, userId);
  db.insert(schema.analyticsSalts)
    .values({ gameId: 'g_real', salt: 'ab'.repeat(32), rotatedAt: '2099-01-01T00:00:00.000Z' })
    .run();
  for (const userId of users) played(db, userId, `s_${userId}_rotated`);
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
    const users = ['u_old', 'u_owner'];
    playedAcrossRotation(prod.db, users);
    for (const userId of users) keepForStudio(prod.db, 'play', userId, 'g_real', [{ name: 'session_start' }]);
    const studio = makeDeps();
    game(studio.db);
    playedAcrossRotation(studio.db, users);
    // The studio already took one of the account's earlier requests and keeps its marker.
    const taken = { id: 'taken-1', kind: 'play' as const, userId: 'u_old', gameId: 'g_real', body: '' };
    studio.db
      .insert(schema.prodIntake)
      .values({ ...taken, receivedAt: new Date().toISOString() })
      .run();

    execFileSync(process.execPath, [script, '--apply'], { env: { OGM_ENV_DIR: prod.dir }, encoding: 'utf8' });

    const kept = ['s_u_owner', 's_u_owner_rotated'];
    expect(sessions(prod.db)).toEqual({ events: kept, frames: kept });
    expect(intake(prod.db).sort()).toEqual(['erase:u_old', 'play:u_owner']);
    // A request that passed its sign-in check before the purge keeps nothing behind the erase.
    keepForStudio(prod.db, 'play', 'u_old', 'g_real', [{ name: 'session_start' }]);
    expect(intake(prod.db).sort()).toEqual(['erase:u_old', 'play:u_owner']);

    const items = waitingForStudio(prod.db);
    expect(storeFromProd(studio, items)).toBe(2);
    expect(sessions(studio.db)).toEqual({ events: kept, frames: kept });
    expect(intake(studio.db).sort()).toEqual(['erase:u_old', 'play:u_owner']);
    // Sent again, nothing changes.
    expect(storeFromProd(studio, items)).toBe(0);
  });

  it('keeps an erase waiting past the 30-day hold until the studio takes it, and never gives it up', () => {
    const prod = prodHost();
    const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    prod.db
      .insert(schema.prodIntake)
      .values([
        { id: 'e1', kind: 'erase', userId: 'u_gone', gameId: null, receivedAt: old, body: '[]' },
        { id: 'p1', kind: 'play', userId: 'u_owner', gameId: 'g_real', receivedAt: old, body: '[]' },
      ])
      .run();
    const items = waitingForStudio(prod.db);
    expect(items.map(({ id }) => id)).toEqual(['e1']);

    // Even an error that would drop an ordinary item for good leaves the erase to be sent again.
    const studio = makeDeps();
    expect(() => storeFromProd(studio, [{ ...items[0]!, body: 'not json' }])).toThrow();
    expect(intake(studio.db)).toEqual([]);
  });
});
