import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { changedShare, judgePlay, type PlayObservation } from '../src/qa-play-check.js';
import { burstTravel, measureInput, settledBaseline } from '../src/qa-play-motion.js';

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

/** Runs the baseline over `before`, then measures the shots taken while the stick is held as the command does. */
async function play(before: Buffer[], idleFrame: () => Promise<Buffer>, walk: Buffer[], stillMs = 1_000) {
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
    ...(await measureInput(baseline, walk, [])),
  };
  return { baseline, measured, judged: verdict(measured) };
}

/** The hero walking right from x = 40, 12 px a shot, next to the flickering torch. */
const walking = (frames = 6) =>
  Promise.all(Array.from({ length: frames }, (_, step) => room(52 + 12 * step, step % 2 === 0)));
const flickering = () => {
  let flicker = 0;
  return () => room(40, flicker++ % 2 === 0);
};

describe('qa play-check movement (#4382)', () => {
  it('waits out a fade-in, then passes a small hero walking', async () => {
    const { baseline, judged } = await play(await fadeIn(), flickering(), await walking());
    expect(baseline.still).toBe(true);
    expect(baseline.idleChange).toBeLessThan(0.02);
    expect(judged.failures).toEqual([]);
    // Without the wait the fade is measured as idle and the walk cannot beat it: the RestoreBound failure.
    const early = await play(await fadeIn(), flickering(), await walking(), 0);
    expect(early.baseline.idleChange).toBeGreaterThan(0.25);
  });

  it('fails a fade-in whose stick then does nothing', async () => {
    const idle = flickering();
    const { judged } = await play(await fadeIn(), flickering(), await Promise.all(Array.from({ length: 6 }, idle)));
    expect(judged.failures).toEqual([
      expect.stringMatching(/^one stick did not change the frame \(idle 1%, input 1%/u),
    ]);
  });

  it('does not count a full-frame flash on input as movement', async () => {
    const white = await sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#ffffff' } })
      .png()
      .toBuffer();
    const { judged } = await play([], () => room(40, false), Array<Buffer>(6).fill(white));
    expect(judged.failures).toEqual([
      'one stick changed the whole frame at once, not a moving part of it (idle 0%, input 99%)',
    ]);
  });

  it('passes a hero of about 1% of the frame next to a flickering torch', async () => {
    const { measured, judged } = await play([], flickering(), await walking());
    expect(judged.failures).toEqual([]);
    // The hero's step alone is too small for the share rules over the torch's own flicker: only its travel passes.
    expect(verdict({ ...measured, inputTravel: 0 }).failures).toEqual([
      expect.stringMatching(/^one stick did not change the frame/u),
    ]);
  });

  // RestoreBound's storm washes the whole room purple every second or two, while the hero walks.
  it('still sees the hero walk through a lightning flash', async () => {
    const walk = await walking(10);
    walk[2] = await room(76, true, 1.6);
    const { judged } = await play([], flickering(), walk);
    expect(judged.failures).toEqual([]);
  });

  it('does not credit the stick with a sprite that walks by itself while idle', async () => {
    let step = 0;
    const walker = () => room(20 + 12 * (step++ % 10), false);
    const { baseline, judged } = await play([], walker, await walking());
    expect(baseline.idleTravel).toBeGreaterThanOrEqual(1.5);
    expect(judged.failures).toEqual([expect.stringMatching(/^one stick did not change the frame/)]);
  });
});

/** Wide colour columns scrolled left by `offset` px: the view of a camera that follows the player. */
const view = (offset: number) =>
  sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#000000' } })
    .composite(
      Array.from({ length: 16 }, (_, column) => ({
        input: {
          create: { width: 16, height: SIZE, channels: 3 as const, background: COLUMNS[column % 4]! },
        },
        left: column * 16 - offset,
        top: 0,
      })).filter(({ left }) => left >= 0 && left + 16 <= SIZE),
    )
    .png()
    .toBuffer();
const COLUMNS = ['#3a2a20', '#d8c8a0', '#5a8a3a', '#a03030'];

describe('qa play-check camera (#4382)', () => {
  // A camera that follows the player scrolls the whole view while the stick is held: that is movement, not a flash.
  it('passes a camera scrolling the whole view with the stick', async () => {
    const scrolling = await Promise.all(Array.from({ length: 6 }, (_, step) => view(16 + 16 * step)));
    const { measured, judged } = await play([], () => view(0), scrolling);
    expect(measured.inputChange).toBeGreaterThanOrEqual(0.95);
    expect(judged.failures).toEqual([]);
  });

  it('does not credit the stick with a view that scrolls by itself', async () => {
    let step = 0;
    const drifting = () => view(16 * (step++ % 4));
    const scrolling = await Promise.all(Array.from({ length: 6 }, (_, index) => view(16 * ((index + 1) % 4))));
    const { measured, judged } = await play([], drifting, scrolling);
    expect(measured.scrolled).toBe(false);
    expect([...judged.failures, judged.unverifiedInput].filter(Boolean)).not.toEqual([]);
  });

  it('gives no travel to a sprite that jumps once or shakes back and forth', async () => {
    const area = { left: 0, top: 0, width: SIZE, height: SIZE };
    const jump = await Promise.all([40, 40, 76, 76, 76, 76].map((x) => room(x, false)));
    const shake = await Promise.all([40, 52, 40, 52, 40, 52].map((x) => room(x, false)));
    expect((await burstTravel(jump, [], area)).travel).toBe(0);
    expect((await burstTravel(shake, [], area)).travel).toBe(0);
  });

  it('counts an animation that shows only in the idle burst in the idle peak', async () => {
    const [dark, lit] = await Promise.all([room(40, false), room(40, true)]);
    let shots = 0;
    // stillMs 0: shots 1-4 are the baseline and its peak windows, 5-14 the idle burst.
    const blink = async () => ((shots += 1) > 6 && shots % 2 ? lit : dark);
    const baseline = await settledBaseline(blink, async () => undefined, [], { stillMs: 0 });
    expect(baseline.idlePeak).toBeGreaterThan(0.005);
  });

  // RestoreBound's storm wash fades out over a few shots: dozens of specks cross the threshold all over the room.
  it('gives no travel to specks all over the frame, even drifting one way', async () => {
    const area = { left: 0, top: 0, width: SIZE, height: SIZE };
    const specks = (shift: number) =>
      sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#202020' } })
        .composite(
          Array.from({ length: 12 }, (_, index) => ({
            input: { create: { width: 8, height: 8, channels: 3 as const, background: '#e0e0e0' } },
            left: 8 + (index % 4) * 44 + shift,
            top: 16 + Math.floor(index / 4) * 60,
          })),
        )
        .png()
        .toBuffer();
    const shots = await Promise.all([0, 4, 8, 12, 16].map(specks));
    expect((await burstTravel(shots, [], area)).travel).toBe(0);
  });

  it('gives no travel to a long edge sliding across, as a shaking wall makes', async () => {
    const area = { left: 0, top: 0, width: SIZE, height: SIZE };
    const edge = (left: number) =>
      sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#202020' } })
        .composite([
          { input: { create: { width: 8, height: 160, channels: 3, background: '#e0e0e0' } }, left, top: 16 },
        ])
        .png()
        .toBuffer();
    const shots = await Promise.all([40, 44, 48, 52, 56].map(edge));
    expect((await burstTravel(shots, [], area)).travel).toBe(0);
  });

  it('gives no travel to lights far apart that come on one after another', async () => {
    const area = { left: 0, top: 0, width: SIZE, height: SIZE };
    const lights = (count: number) =>
      sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#202020' } })
        .composite(
          [16, 80, 144].slice(0, count).map((left) => ({
            input: { create: { width: 16, height: 16, channels: 3 as const, background: '#ffcc33' } },
            left,
            top: 88,
          })),
        )
        .png()
        .toBuffer();
    const shots = await Promise.all([0, 1, 2, 3].map(lights));
    expect(await burstTravel(shots, [], area)).toMatchObject({ travel: 0, peak: expect.any(Number) });
  });
});

describe('qa play-check picture noise (#4382)', () => {
  // A slow walker moves a cell in the whole wait, as little as a camera nudge: the share rules still see it.
  it('passes a big sprite that walks slowly', async () => {
    const floor = await room(null, false);
    const block = (left: number) =>
      sharp(floor)
        .composite([
          { input: { create: { width: 40, height: 120, channels: 3, background: '#f0f0f0' } }, left, top: 36 },
        ])
        .png()
        .toBuffer();
    const walk = await Promise.all(Array.from({ length: 10 }, () => block(62)));
    const { measured, judged } = await play([], () => block(60), walk);
    expect(measured.inputTravel).toBe(0);
    expect(judged.failures).toEqual([]);
  });

  // RestoreBound's camera settles by a pixel or less now and then while idle: every edge in the room changes a little.
  it('does not count the whole room nudged by a pixel or less', async () => {
    const stripes = await sharp({ create: { width: SIZE * 4, height: SIZE * 4, channels: 3, background: '#000000' } })
      .composite(
        Array.from({ length: 12 }, (_, row) => ({
          input: {
            create: { width: SIZE * 4, height: 64, channels: 3 as const, background: row % 2 ? '#202020' : '#e0e0e0' },
          },
          left: 0,
          top: row * 64,
        })),
      )
      .png()
      .toBuffer();
    const nudged = async (px: number) =>
      sharp(
        await sharp(stripes)
          .extend({ top: px, background: '#000000' })
          .extract({ left: 0, top: 0, width: SIZE * 4, height: SIZE * 4 })
          .toBuffer(),
      )
        .resize(SIZE, SIZE)
        .png()
        .toBuffer();
    const still = await nudged(0);
    // Half a pixel and a pixel and a half; only the black row the shift pulls in at the top edge is left.
    expect(await changedShare(still, await nudged(2), [], undefined, true)).toBeLessThan(0.015);
    expect(await changedShare(still, await nudged(6), [], undefined, true)).toBeLessThan(0.015);
  });

  it('reports a picture that never stands still', async () => {
    let flicker = 0;
    const jumpy = () => room(40 + (flicker++ % 2) * 40, false);
    const { baseline, judged } = await play([], jumpy, Array<Buffer>(6).fill(await room(40, false)));
    expect(baseline.still).toBe(false);
    expect(judged.failures[0]).toContain('never still');
  });
});
