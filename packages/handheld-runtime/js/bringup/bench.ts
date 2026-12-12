import { nobleSigner } from '../../../device-sync/src/sign.js';

import { percentile } from './bench/stats.js';
import { isGameClockMeasured } from './report.js';
import type { BringupSteps, FrameBench } from './report.js';
import type { BringupMetrics } from './runtime.js';
import { runtime } from './runtime.js';

const CPU_TICKS = 60;
const OBJECTS_PER_TICK = 20_000;
export const FRAME_COUNT = 300;

export function calibrationClock({ clockMHz, msPerWorkUnit }: BringupSteps['cpu']): number {
  return clockMHz !== null && msPerWorkUnit !== null && isGameClockMeasured(clockMHz) ? clockMHz : 0;
}

/** The same object churn used for the emulation-harness calibration workload. */
export function runCpuBench(emulated: boolean): BringupSteps['cpu'] {
  let checksum = 0;
  const initial = runtime.sys.bringupMetrics();
  let midClockMHz: number | null = null;
  let elapsedMs = 0;
  let start = performance.now();
  for (let tick = 0; tick < CPU_TICKS; tick++) {
    if (tick === CPU_TICKS / 2 && !emulated) {
      // Exclude the clock probe's filesystem reads from the calibration.
      elapsedMs += performance.now() - start;
      midClockMHz = runtime.sys.bringupMetrics().clockMHz;
      start = performance.now();
    }
    const objects = [];
    for (let index = 0; index < OBJECTS_PER_TICK; index++) {
      objects.push({ x: index, y: (index * 17 + tick) & 255, live: (index & 7) !== 0 });
    }
    for (const object of objects) {
      if (object.live) checksum = (checksum + object.x + object.y) | 0;
    }
  }
  elapsedMs += performance.now() - start;
  const final = runtime.sys.bringupMetrics();
  const workUnits = final.workUnits - initial.workUnits;
  const clockMHz = initial.clockMHz;
  console.log(`CPU calibration checksum ${checksum}`);
  return {
    clockMHz: clockMHz !== null && clockMHz === midClockMHz && clockMHz === final.clockMHz ? Math.ceil(clockMHz) : null,
    msPerTick: elapsedMs / CPU_TICKS,
    workUnits,
    msPerWorkUnit: workUnits > 0 ? elapsedMs / workUnits : null,
  };
}

export function runSignBench(): BringupSteps['signMs'] {
  // Public test data. Never load or create a device identity.
  const signer = nobleSigner(new Uint8Array(32).fill(7));
  const message = new Uint8Array(256).fill(42);
  const samples: number[] = [];
  for (let index = 0; index < 20; index++) {
    message[0] = index;
    const start = performance.now();
    signer.sign(message);
    samples.push(performance.now() - start);
  }
  return { p50: percentile(samples, 0.5), max: Math.max(...samples) };
}

export async function runFrameBench(
  mode: FrameBench['mode'],
  clock: FrameBench['clock'],
  clockMHz: number | null,
  onFrame?: (frame: number, sample?: BringupMetrics) => void,
  emulated = false,
): Promise<FrameBench | null> {
  const presenter = runtime.sys.bringupMetrics();
  const { width, height } = runtime.canvas;
  const [outputWidth, outputHeight] = mode.split('x').map(Number);
  const scale = mode === '640x480' ? 2 : 1;
  if (
    !emulated &&
    (presenter.presenter === 'none' ||
      presenter.scale !== scale ||
      width * scale !== outputWidth ||
      height * scale !== outputHeight ||
      outputWidth > presenter.width ||
      outputHeight > presenter.height)
  ) {
    return null;
  }

  const ctx = runtime.canvas.getContext('2d');
  const sprite = await runtime.loadImage('bench/sprite.png');
  const samples: number[] = [];
  let previous: number | undefined;
  let frame = 0;
  let midClockMHz: number | null = null;

  // The native presenter writes after each RAF callback returns. Measuring
  // from one RAF callback to the next includes both drawing and presentation.
  await new Promise<void>((resolve) => {
    const draw = () => {
      const now = performance.now();
      if (previous !== undefined) samples.push(now - previous);
      if (frame === FRAME_COUNT) {
        resolve();
        return;
      }
      previous = now;
      ctx.clearRect(0, 0, width, height);
      for (let index = 0; index < 300; index++) {
        const x = (index * 41 + frame * (1 + (index % 3))) % (width - 15);
        const y = (index * 23 + frame * (1 + (index % 5))) % (height - 15);
        ctx.drawImage(sprite, x, y);
      }
      let midpoint: BringupMetrics | undefined;
      if (frame === FRAME_COUNT / 2 && !emulated) {
        const probeStarted = performance.now();
        midpoint = runtime.sys.bringupMetrics();
        previous += performance.now() - probeStarted;
        midClockMHz = midpoint.clockMHz;
      }
      onFrame?.(frame, midpoint);
      frame++;
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  });

  // A dropped or substituted presenter invalidates the full sample.
  const finalPresenter = runtime.sys.bringupMetrics();
  if (
    emulated ||
    finalPresenter.presenter !== presenter.presenter ||
    finalPresenter.scale !== presenter.scale ||
    finalPresenter.width !== presenter.width ||
    finalPresenter.height !== presenter.height
  ) {
    return null;
  }
  return {
    mode,
    clock,
    clockMHz:
      clockMHz === null || midClockMHz === null || finalPresenter.clockMHz === null
        ? null
        : Math.ceil(Math.max(clockMHz, midClockMHz, finalPresenter.clockMHz)),
    p50Ms: percentile(samples, 0.5),
    p95Ms: percentile(samples, 0.95),
    fps: (1000 * samples.length) / samples.reduce((total, ms) => total + ms, 0),
  };
}
