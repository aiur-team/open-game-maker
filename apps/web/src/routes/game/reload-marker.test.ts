import { describe, expect, it } from 'vitest';

import { leftMatch, reloadsAtStart, seenInMatch } from './reload-marker';

const T = 1_000_000;

function store() {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  } as Storage;
  return () => storage;
}

describe('reload marker', () => {
  it('counts a session that starts again within 30 s of play, with no leave', () => {
    const storage = store();
    seenInMatch(storage, 'g1', T);
    expect(reloadsAtStart(storage, 'g1', T + 29_000)).toBe(1);
  });

  it('does not count a clean leave', () => {
    const storage = store();
    seenInMatch(storage, 'g1', T);
    leftMatch(storage, 'g1');
    expect(reloadsAtStart(storage, 'g1', T + 5_000)).toBe(0);
  });

  it('does not count a start 30 s or more after play was last seen', () => {
    const storage = store();
    seenInMatch(storage, 'g1', T);
    expect(reloadsAtStart(storage, 'g1', T + 30_000)).toBe(0);
  });

  it('does not count a start of a different game', () => {
    const storage = store();
    seenInMatch(storage, 'g1', T, 2);
    expect(reloadsAtStart(storage, 'g2', T + 5_000)).toBe(0);
  });

  it('carries reloads not yet sent through further reloads and a clean leave, up to 10', () => {
    const storage = store();
    seenInMatch(storage, 'g1', T, 2);
    expect(reloadsAtStart(storage, 'g1', T + 5_000)).toBe(3);
    leftMatch(storage, 'g1', 3);
    // The next session carries them, and counts no reload of its own.
    expect(reloadsAtStart(storage, 'g1', T + 6_000)).toBe(3);
    seenInMatch(storage, 'g1', T, 10);
    expect(reloadsAtStart(storage, 'g1', T + 1_000)).toBe(10);
  });

  it('counts nothing when storage is unreadable or the marker is not its own', () => {
    const blocked = (): Storage => {
      throw new Error('storage blocked');
    };
    seenInMatch(blocked, 'g1', T);
    leftMatch(blocked, 'g1', 1);
    expect(reloadsAtStart(blocked, 'g1', T)).toBe(0);
    const storage = store();
    storage().setItem('ogm.in-match', 'nonsense');
    expect(reloadsAtStart(storage, 'g1', T)).toBe(0);
    storage().setItem('ogm.in-match', JSON.stringify({ gameId: 'g1', t: T, pending: 'many' }));
    expect(reloadsAtStart(storage, 'g1', T + 1)).toBe(1);
    // A clock that went back is not a reload.
    seenInMatch(storage, 'g1', T);
    expect(reloadsAtStart(storage, 'g1', T - 1)).toBe(0);
  });
});
