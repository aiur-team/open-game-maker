import { describe, expect, it } from 'vitest';

import { leftMatch, reloadedMidMatch, seenInMatch } from './reload-marker';

const T = 1_000_000;

function store(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
    key: () => null,
    get length() {
      return map.size;
    },
  };
}

describe('reload marker', () => {
  it('counts a session that starts again within 30 s of play, with no leave', () => {
    const storage = store();
    seenInMatch(() => storage, 'g1', T);
    expect(reloadedMidMatch(() => storage, 'g1', T + 29_000)).toBe(true);
    // Counted once: the next start finds no marker.
    expect(reloadedMidMatch(() => storage, 'g1', T + 30_000)).toBe(false);
  });

  it('does not count a clean leave', () => {
    const storage = store();
    seenInMatch(() => storage, 'g1', T);
    leftMatch(() => storage);
    expect(reloadedMidMatch(() => storage, 'g1', T + 5_000)).toBe(false);
  });

  it('does not count a start 30 s or more after play was last seen', () => {
    const storage = store();
    seenInMatch(() => storage, 'g1', T);
    expect(reloadedMidMatch(() => storage, 'g1', T + 30_000)).toBe(false);
  });

  it('does not count a start of a different game', () => {
    const storage = store();
    seenInMatch(() => storage, 'g1', T);
    expect(reloadedMidMatch(() => storage, 'g2', T + 5_000)).toBe(false);
    expect(reloadedMidMatch(() => storage, 'g1', T + 6_000)).toBe(false);
  });

  it('counts nothing when storage is unreadable or the marker is not its own', () => {
    const broken = {
      ...store(),
      getItem: () => {
        throw new Error('denied');
      },
    };
    expect(reloadedMidMatch(() => broken, 'g1', T)).toBe(false);
    const blocked = (): Storage => {
      throw new Error('storage blocked');
    };
    seenInMatch(blocked, 'g1', T);
    expect(reloadedMidMatch(blocked, 'g1', T)).toBe(false);
    const storage = store();
    storage.setItem('ogm.in-match', 'nonsense');
    expect(reloadedMidMatch(() => storage, 'g1', T)).toBe(false);
    // A clock that went back is not a reload.
    seenInMatch(() => storage, 'g1', T);
    expect(reloadedMidMatch(() => storage, 'g1', T - 1)).toBe(false);
  });
});
