import { describe, expect, it, vi } from 'vitest';

import { replayFingerprint, type ReplayRecord } from './replay.js';
import { replaySession } from './replay-runner.js';

function record(): ReplayRecord {
  return {
    version: 1,
    meta: {
      game: 'test',
      buildId: 'build-1',
      seed: 7,
      mode: 'main',
      device: { w: 320, h: 640, dpr: 1 },
      replayable: true,
    },
    inputs: [{ tick: 2, frame: { playerIndex: 0, tick: 2, source: 'keyboard', actions: { jump: true } } }],
    keyframes: [
      { tick: 0, state: { score: 0 }, rngState: { seed: 7, state: 19 }, fingerprint: replayFingerprint({ score: 0 }) },
      { tick: 3, state: { score: 1 }, fingerprint: replayFingerprint({ score: 1 }) },
    ],
    events: [],
  };
}

describe('replaySession', () => {
  it('restores the initial keyframe and seed, replays inputs, and checks later fingerprints', async () => {
    const order: string[] = [];
    const hooks = {
      restore: vi.fn(async (state: unknown, tick?: number) => {
        order.push(`restore:${JSON.stringify(state)}:${tick}`);
      }),
      setSeed: vi.fn(async (seed: number, state?: { seed: number; state: number }) => {
        order.push(`seed:${seed}:${state?.state}`);
      }),
      renderAt: vi.fn(async (ms: number) => {
        order.push(`render:${ms}`);
      }),
      inject: vi.fn(async (frame: { tick: number }) => {
        order.push(`input:${frame.tick}`);
      }),
      text: vi
        .fn<() => Promise<{ tick: number; state: unknown } | null>>()
        .mockResolvedValueOnce({ tick: 0, state: { score: 0 } })
        .mockResolvedValueOnce({ tick: 3, state: { score: 1 } }),
    };

    await expect(replaySession(record(), hooks)).resolves.toEqual({ matched: 2, checked: 2 });
    expect(order).toEqual([
      'restore:{"score":0}:0',
      'seed:7:19',
      'render:16.666666666666668',
      'input:2',
      'render:33.333333333333336',
      'render:50',
    ]);
  });

  it('returns the first mismatching keyframe with expected and actual fingerprints', async () => {
    const hooks = {
      restore: vi.fn(async () => undefined),
      setSeed: vi.fn(async () => undefined),
      renderAt: vi.fn(async () => undefined),
      inject: vi.fn(async () => undefined),
      text: vi.fn(async () => ({ tick: 0, state: { score: 99 } })),
    };

    await expect(replaySession(record(), hooks)).resolves.toEqual({
      matched: 0,
      checked: 1,
      mismatch: {
        tick: 0,
        expected: replayFingerprint({ score: 0 }),
        actual: replayFingerprint({ score: 99 }),
      },
    });
  });
});
