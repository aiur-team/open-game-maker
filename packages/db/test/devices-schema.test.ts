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
