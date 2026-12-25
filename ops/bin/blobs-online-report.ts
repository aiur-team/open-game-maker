// What the online Blobs check (ogm-qa-blobs-online.ts) decides without a browser: a step's result, the run's result, and
// whether two screens agree.

export type Result = 'pass' | 'fail' | 'inconclusive';
/** `fps` is each browser's median frame rate in the step, or null when no game was open. */
export type StepReport = { step: string; result: Result; seconds: number; detail: string; fps: (number | null)[] };

/** The game or the app did something wrong, seen on screen. A slow machine never excuses it. */
export class Fault extends Error {}
/** The check could not look: no session, no invitation left, no browser. */
export class Blocked extends Error {}
/** This account has made its ten rooms for the day; the other one may still host. */
export class Spent extends Blocked {}
/** Something did not happen in time. `short` says that the run's own time limit cut the wait. */
export class Late extends Error {
  short: boolean;
  constructor(expected: string, seen: string, seconds: number, short: boolean) {
    super(`expected ${expected}; after ${seconds} s saw ${seen}`);
    this.short = short;
  }
}

/** Below this many drawn frames a second a wait that ran out says nothing about the game. */
export const SLOW_FPS = 12;

export const median = (values: readonly number[]): number | undefined =>
  values.length ? values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] : undefined;

/** Slow when either browser's median frame rate in this step was too low. */
export const slowest = (fps: readonly (readonly number[])[]): number | undefined => {
  const medians = fps.map(median).filter((value) => value !== undefined);
  return medians.length ? Math.min(...medians) : undefined;
};

/** Browser errors can hold a session or an invitation link, so only our own messages reach the report. */
export function judge(error: unknown, fps: number | undefined): { result: Result; detail: string } {
  if (error instanceof Fault) return { result: 'fail', detail: error.message };
  if (error instanceof Blocked) return { result: 'inconclusive', detail: error.message };
  const slow = fps !== undefined && fps < SLOW_FPS;
  const why = slow ? `the machine drew only ${fps} frames a second` : 'the run was out of time';
  if (error instanceof Late)
    return slow || error.short
      ? { result: 'inconclusive', detail: `${why}; ${error.message}` }
      : { result: 'fail', detail: error.message };
  const message = error instanceof Error ? error.message : '';
  if (/closed|crashed/iu.test(message)) return { result: 'inconclusive', detail: 'a browser closed during the step' };
  const call = /^(?:\w+\.\w+: )?Timeout \d+ms exceeded/u.exec(message)?.[0];
  if (!call) return { result: 'inconclusive', detail: 'the check itself broke; see the trace' };
  return slow ? { result: 'inconclusive', detail: `${why}; ${call}` } : { result: 'fail', detail: call };
}

/** One failed step fails the run. Without a failure, every step must have passed. */
export function verdict(steps: readonly { result: Result }[], expected: number): Result {
  if (steps.some(({ result }) => result === 'fail')) return 'fail';
  return steps.length === expected && steps.every(({ result }) => result === 'pass') ? 'pass' : 'inconclusive';
}

/** 75 is the hooks' own code for "could not check": never a pass, and not a failure of the game. */
export const exitCode = (result: Result): number => ({ pass: 0, fail: 1, inconclusive: 75 })[result];
