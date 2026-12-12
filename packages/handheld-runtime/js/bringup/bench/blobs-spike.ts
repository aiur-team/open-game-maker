import { RULESETS } from '@blobs/data/rulesets.js';
import { runHeadlessMatch } from '@blobs/features/cpu/autoplay.js';

import type { BlobsBench, BlobsSample } from '../report.js';
import { createBlobsClock } from './blobs-clock.js';
import { measurements, resetMetrics } from './blobs-metrics.js';

declare const BLOBS_SOURCE_REVISION: string;
declare const ogm: {
  fs: { writeAtomic(path: string, text: string): void };
  sys: {
    env(name: string): string | null;
    bringupMetrics(): { clockMHz: number | null };
  };
  exit(code: number): void;
};

const run = ogm.sys.env('OGM_RUN');
if (!run) throw new Error('Blobs spike requires OGM_RUN');
const emulated = ogm.sys.env('OGM_BRINGUP_EMULATED') === '1';
const execution = ogm.sys.env('OGM_BRINGUP_BLOBS_CPU') === '1' ? 'core-pinned' : 'serial';
const clock = createBlobsClock(() => ogm.sys.bringupMetrics().clockMHz, emulated);
const result: BlobsBench = {
  revision: BLOBS_SOURCE_REVISION,
  execution,
  clockMHz: null,
  samples: [],
};

const styles = ['colour-pair', 'tetromino'] as const;

function measureCase(style: BlobsSample['style'], level: BlobsSample['level'], roundTickLimit: number): void {
  const rulesets = RULESETS.filter((ruleset) => ruleset.style === style);
  resetMetrics(clock.sample);
  clock.sample();
  const summary = runHeadlessMatch({
    seats: [
      { seat: 0, controller: 'script', script: {} },
      { seat: 1, controller: level },
    ],
    rulesets,
    roundSeed: 777,
    rounds: 1,
    maxTicksPerRound: roundTickLimit,
  });
  clock.sample();
  const sample: BlobsSample = { style, level, roundTickLimit, stalled: summary.stalled, ...measurements() };
  const existing = result.samples.findIndex((row) => row.style === style && row.level === level);
  if (existing < 0) result.samples.push(sample);
  else result.samples[existing] = sample;
  result.clockMHz = clock.clockMHz;
  // Retain each case and its limit even if the diagnostic times out later.
  ogm.fs.writeAtomic(`${run}/blobs-spike.json`, JSON.stringify(result));
  console.log(`Blobs spike: ${style} CPU ${level}, ${sample.ticks} ticks (round limit ${roundTickLimit})`);
}

// Collect an early-game sample for every preset first. Then run the full
// research match at the MVP levels while the device time budget remains.
for (const level of [1, 2, 3, 4, 5] as const) {
  for (const style of styles) measureCase(style, level, emulated ? 96 : 360);
}
if (!emulated) {
  for (const level of [1, 2, 3] as const) {
    for (const style of styles) measureCase(style, level, 6000);
  }
}
ogm.exit(0);
