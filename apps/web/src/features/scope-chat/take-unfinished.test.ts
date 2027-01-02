import { beforeEach, describe, expect, it } from 'vitest';

import { keptStep, takeUnfinished } from './wizard-memory';

const KEY = 'ogm.newGame.1';
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const picked = { step: 'vibe', choices: { genre: ['adventure'] } };

const here = (more: object, values: object = picked) =>
  localStorage.setItem(KEY, JSON.stringify({ userId: 'kim', at: Date.now(), values, ...more }));
const kept = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
const copy = (version: string, days = 0, key = KEY) => ({
  unfinished: { version, savedAt: daysAgo(days), picks: { [key]: { step: 'talk', choices: {} } } },
});

beforeEach(() => localStorage.clear());

describe('what a device makes of the server’s copy (#5135)', () => {
  it('never lets a New Game that was only opened replace the maker’s game', () => {
    here({}, { step: 'genre', choices: {} });
    expect(takeUnfinished('kim', copy('a', 1))).toBe(true);
    expect(keptStep('kim')).toBe('talk');
  });

  it('keeps the later game by its last answer, not by its last visit', () => {
    here({ changedAt: Date.now() - 2 * DAY });
    expect(takeUnfinished('kim', copy('a', 1))).toBe(true);
    here({ changedAt: Date.now() });
    expect(takeUnfinished('kim', copy('a', 1))).toBe(false);
    expect(kept()).toMatchObject({ base: 'a', unsent: true, values: picked });
  });

  it('saves a game again that is only looked at, before its week on the server ends', () => {
    here({ base: 'a' });
    takeUnfinished('kim', copy('a'));
    expect(kept()).toMatchObject({ unsent: false });
    takeUnfinished('kim', copy('a', 5));
    expect(kept()).toMatchObject({ unsent: true, values: picked });
  });

  it('knows a game as ended although its only save was never answered', () => {
    here({ sent: ['a'] });
    expect(takeUnfinished('kim', { unfinished: null })).toBe(false);
    expect(takeUnfinished('kim', { unfinished: null, ended: 'a' })).toBe(true);
    expect(kept()).toBeNull();
  });

  it('goes on by itself beside the copy of another build', () => {
    here({ base: 'a' });
    expect(takeUnfinished('kim', copy('b', 0, 'ogm.newGame.2'))).toBe(false);
    expect(kept()).toMatchObject({ values: picked });
    expect(kept()).not.toHaveProperty('base');
  });
});
