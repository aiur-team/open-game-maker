import { engines, type Board } from '@blobs/features/rules/index.js';

import type { BlobsSample } from '../report.js';
import { percentile } from './stats.js';

let ticks = 0;
let rulesMs = 0;
let searches: number[] = [];
let earliestLockTicks = Infinity;
let deadlineMisses = 0;
let measuredDeadlines = 0;
let sampleClock: (() => void) | undefined;

export function resetMetrics(readClock: () => void): void {
  ticks = 0;
  rulesMs = 0;
  searches = [];
  earliestLockTicks = Infinity;
  deadlineMisses = 0;
  measuredDeadlines = 0;
  sampleClock = readClock;
}

export function recordRules(ms: number): void {
  rulesMs += ms;
  ticks++;
}

export function recordCpuFrame(ms: number, board: Board): void {
  // The spike classified CPU frame calls over 0.5 ms as searches.
  if (ms <= 0.5) return;
  // Probe while the match is running, outside the timed search call.
  if (searches.length === 0) sampleClock?.();
  searches.push(ms);

  // Measure the remaining passive fall and lock time on an independent copy.
  // The clone and simulation are outside both measured calls.
  const engine = engines[board.style];
  const copy = engine.create({ visible: { cols: board.state.cols, rows: board.state.rows } }, 777, 1);
  engine.restore(copy, engine.capture(board));
  engine.gateSpawn?.(copy, true);
  for (let tick = 0; tick < 6000; tick++) {
    if (copy.state.active.length === 0 || copy.state.toppedOut) {
      earliestLockTicks = Math.min(earliestLockTicks, tick);
      measuredDeadlines++;
      if (ms > (tick * 1000) / 60) deadlineMisses++;
      return;
    }
    engine.step(copy);
  }
}

export function measurements(): Pick<
  BlobsSample,
  'ticks' | 'rulesMsPerTick' | 'search' | 'placementBudgetMs' | 'deadlineMisses'
> {
  return {
    ticks,
    rulesMsPerTick: rulesMs / ticks,
    search: {
      samples: searches.length,
      p50Ms: searches.length ? percentile(searches, 0.5) : null,
      p90Ms: searches.length ? percentile(searches, 0.9) : null,
      maxMs: searches.length ? Math.max(...searches) : null,
    },
    placementBudgetMs: Number.isFinite(earliestLockTicks) ? (earliestLockTicks * 1000) / 60 : null,
    deadlineMisses: measuredDeadlines > 0 && measuredDeadlines === searches.length ? deadlineMisses : null,
  };
}
