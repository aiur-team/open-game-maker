import { judgePlay, type PlayObservation, type PlayVerdict } from './qa-play-check.js';
import { classifyPlayFrameRate, RENDERER_STARVED } from './qa-play-frame-rate.js';
import { stuckAfterReturn } from './qa-play-return.js';

/** `inconclusive-host`: the host could not run the play; it is neither a pass nor a game failure (#2150). */
export type PlayCheckVerdict = 'pass' | 'fail' | 'inconclusive-host';

/* Stops where the host withheld what the play needs. Other check/host stops (a tap, a mode, a fetch) can be the game's. */
export const BROWSER_SETUP_STOP = 'check/host problem: browser setup:';
export const BUILD_FETCH_STOP = 'check/host problem: published build fetch unavailable:';
export const HOST_STOPS = [
  'check/host problem: capture slot:',
  'check/host problem: browser launch:',
  BROWSER_SETUP_STOP,
  BUILD_FETCH_STOP,
];

/** The device a play ran on, so a pass says which phone profile it proves. */
export type PlayDevice = {
  profile: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  browser: 'webkit';
  isMobile: boolean;
  hasTouch: boolean;
};

/** Why the host could not run the play: its load, its frame rate and its renderer. */
export type HostEvidence = {
  reason: string;
  loadAverage: number;
  cpus: number;
  frameCount: number | null;
  renderer: string | null;
};

/** Where the game failed: the step that failed and the stills taken. */
export type GameEvidence = { step: string | null; reason: string; stills: string[] };

/** One viewport's play: what was played, where, along which path, and the evidence behind its verdict. */
export type PlayRecord = {
  verdict: PlayCheckVerdict;
  build: { gameId: string; buildId: string; corePin: string | null };
  device: PlayDevice;
  path: string[];
  host?: HostEvidence;
  game?: GameEvidence;
};

/**
 * The game's own failure, whatever the host did after it. A failed tap is the verdict (#2118): a frame probe taken
 * after it is no evidence of the host, so it must not turn the result into host-inconclusive.
 */
export function definitivePlayFailure(observation: PlayObservation, errors: readonly string[]): boolean {
  return (
    observation.tapFailed !== undefined ||
    stuckAfterReturn(observation) !== undefined ||
    observation.stopped === 'WebKit tab crash' ||
    observation.stopped === 'page exceeded 4 GB' ||
    observation.stopped?.startsWith('replay fingerprint mismatch at tick ') === true ||
    errors.some((line) => line.startsWith('pageerror:'))
  );
}

/**
 * Judge one viewport's play. A starved renderer, a starved shell or a check that could not run (`check/host
 * problem:`) is `inconclusive-host` unless the game already failed on its own.
 */
export function classifyPlay(
  observation: PlayObservation,
  errors: readonly string[],
  frameCount?: number,
  { frameCheckFailed = false, requireInputEvidence = false } = {},
): PlayVerdict & { verdict: PlayCheckVerdict } {
  const judged = judgePlay(
    observation,
    errors.filter((error) => error.startsWith('pageerror:')),
    { requireInputEvidence },
  );
  const stuck = stuckAfterReturn(observation);
  if (stuck) judged.failures.push(stuck);
  const definitive = definitivePlayFailure(observation, errors);
  const stoppedByHost =
    !definitive &&
    (observation.stopped?.startsWith(RENDERER_STARVED) === true ||
      HOST_STOPS.some((stop) => observation.stopped?.startsWith(stop) === true));
  const hostFailure = !judged.failures.length
    ? requireInputEvidence && judged.unverifiedInput
      ? `inconclusive: ${judged.unverifiedInput}`
      : undefined
    : stoppedByHost
      ? observation.stopped
      : classifyPlayFrameRate(frameCount, frameCheckFailed, definitive);
  if (hostFailure) return { ...judged, verdict: 'inconclusive-host', failures: [hostFailure] };
  const failures = judged.failures.map((line) =>
    line.startsWith('the check stopped:') ? line : `game/shell problem: ${line}`,
  );
  return { ...judged, verdict: failures.length ? 'fail' : 'pass', failures };
}

/** The record a play leaves: host evidence for an inconclusive run, game evidence for a failure. */
export function playRecord(input: {
  verdict: PlayCheckVerdict;
  failures: readonly string[];
  build: PlayRecord['build'];
  device: PlayDevice;
  observation: PlayObservation;
  host: { loadAverage: number; cpus: number; frameCount?: number; renderer?: string | null };
  stills: string[];
}): PlayRecord {
  const { verdict, observation } = input;
  /* The API refuses a record past its limits, which would leave the round held: keep every line inside them. */
  const line = (text: string) => (text.length > 300 ? `${text.slice(0, 299)}…` : text);
  const record: PlayRecord = {
    verdict,
    build: input.build,
    device: input.device,
    path: (observation.steps ?? []).slice(0, 40).map(line),
  };
  if (verdict === 'inconclusive-host')
    record.host = {
      reason: line(input.failures[0] ?? 'host problem'),
      loadAverage: Math.round(input.host.loadAverage * 100) / 100,
      cpus: input.host.cpus,
      frameCount: input.host.frameCount ?? null,
      /* The renderer comes from the page: keep only a string, within the API's limit. */
      renderer: typeof input.host.renderer === 'string' ? input.host.renderer.slice(0, 120) : null,
    };
  if (verdict === 'fail')
    record.game = {
      step: observation.tapFailed !== undefined ? line(`tap ${observation.tapFailed}`) : (record.path.at(-1) ?? null),
      reason: line(input.failures[0] ?? 'failed'),
      stills: input.stills.slice(0, 8),
    };
  return record;
}

/** A failure in any viewport fails the build; otherwise one the host could not run leaves it inconclusive. */
export function combinedVerdict(verdicts: readonly PlayCheckVerdict[]): PlayCheckVerdict {
  if (verdicts.includes('fail')) return 'fail';
  if (!verdicts.length || verdicts.includes('inconclusive-host')) return 'inconclusive-host';
  return 'pass';
}
