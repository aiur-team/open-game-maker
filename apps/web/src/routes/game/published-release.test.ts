import { describe, expect, it } from 'vitest';
import { getRunningReleaseId } from './published-release';

describe('getRunningReleaseId', () => {
  const launch = {
    id: 'launched-release',
    gameId: 'game',
    buildId: 'build',
  };
  const result = { available: true, modified: true, value: launch } as const;
  const polled = { id: 'polled-release', gameId: 'game', buildId: 'build' };

  it('prefers the actual launch release over a newer publication of the same build', () => {
    expect(getRunningReleaseId('game', 'build', result, polled)).toBe('launched-release');
  });

  it('uses the polled release for a matching creator build', () => {
    expect(getRunningReleaseId('game', 'build', undefined, polled)).toBe('polled-release');
  });

  it('requires matching game and build identities', () => {
    expect(getRunningReleaseId('other-game', 'build', result, polled)).toBeUndefined();
    expect(getRunningReleaseId('game', 'other-build', result, polled)).toBeUndefined();
  });
});
