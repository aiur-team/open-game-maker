import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { changedShare, judgePlay, type PlayObservation } from '../src/qa-play-check.js';
import { patchTravel, settledBaseline } from '../src/qa-play-motion.js';

/* A small room (RestoreBound's bedroom): a striped floor, a flickering torch and a hero about 1% of the frame. */
const SIZE = 192;
const room = (hero: number | null, torch: boolean, light = 1) =>
  sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#000000' } })
    .composite([
      ...Array.from({ length: 12 }, (_, row) => ({
        input: {
          create: { width: SIZE, height: 16, channels: 3 as const, background: row % 2 ? '#3a2a20' : '#7d5f47' },
        },
        left: 0,
        top: row * 16,
      })),
      // The torch flickers on its own: about 0.7% of the frame changes in every window.
      {
        input: { create: { width: 16, height: 16, channels: 3 as const, background: torch ? '#ffcc33' : '#7a2a10' } },
        left: 160,
        top: 20,
      },
      ...(hero === null
        ? []
        : [
            {
              input: { create: { width: 19, height: 19, channels: 3 as const, background: '#e8f0ff' } },
              left: hero,
              top: 96,
            },
          ]),
    ])
    .png()
    .toBuffer()
    .then((png) => (light === 1 ? png : sharp(png).linear(light, 0).png().toBuffer()));

/* A black hold, then the room fading in over a few shots: what RestoreBound shows after its tap path. */
const fadeIn = async () => [
  ...(await Promise.all([0, 0].map(() => room(null, false, 0)))),
  ...(await Promise.all([0.2, 0.4, 0.6, 0.8].map((light, index) => room(40, index % 2 === 0, light)))),
];

const verdict = (observation: Partial<PlayObservation>) =>
  judgePlay({
    bridgeState: 'ready',
    trace: [{ ms: 4_000, dir: 'in', t: 'load.frame', n: 1 }],
    bootMs: 4_100,
    tryAgain: false,
    tapPath: ['Play'],
    frameStddev: 18,
    idleChange: null,
    inputChange: null,
    input: 'stick',
    expectsStick: true,
    ...observation,
  });

/** Runs the baseline over `before`, then measures the two input shots as the command does. */
async function play(before: Buffer[], idleFrame: () => Promise<Buffer>, mid: Buffer, moved: Buffer, stillMs = 1_000) {
  let shots = 0;
  const baseline = await settledBaseline(
    async () => (shots++ < before.length ? before[shots - 1]! : idleFrame()),
    async () => undefined,
    [],
    { stillMs },
  );
  const measured: Partial<PlayObservation> = {
    idleChange: baseline.idleChange,
    idlePeak: baseline.idlePeak,
    unsettled: !baseline.settled,
    restless: !baseline.still,
    idleTravel: baseline.idleTravel,
    inputChange: await changedShare(baseline.idle, moved, [], baseline.area),
    inputTravel: await patchTravel(baseline.idle, mid, moved, [], baseline.area),
  };
  return { baseline, measured, judged: verdict(measured) };
}

describe('qa play-check movement (#4382)', () => {
  it('waits out a fade-in, then passes a small hero walking', async () => {
    let flicker = 0;
    const { baseline, judged } = await play(
      await fadeIn(),
      () => room(40, flicker++ % 2 === 0),
      await room(60, false),
      await room(80, true),
    );
    expect(baseline.still).toBe(true);
    expect(baseline.idleChange).toBeLessThan(0.02);
    expect(judged.failures).toEqual([]);
    // Without the wait the fade is measured as idle and the walk cannot beat it: the RestoreBound failure.
    flicker = 0;
    const early = await play(
      await fadeIn(),
      () => room(40, flicker++ % 2 === 0),
      await room(60, false),
      await room(80, true),
      0,
    );
    expect(early.baseline.idleChange).toBeGreaterThan(0.25);
  });

  it('fails a fade-in whose stick then does nothing', async () => {
    let flicker = 0;
    const { judged } = await play(
      await fadeIn(),
      () => room(40, flicker++ % 2 === 0),
      await room(40, false),
      await room(40, true),
    );
    expect(judged.failures).toEqual([
      expect.stringMatching(/^one stick did not change the frame \(idle 1%, input 1%/u),
    ]);
  });

  it('does not count a full-frame flash on input as movement', async () => {
    const white = await sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#ffffff' } })
      .png()
      .toBuffer();
    const { judged } = await play([], () => room(40, false), white, white);
    expect(judged.failures).toEqual([
      'one stick changed the whole frame at once, not a moving part of it (idle 0%, input 99%)',
    ]);
  });

  it('passes a hero of about 1% of the frame next to a flickering torch', async () => {
    let flicker = 0;
    const idle = () => room(40, flicker++ % 2 === 0);
    const [mid, moved] = await Promise.all([room(52, true), room(64, false)]);
    const { measured, judged } = await play([], idle, mid, moved);
    expect(judged.failures).toEqual([]);
    // The hero's step alone is too small for the share rules over the torch's own flicker: only its travel passes.
    expect(verdict({ ...measured, inputTravel: 0 }).failures).toEqual([
      expect.stringMatching(/^one stick did not change the frame/u),
    ]);
  });

  it('does not credit the stick with a sprite that walks by itself while idle', async () => {
    let step = 0;
    const walker = () => room(20 + 12 * (step++ % 10), false);
    const { baseline, judged } = await play([], walker, await room(52, false), await room(64, false));
    expect(baseline.idleTravel).toBeGreaterThan(0);
    expect(judged.failures).toHaveLength(1);
  });

  it('reports a picture that never stands still', async () => {
    let flicker = 0;
    const { baseline, judged } = await play(
      [],
      () => room(40 + (flicker++ % 2) * 40, false),
      await room(40, false),
      await room(40, false),
    );
    expect(baseline.still).toBe(false);
    expect(judged.failures[0]).toContain('never still');
  });
});
