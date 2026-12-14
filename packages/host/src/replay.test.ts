import { describe, expect, it } from 'vitest';

import { parseReplay, replayFingerprint, ReplayRecorder } from './replay.js';

describe('ReplayRecorder', () => {
  it('captures input, keyframes, events, viewport and stable state fingerprints', () => {
    const recorder = new ReplayRecorder(
      {
        game: 'blobs',
        buildId: 'build-1',
        seed: 17,
        mode: 'endless',
        device: { w: 0, h: 0, dpr: 1 },
        replayable: true,
      },
      { w: 320, h: 640, dpr: 2 },
    );
    const input = { playerIndex: 0, tick: 9, source: 'touch' as const, actions: { jump: true } };
    recorder.input(input);
    input.actions.jump = false;
    recorder.keyframe(10, { score: 4, player: { y: 2, x: 1 } }, { seed: 17, state: 0x1234 });
    recorder.event(11, 'checkpoint', { id: 'start' });
    recorder.resize({ w: 640, h: 360, dpr: 1 });

    const replay = recorder.capture();
    expect(replay.meta.device).toEqual({ w: 640, h: 360, dpr: 1 });
    expect(replay.inputs[0]?.frame).toMatchObject({ actions: { jump: true } });
    expect(replay.keyframes[0]?.fingerprint).toBe(replayFingerprint({ player: { x: 1, y: 2 }, score: 4 }));
    expect(replay.keyframes[0]?.rngState).toEqual({ seed: 17, state: 0x1234 });
    expect(replay.events).toEqual([{ tick: 11, kind: 'checkpoint', payload: null }]);
    expect(parseReplay(replay)).toEqual(replay);
  });

  it('keeps only the configured newest entries and rejects malformed replay data', () => {
    const recorder = new ReplayRecorder(
      { game: 'g', buildId: 'b', seed: 0, mode: 'play', device: { w: 1, h: 1, dpr: 1 }, replayable: false },
      { w: 1, h: 1, dpr: 1 },
      2,
    );
    for (let tick = 1; tick <= 3; tick += 1)
      recorder.input({ playerIndex: 0, tick, source: 'keyboard', actions: { go: tick > 1 } });
    expect(recorder.capture().inputs.map(({ tick }) => tick)).toEqual([2, 3]);
    expect(() => parseReplay({ ...recorder.capture(), version: 2 })).toThrow();
  });

  it('marks recordings without a state keyframe non-replayable and rejects mismatched input ticks', () => {
    const recorder = new ReplayRecorder(
      { game: 'g', buildId: 'b', seed: 0, mode: 'play', device: { w: 1, h: 1, dpr: 1 }, replayable: true },
      { w: 1, h: 1, dpr: 1 },
    );
    const recording = recorder.capture();
    expect(recording.meta.replayable).toBe(false);
    expect(() =>
      parseReplay({
        ...recording,
        meta: { ...recording.meta, replayable: true },
        keyframes: [{ tick: 0, state: {}, fingerprint: replayFingerprint({}) }],
        inputs: [{ tick: 3, frame: { playerIndex: 0, tick: 2, source: 'keyboard', actions: { go: true } } }],
      }),
    ).toThrow('recorded input tick must match its action frame');
  });

  it('requires an explicit determinism declaration as well as a keyframe', () => {
    const recorder = new ReplayRecorder(
      { game: 'g', buildId: 'b', seed: 0, mode: 'play', device: { w: 1, h: 1, dpr: 1 }, replayable: false },
      { w: 1, h: 1, dpr: 1 },
    );
    recorder.keyframe(0, { score: 0 });
    expect(recorder.capture().meta.replayable).toBe(false);

    recorder.declareDeterministic();

    expect(recorder.capture().meta.replayable).toBe(true);
  });

  it('fingerprints object keys independent of insertion order', () => {
    expect(replayFingerprint({ a: 1, b: { c: 2 } })).toBe(replayFingerprint({ b: { c: 2 }, a: 1 }));
  });

  it('discards a delayed keyframe that arrives after a newer snapshot', () => {
    const recorder = new ReplayRecorder(
      { game: 'g', buildId: 'b', seed: 0, mode: 'play', device: { w: 1, h: 1, dpr: 1 }, replayable: true },
      { w: 1, h: 1, dpr: 1 },
    );
    recorder.declareDeterministic();
    recorder.keyframe(20, { score: 2 });
    recorder.keyframe(10, { score: 1 });

    expect(recorder.capture().keyframes.map(({ tick }) => tick)).toEqual([20]);
  });

  it('starts after an evicted input gap and marks the shortened capture', () => {
    const recorder = new ReplayRecorder(
      { game: 'g', buildId: 'b', seed: 0, mode: 'play', device: { w: 1, h: 1, dpr: 1 }, replayable: true },
      { w: 1, h: 1, dpr: 1 },
      2,
    );
    recorder.declareDeterministic();
    recorder.keyframe(0, { score: 0 });
    for (let tick = 1; tick <= 3; tick += 1)
      recorder.input({ playerIndex: 0, tick, source: 'keyboard', actions: { go: true } });
    recorder.keyframe(4, { score: 4 });

    const replay = recorder.capture();
    expect(replay.meta).toMatchObject({ replayable: true, truncated: true });
    expect(replay.keyframes.map(({ tick }) => tick)).toEqual([4]);
    expect(replay.inputs).toEqual([]);
  });

  it('trims old keyframes to the attachment byte limit and marks truncation', () => {
    const recorder = new ReplayRecorder(
      { game: 'g', buildId: 'b', seed: 0, mode: 'play', device: { w: 1, h: 1, dpr: 1 }, replayable: true },
      { w: 1, h: 1, dpr: 1 },
    );
    recorder.declareDeterministic();
    recorder.keyframe(0, { blob: 'a'.repeat(35_000) });
    recorder.keyframe(60, { blob: 'b'.repeat(35_000) });

    const replay = recorder.capture();
    expect(replay.meta).toMatchObject({ replayable: true, truncated: true });
    expect(replay.keyframes.map(({ tick }) => tick)).toEqual([60]);
    expect(new TextEncoder().encode(JSON.stringify(replay)).byteLength).toBeLessThanOrEqual(48 * 1024);
  });

  it('returns a small non-replayable record when one keyframe exceeds the attachment limit', () => {
    const recorder = new ReplayRecorder(
      { game: 'g', buildId: 'b', seed: 0, mode: 'play', device: { w: 1, h: 1, dpr: 1 }, replayable: true },
      { w: 1, h: 1, dpr: 1 },
    );
    recorder.declareDeterministic();
    recorder.keyframe(0, { blob: 'x'.repeat(50_000) });

    const replay = recorder.capture();
    expect(replay.meta).toMatchObject({ replayable: false, truncated: true });
    expect(replay.keyframes).toEqual([]);
    expect(new TextEncoder().encode(JSON.stringify(replay)).byteLength).toBeLessThan(48 * 1024);
  });
});
