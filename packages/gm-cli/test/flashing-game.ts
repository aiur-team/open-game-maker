import sharp from 'sharp';

import { judgePlay } from '../src/qa-play-check.js';
import { burst, measureInput, settledBaseline } from '../src/qa-play-motion.js';

export type FlashingGame = {
  width: number;
  height: number;
  /** The stick moves the hero; false is the frozen copy. */
  moves: boolean;
  /** Milliseconds into the game when the check starts: where its shots land between the flashes. */
  phase: number;
  /** The flash's colour and how much of it covers the scene at its peak. */
  colour?: readonly [number, number, number];
  strength?: number;
  /** Milliseconds from one flash to the next, on average, and how long one takes to fade. */
  every?: number;
  fade?: number;
  /** How long one screenshot takes. */
  shotMs?: number;
  /** A torch that flickers by itself. */
  torch?: boolean;
};

const [FLOOR, STRIPE, HERO, LIT, UNLIT] = [
  [58, 42, 32],
  [125, 95, 71],
  [232, 240, 255],
  [255, 204, 51],
  [122, 42, 16],
] as const;

/**
 * A room with a hero of about 1% of the frame and a full-screen flash that fades out, again and again, on a clock only
 * `wait` and `shot` move: the same phase always gives the same shots.
 */
function flashingGame(game: FlashingGame) {
  const { width, height, moves, phase, colour = [150, 90, 255], strength = 0.8 } = game;
  const { every = 1_400, fade = 350, shotMs = 40, torch = false } = game;
  let [now, heldAt] = [phase, Infinity];
  const side = Math.round(Math.sqrt(width * height) / 10);
  const flash = () => {
    // Uneven gaps, as a storm has: each flash comes up to 30% early or late.
    const round = Math.floor(now / every);
    const since = (index: number) => now - (index + 0.3 * Math.sin(index * 12.9898)) * every;
    const levels = [round - 1, round, round + 1].map(since).filter((ms) => ms >= 0);
    return strength * Math.max(0, 1 - Math.min(...levels) / fade);
  };
  const frame = () => {
    const light = flash();
    const travelled = moves && now > heldAt ? Math.min(width * 0.45, ((now - heldAt) / 1_000) * side * 2) : 0;
    const [hx, hy] = [width * 0.2 + travelled, height * 0.5];
    const lit = Math.floor(now / 170) % 2 === 0;
    const pixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y += 1)
      for (let x = 0; x < width; x += 1) {
        let base: readonly number[] = Math.floor(y / 16) % 2 ? STRIPE : FLOOR;
        if (x >= hx && x < hx + side && y >= hy && y < hy + side) base = HERO;
        else if (torch && x >= width * 0.8 && x < width * 0.8 + side && y >= 16 && y < 16 + side)
          base = lit ? LIT : UNLIT;
        // The flash lights the room, not the HUD band along the bottom: it changes about 84% of the frame.
        const tint = y < height * 0.84 ? light : 0;
        for (let channel = 0; channel < 3; channel += 1)
          pixels[(y * width + x) * 3 + channel] = base[channel]! * (1 - tint) + colour[channel]! * tint;
      }
    return sharp(pixels, { raw: { width, height, channels: 3 } })
      .png({ compressionLevel: 0 })
      .toBuffer();
  };
  const wait = async (ms: number) => void (now += ms);
  const shot = async () => {
    const png = await frame();
    now += shotMs;
    return png;
  };
  return { wait, shot, hold: () => (heldAt = now) };
}

/** Plays the game as the command does: the idle baseline, then the stick held through ten shots, then the verdict. */
export async function playFlashing(game: FlashingGame) {
  const { wait, shot, hold } = flashingGame(game);
  const baseline = await settledBaseline(shot, wait, []);
  hold();
  await wait(800);
  const walk = [await shot(), ...(await burst(shot, wait, 9))];
  const { idleChange, idlePeak, idleTravel } = baseline;
  const measured = {
    ...{ idleChange, idlePeak, idleTravel, unsettled: !baseline.settled, restless: !baseline.still },
    ...(await measureInput(baseline, walk, [])),
  };
  const judge = (requireInputEvidence: boolean) => {
    const judged = judgePlay(
      {
        bridgeState: 'ready',
        trace: [{ ms: 4_000, dir: 'in', t: 'load.frame', n: 1 }],
        bootMs: 4_100,
        tryAgain: false,
        tapPath: ['Play'],
        frameStddev: 18,
        input: 'stick',
        expectsStick: true,
        ...measured,
      },
      [],
      { requireInputEvidence },
    );
    return [...judged.failures, ...(judged.unverifiedInput ? [judged.unverifiedInput] : [])];
  };
  /* What stops a pass: in a plain check, and in a release check. */
  return { measured, plain: judge(false), release: judge(true) };
}
