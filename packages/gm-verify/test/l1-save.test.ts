import { expect, it } from 'vitest';

import { l1Save } from '../src/gates/l1-save.js';

it('round-trips ordinary state and both empty and populated external saves', () => {
  expect(l1Save({ state: { level: 2 } })).toEqual({ saveSchemaVersion: 1, data: { level: 2 } });
  expect(l1Save({ state: { __ogmExternalSave: { saveSchemaVersion: 1, data: null } } })).toEqual({
    saveSchemaVersion: 1,
    data: null,
  });
  expect(l1Save({ state: { __ogmExternalSave: { saveSchemaVersion: 1, data: 'AQID' } } })).toEqual({
    saveSchemaVersion: 1,
    data: 'AQID',
  });
});

it('rejects unavailable, truncated and malformed snapshots instead of passing a no-op round trip', () => {
  expect(() => l1Save({ state: null, stateUnavailable: true })).toThrow(/unavailable/);
  expect(() => l1Save({ state: {}, truncated: true })).toThrow(/truncated/);
  expect(() => l1Save({ state: { __ogmExternalSave: {} } })).toThrow(/invalid external save/);
});
