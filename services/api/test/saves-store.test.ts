import { schema } from '@ogm/db';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { acquirePlayLease, assertPlayLease, LeaseHeld, LeaseMismatch } from '../src/saves/lease.js';
import {
  StaleRevision,
  countSavesAboveSchema,
  getSaveRevision,
  listSaveSlots,
  putSaveRevision,
} from '../src/saves/store.js';
import { deriveSaveStatus } from '../src/saves/status.js';
import { makeDeps } from './helpers.js';

const ids = {
  game: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  user: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  other: 'u_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  device: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  otherDevice: 'device_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  tab: 'tab_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  branch: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  build: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
} as const;

const now = new Date('2026-11-01T16:00:00.000Z');

function setup() {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.user,
      title: 'Save test',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: now.toISOString(),
    })
    .run();
  acquirePlayLease(deps.sqlite, { userId: ids.user, gameId: ids.game, deviceId: ids.device, tabId: ids.tab }, { now });
  return deps;
}

function putInput(revision: number, overrides: Record<string, unknown> = {}) {
  return {
    userId: ids.user,
    gameId: ids.game,
    slotId: 'auto' as const,
    ifMatch: revision,
    payload: new TextEncoder().encode(`save-${revision + 1}`),
    branchId: ids.branch,
    buildId: ids.build,
    saveSchemaVersion: 3,
    deviceId: ids.device,
    clientSeq: revision + 1,
    reason: 'interval' as const,
    now: new Date(now.getTime() + revision * 1_000),
    ...overrides,
  };
}

describe('save store', () => {
  it('enforces byte quotas without changing the existing slot when a write is refused', () => {
    const deps = setup();
    const quota = { game: 10, user: 20, instance: 30 };
    putSaveRevision(deps.sqlite, putInput(0, { payload: new Uint8Array(6), quota }));
    expect(() => putSaveRevision(deps.sqlite, putInput(1, { payload: new Uint8Array(6), quota }))).toThrow(
      'save quota exceeded',
    );
    expect(getSaveRevision(deps.sqlite, ids.user, ids.game, 'auto').revision).toBe(1);
    expect(deps.sqlite.prepare('SELECT COUNT(*) AS count FROM save_revisions').get()).toEqual({ count: 1 });
  });
  it('enforces per-user totals across games and instance totals across users', () => {
    const deps = setup();
    const otherGame = 'g_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    deps.db
      .insert(schema.games)
      .values({
        id: otherGame,
        ownerId: ids.user,
        title: 'Other',
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: now.toISOString(),
      })
      .run();
    acquirePlayLease(
      deps.sqlite,
      { userId: ids.user, gameId: otherGame, deviceId: ids.device, tabId: ids.tab },
      { now },
    );
    acquirePlayLease(
      deps.sqlite,
      { userId: ids.other, gameId: ids.game, deviceId: ids.otherDevice, tabId: ids.tab },
      { now },
    );
    putSaveRevision(deps.sqlite, putInput(0, { payload: new Uint8Array(6) }));
    expect(() =>
      putSaveRevision(
        deps.sqlite,
        putInput(0, { gameId: otherGame, payload: new Uint8Array(6), quota: { game: 100, user: 10, instance: 100 } }),
      ),
    ).toThrow('save quota exceeded');
    expect(() =>
      putSaveRevision(
        deps.sqlite,
        putInput(0, {
          userId: ids.other,
          deviceId: ids.otherDevice,
          payload: new Uint8Array(6),
          quota: { game: 100, user: 100, instance: 10 },
        }),
      ),
    ).toThrow('save quota exceeded');
    expect(deps.sqlite.prepare('SELECT COUNT(*) AS count FROM save_revisions').get()).toEqual({ count: 1 });
  });
  it('returns the thumbnail from the current save revision', () => {
    const deps = setup();
    const thumbnail = 'data:image/webp;base64,YWJj';
    const payload = gzipSync(JSON.stringify({ saveSchemaVersion: 1, data: {}, thumbnail }));
    putSaveRevision(deps.sqlite, putInput(0, { payload }));
    expect(listSaveSlots(deps.sqlite, ids.user, ids.game)[0]?.thumbnail).toBe(thumbnail);
    putSaveRevision(
      deps.sqlite,
      putInput(1, { payload: gzipSync(JSON.stringify({ thumbnail: 'data:text/html,unsafe' })) }),
    );
    expect(listSaveSlots(deps.sqlite, ids.user, ids.game)[0]?.thumbnail).toBeUndefined();
  });
  it('assigns revisions atomically, reports stale heads, and replays idempotency keys', () => {
    const deps = setup();
    const first = putSaveRevision(deps.sqlite, putInput(0));
    expect(first).toEqual({ revision: 1, replayed: false });
    expect(putSaveRevision(deps.sqlite, putInput(0))).toEqual({ revision: 1, replayed: true });
    expect(() => putSaveRevision(deps.sqlite, putInput(0, { clientSeq: 2 }))).toThrow(
      expect.objectContaining({ name: 'StaleRevision', headRevision: 1 }),
    );
    expect(new StaleRevision(7)).toMatchObject({ headRevision: 7 });
    expect(getSaveRevision(deps.sqlite, ids.user, ids.game, 'auto')).toMatchObject({ revision: 1 });
  });
});

describe('save store', () => {
  it('keeps the newest five revisions plus migration ancestors', () => {
    const deps = setup();
    let head = 0;
    for (let index = 1; index <= 10; index += 1) {
      putSaveRevision(
        deps.sqlite,
        putInput(head, {
          clientSeq: index,
          migratedFromRevision: index === 3 ? 2 : undefined,
        }),
      );
      head = index;
    }

    const rows = deps.sqlite
      .prepare<[], { revision: number }>('SELECT revision FROM save_revisions ORDER BY revision')
      .all();
    expect(rows.map(({ revision }) => revision)).toEqual([2, 3, 6, 7, 8, 9, 10]);
  });

  it('lists heads and counts saves above a schema across users', () => {
    const deps = setup();
    putSaveRevision(deps.sqlite, putInput(0, { saveSchemaVersion: 4 }));
    acquirePlayLease(
      deps.sqlite,
      { userId: ids.other, gameId: ids.game, deviceId: ids.otherDevice, tabId: 'tab-other' },
      { now },
    );
    putSaveRevision(
      deps.sqlite,
      putInput(0, {
        userId: ids.other,
        deviceId: ids.otherDevice,
        slotId: '1',
        saveSchemaVersion: 4,
      }),
    );
    putSaveRevision(deps.sqlite, putInput(1, { clientSeq: 2, saveSchemaVersion: 2 }));

    expect(listSaveSlots(deps.sqlite, ids.user, ids.game)).toMatchObject([
      { slotId: 'auto', headRevision: 2, headSchema: 2, savedAt: '2026-11-01T16:00:01.000Z' },
    ]);
    expect(countSavesAboveSchema(deps.sqlite, ids.game, 3)).toBe(1);
  });

  it('checks the active lease inside the save transaction', () => {
    const deps = setup();
    acquirePlayLease(
      deps.sqlite,
      { userId: ids.user, gameId: ids.game, deviceId: ids.otherDevice, tabId: 'tab-other' },
      { now, takeover: true },
    );

    expect(() => putSaveRevision(deps.sqlite, putInput(0))).toThrow(LeaseMismatch);
    expect(deps.sqlite.prepare('SELECT COUNT(*) AS count FROM save_revisions').get()).toEqual({ count: 0 });
  });
});

describe('play lease and save status', () => {
  it('requires explicit takeover and fences the previous holder', () => {
    const deps = setup();
    acquirePlayLease(
      deps.sqlite,
      { userId: ids.user, gameId: ids.game, deviceId: ids.device, tabId: ids.tab },
      { now },
    );
    expect(() =>
      acquirePlayLease(
        deps.sqlite,
        { userId: ids.user, gameId: ids.game, deviceId: ids.otherDevice, tabId: 'tab-other' },
        { now },
      ),
    ).toThrow(LeaseHeld);
    expect(
      acquirePlayLease(
        deps.sqlite,
        { userId: ids.user, gameId: ids.game, deviceId: ids.otherDevice, tabId: 'tab-other' },
        { now, takeover: true },
      ).previousHolder,
    ).toBe(ids.device);
    expect(() =>
      assertPlayLease(deps.sqlite, {
        userId: ids.user,
        gameId: ids.game,
        deviceId: ids.device,
        tabId: ids.tab,
        now,
      }),
    ).toThrow(LeaseMismatch);
  });

  it('derives all four compatibility outcomes', () => {
    expect(deriveSaveStatus(3, 3, 2)).toBe('ok');
    expect(deriveSaveStatus(2, 3, 2)).toBe('needs_migration');
    expect(deriveSaveStatus(4, 3, 2)).toBe('incompatible_after_rollback');
    expect(deriveSaveStatus(1, 3, 2)).toBe('unsupported_old');
  });
});
