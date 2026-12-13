import { describe, expect, it, vi } from 'vitest';

import { handleGameEvent, parseAchievementUpdate } from './achievements';

describe('game achievements', () => {
  it('marks draft achievement toasts as tests', () => {
    const toast = vi.fn();

    handleGameEvent('achievement', { op: 'award', key: 'find-key', title: 'Found the key' }, 'draft', toast);

    expect(toast).toHaveBeenCalledWith('Found the key (test)');
  });

  it('ignores non-achievement game events', () => {
    const toast = vi.fn();
    handleGameEvent('analytics', { key: 'find-key' }, 'published', toast);
    expect(toast).not.toHaveBeenCalled();
  });

  it('keeps legacy achievement keys and ignores invalid updates', () => {
    expect(parseAchievementUpdate('find-key')).toEqual({ op: 'award', key: 'find-key' });
    expect(parseAchievementUpdate({ op: 'progress', key: 'find-key', value: Infinity })).toBeUndefined();
    expect(parseAchievementUpdate({ op: 'progress', key: 'find-key', value: -1 })).toBeUndefined();
    expect(parseAchievementUpdate({ op: 'award', key: ' '.repeat(65) })).toBeUndefined();
    expect(parseAchievementUpdate({ op: 'unknown', key: 'find-key' })).toBeUndefined();
  });
});
