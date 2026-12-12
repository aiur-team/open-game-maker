import { expect, it } from 'vitest';

import { migrate, openDb, schema } from '../src/index.js';

it('restricts device keys and credential hashes to one device and clears revoked credentials', () => {
  const { db, sqlite } = openDb(':memory:');
  try {
    expect(migrate({ sqlite }).applied).toContain('20261212122110_devices.sql');
    const createdAt = new Date(0);
    db.insert(schema.user)
      .values({
        id: 'test-player',
        name: 'Test player',
        email: 'device@example.test',
        emailVerified: true,
        createdAt,
        updatedAt: createdAt,
      })
      .run();
    const device = {
      id: 'dev_01JF0000000000000000000000',
      userId: 'test-player',
      name: 'Test handheld',
      kind: 'miyoo',
      pairedVia: 'bundle',
      publicKey: 'A'.repeat(43),
      tokenHash: 'a'.repeat(64),
      createdAt: createdAt.toISOString(),
    } as const;
    db.insert(schema.devices).values(device).run();
    expect(() =>
      db
        .insert(schema.devices)
        .values({ ...device, id: 'dev_01JF0000000000000000000001', tokenHash: 'b'.repeat(64) })
        .run(),
    ).toThrow();
    expect(() =>
      db
        .insert(schema.devices)
        .values({ ...device, id: 'dev_01JF0000000000000000000001', publicKey: 'E'.repeat(43) })
        .run(),
    ).toThrow();
    expect(() => db.update(schema.devices).set({ revokedAt: createdAt.toISOString() }).run()).toThrow();
    expect(db.update(schema.devices).set({ revokedAt: createdAt.toISOString(), tokenHash: null }).run().changes).toBe(
      1,
    );
  } finally {
    sqlite.close();
  }
});

it('keeps one independent receipt per device and sequence while the device exists', () => {
  const { db, sqlite } = openDb(':memory:');
  try {
    const migration = migrate({ sqlite });
    expect(migration.applied.some((file) => file.endsWith('_device_record_receipts.sql'))).toBe(true);
    const createdAt = new Date(0);
    const userId = 'receipt-player';
    db.insert(schema.user)
      .values({
        id: userId,
        name: 'Player',
        email: 'receipt@example.test',
        emailVerified: true,
        createdAt,
        updatedAt: createdAt,
      })
      .run();
    const device = {
      userId,
      name: 'Fixture',
      kind: 'miyoo',
      pairedVia: 'bundle',
      createdAt: createdAt.toISOString(),
    } as const;
    const first = 'dev_01JF0000000000000000000000';
    const second = 'dev_01JF0000000000000000000001';
    db.insert(schema.devices)
      .values([
        { ...device, id: first, publicKey: 'A'.repeat(43) },
        { ...device, id: second, publicKey: 'E'.repeat(43) },
      ])
      .run();

    const receipt = { deviceId: first, clientSeq: 7, contentSha256: 'a'.repeat(64) };
    db.insert(schema.deviceRecordReceipts).values(receipt).run();
    expect(() =>
      db
        .insert(schema.deviceRecordReceipts)
        .values({ ...receipt, contentSha256: 'b'.repeat(64) })
        .run(),
    ).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_PRIMARYKEY' }));
    expect(() =>
      db
        .insert(schema.deviceRecordReceipts)
        .values({ ...receipt, clientSeq: -1 })
        .run(),
    ).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_CHECK' }));
    db.insert(schema.deviceRecordReceipts)
      .values({ ...receipt, deviceId: second })
      .run();
    db.update(schema.devices).set({ revokedAt: createdAt.toISOString() }).run();
    expect(db.select().from(schema.deviceRecordReceipts).all()).toHaveLength(2);
    db.delete(schema.devices).run();
    expect(db.select().from(schema.deviceRecordReceipts).all()).toEqual([]);
  } finally {
    sqlite.close();
  }
});
