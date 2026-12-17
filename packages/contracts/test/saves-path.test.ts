import { describe, expect, it } from 'vitest';

import { SAVES_ROUTE, savesListPath, savesPath, snapshotPlayLink } from '../src/saves.js';

// The web client and the API both build save URLs from these; a drift here is the 404 that hid every save (#281).
describe('saves path', () => {
  it('nests saves under their game', () => {
    expect(SAVES_ROUTE).toBe('/games/:gameId/saves');
    expect(savesPath('g_1')).toBe('/games/g_1/saves');
    expect(savesPath('g_1', '2')).toBe('/games/g_1/saves/2');
  });

  it('fills the route pattern the API mounts', () => {
    expect(savesPath('g_1')).toBe(SAVES_ROUTE.replace(':gameId', 'g_1'));
  });

  it('sends the running build schema and the version it still migrates from', () => {
    expect(savesListPath('g_1', { schema: 3 })).toBe('/games/g_1/saves?schema=3');
    expect(savesListPath('g_1', { schema: 3, migratesFrom: 2 })).toBe('/games/g_1/saves?schema=3&migratesFrom=2');
    expect(savesListPath('g 1', { schema: 1 })).toBe('/games/g%201/saves?schema=1');
  });

  it('includes a valid scenario on a snapshot link and omits malformed names', () => {
    const origin = 'https://app.example';
    const snapshot = { gameId: 'g_1', buildId: 'build_1', id: 'snap_1' };
    expect(snapshotPlayLink(origin, snapshot, { name: 'combat/goblin-cave' })).toBe(
      `${origin}/g/g_1?build=build_1&snapshot=snap_1&scenario=combat%2Fgoblin-cave`,
    );
    expect(snapshotPlayLink(origin, snapshot, { name: 'combat/goblin-cave', seed: 0 })).toBe(
      `${origin}/g/g_1?build=build_1&snapshot=snap_1&scenario=combat%2Fgoblin-cave&seed=0`,
    );
    expect(snapshotPlayLink(origin, snapshot, { name: 'x'.repeat(2_000) })).toBe(snapshotPlayLink(origin, snapshot));
  });
});
