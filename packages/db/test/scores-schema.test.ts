import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { migrate, openDb, schema } from '../src/index.js';

const gameId = 'g-test';
const buildId = 'bld_test';
const userId = 'u-test';
const deviceId = 'dev_01JF0000000000000000000000';
const at = '2026-12-11T14:03:22.000Z';

const score = {
  gameId,
  boardKey: 'high',
  accountUserId: userId,
  playerName: 'Mia',
  value: 48200,
  buildId,
  contentSha256: 'a'.repeat(64),
  achievedAt: at,
  clockTrusted: false,
  receivedAt: at,
};

let connection: ReturnType<typeof openDb>;

beforeEach(() => {
  connection = openDb(':memory:');
  migrate({ sqlite: connection.sqlite });
  connection.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: userId,
      title: 'Game',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: at,
    })
    .run();
});

afterEach(() => connection.sqlite.close());

it('enforces device sequence uniqueness independently of the score ID', () => {
  const { db } = connection;
  const deviceScore = { ...score, deviceId, clientSeq: 1042, source: 'file', signature: 'valid' } as const;
  expect(
    db
      .insert(schema.gameScores)
      .values({ ...deviceScore, id: `${deviceId}:1042` })
      .run().changes,
  ).toBe(1);
  expect(() =>
    db
      .insert(schema.gameScores)
      .values({ ...deviceScore, id: 'conflicting-score' })
      .run(),
  ).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_UNIQUE' }));
});

it('allows multiple web scores with NULL device IDs and sequences', () => {
  const { db } = connection;
  const webScore = { ...score, source: 'web', signature: 'session', deviceId: null, clientSeq: null } as const;
  expect(
    db
      .insert(schema.gameScores)
      .values([
        { ...webScore, id: 'web_one' },
        { ...webScore, id: 'web_two' },
      ])
      .run().changes,
  ).toBe(2);
});

it('preserves an unsupported record without an ID or sequence from its device', () => {
  const { db } = connection;
  const rawJson = readFileSync(
    new URL('../../contracts/fixtures/scores-negative/v2-record.json', import.meta.url),
    'utf8',
  );
  const digest = createHash('sha256').update(rawJson).digest('hex');
  const record = { id: `${deviceId}:raw:${digest}`, deviceId, v: 2, rawJson, receivedAt: at };

  db.insert(schema.deviceUnsupportedRecords).values(record).run();

  expect(db.select().from(schema.deviceUnsupportedRecords).get()).toEqual({ ...record, clientSeq: null });
});

it('stores scoreboard definitions per build and cascades score, definition and save-import rows when a game is deleted', () => {
  const { db } = connection;
  db.insert(schema.gameScores)
    .values({ ...score, id: 'web_one', source: 'web', signature: 'session' })
    .run();
  db.insert(schema.saveImports)
    .values({
      id: 'imp_test',
      userId,
      gameId,
      slotId: 'auto',
      deviceId,
      clientSeq: 1043,
      baseRevision: 1,
      headRevisionAtImport: 2,
      saveSchemaVersion: 0,
      buildId,
      payload: Buffer.from('test save'),
      sha256: 'b'.repeat(64),
      reason: 'stale_base',
      createdAt: at,
    })
    .run();
  const definitions = { gameId, buildId, defsJson: '[]', registeredAt: at };
  expect(
    db
      .insert(schema.scoreboardDefs)
      .values([definitions, { ...definitions, buildId: 'bld_other' }])
      .run().changes,
  ).toBe(2);

  expect(db.delete(schema.games).run().changes).toBe(1);
  expect(db.select().from(schema.gameScores).all()).toEqual([]);
  expect(db.select().from(schema.scoreboardDefs).all()).toEqual([]);
  expect(db.select().from(schema.saveImports).all()).toEqual([]);
});
