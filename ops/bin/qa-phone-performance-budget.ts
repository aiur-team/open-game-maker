import type { QaTransfer } from '../../packages/gm-cli/src/qa-transfer.ts';

/**
 * What a player should get on a middle-class phone: game frame navigation to its first playable frame, in milliseconds.
 * The report names a load above it, but no verdict hangs on it: this computer's speed is not a phone's, and the second
 * load runs without the service worker that keeps a game on the device (#5052).
 */
export const BLOBS_LOAD_BUDGET_MS = { cold: 8_000, warm: 2_000 } as const;

export interface PhonePerformanceMeasurements {
  shell: { coldMs: number; warmMs: number; frameP95Ms: number };
  blobs: { coldMs: number; warmMs: number; frameP95Ms: number };
}

export type PartialPhonePerformanceMeasurements = {
  shell?: Partial<PhonePerformanceMeasurements['shell']> & PhoneMeasurementNotes;
  blobs?: Partial<PhonePerformanceMeasurements['blobs']> & PhoneMeasurementNotes;
};

type PhoneMeasurementNotes = { error?: PhoneMeasurementError; transfer?: QaTransfer };

export interface PhoneMeasurementError {
  step: string;
  message: string;
  screenshot: string | null;
}

/** A missing or invalid reading is a failed measurement, never a pass. */
export function invalidReadings(measurements: PartialPhonePerformanceMeasurements): string[] {
  const invalid: string[] = [];
  for (const surface of ['shell', 'blobs'] as const) {
    for (const metric of ['coldMs', 'warmMs', 'frameP95Ms'] as const) {
      const value = measurements[surface]?.[metric];
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
        invalid.push(`${surface} ${metric}: invalid measurement`);
    }
  }
  return invalid;
}

export function overPhoneLimit(measurements: PartialPhonePerformanceMeasurements): string[] {
  const over: string[] = [];
  for (const [run, limit] of Object.entries(BLOBS_LOAD_BUDGET_MS)) {
    const value = measurements.blobs?.[run === 'cold' ? 'coldMs' : 'warmMs'];
    if (typeof value === 'number' && Number.isFinite(value) && value > limit)
      over.push(`blobs ${run} load: ${Math.round(value)} ms exceeds ${limit} ms`);
  }
  return over;
}

/** Nearest-rank p95 from observed animation-frame intervals, in milliseconds. */
export function frameP95(intervals: number[]): number {
  if (!intervals.length || intervals.some((value) => !Number.isFinite(value) || value <= 0)) return NaN;
  const sorted = [...intervals].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1]!;
}

/** Keep earlier measurements when a later phase fails. */
export async function collectPhoneReport(
  measure: (
    onProgress: (value: PartialPhonePerformanceMeasurements) => void,
  ) => Promise<PartialPhonePerformanceMeasurements>,
) {
  let measurements: PartialPhonePerformanceMeasurements = {};
  let incomplete = false;
  try {
    measurements = await measure((progress) => {
      measurements = structuredClone(progress);
    });
  } catch {
    incomplete = true;
    for (const surface of ['shell', 'blobs'] as const) {
      const reading = (measurements[surface] ??= {});
      if (!reading.error && ['coldMs', 'warmMs', 'frameP95Ms'].some((metric) => !(metric in reading))) {
        reading.error = {
          step: 'startup or cleanup',
          message: 'Browser measurement could not complete',
          screenshot: null,
        };
      }
    }
  }
  const invalid = invalidReadings(measurements);
  return {
    measurements,
    invalid,
    overLimit: overPhoneLimit(measurements),
    incomplete: incomplete || invalid.length > 0,
  };
}
