import { ReplayRecorder, replayFingerprint } from '@gm/host';
import { describe, expect, it, vi } from 'vitest';

import * as server from '../src/server.js';
import { replaySession, replaySessionBuild, type SessionReplayHooks } from '../src/session-replay.js';

function harness() {
  let tick = 0;
  let count = 0;
  const hooks: SessionReplayHooks = {
    async setSeed() {},
    async restore(state, restoredTick) {
      count = (state as { count: number }).count;
      tick = restoredTick ?? 0;
    },
    async renderAt(ms) {
      tick = Math.floor((ms + 1e-9) / (1000 / 60));
    },
    async inject() {
      count += 1;
    },
    async text() {
      return { tick, state: { count } };
    },
  };
  return hooks;
}

describe('replaySession', () => {
  it('rejects a non-replayable record before starting the game server', async () => {
    const serve = vi.spyOn(server, 'serveStatic').mockRejectedValue(new Error('unexpected game startup'));
    try {
      const recorder = new ReplayRecorder(
        {
          game: 'demo',
          buildId: 'build-1',
          seed: 42,
          mode: 'play',
          device: { w: 390, h: 844, dpr: 2 },
          replayable: false,
        },
        { w: 390, h: 844, dpr: 2 },
      );
      await expect(replaySessionBuild(recorder.capture(), { dist: 'unused' })).rejects.toThrow(
        'replay is marked non-replayable',
      );
      expect(serve).not.toHaveBeenCalled();
    } finally {
      serve.mockRestore();
    }
  });

  it('replays ticked frames from a keyframe and verifies state fingerprints', async () => {
    const recorder = new ReplayRecorder(
      {
        game: 'demo',
        buildId: 'build-1',
        seed: 42,
        mode: 'play',
        device: { w: 390, h: 844, dpr: 2 },
        replayable: true,
      },
      { w: 390, h: 844, dpr: 2 },
    );
    recorder.keyframe(10, { count: 0 });
    recorder.input({ playerIndex: 0, tick: 11, source: 'keyboard', actions: { collect: true } });
    const expected = { count: 1 };
    recorder.keyframe(12, expected);

    await expect(replaySession(recorder.capture(), harness())).resolves.toEqual({ matched: 2, checked: 2 });
    expect(replayFingerprint(expected)).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('stops at the first mismatched keyframe', async () => {
    const recorder = new ReplayRecorder(
      {
        game: 'demo',
        buildId: 'build-1',
        seed: 42,
        mode: 'play',
        device: { w: 390, h: 844, dpr: 2 },
        replayable: true,
      },
      { w: 390, h: 844, dpr: 2 },
    );
    recorder.keyframe(0, { count: 0 });
    recorder.keyframe(1, { count: 1 });
    const result = await replaySession(recorder.capture(), harness());
    expect(result).toMatchObject({ matched: 1, checked: 2, mismatch: { tick: 1 } });
  });
});
