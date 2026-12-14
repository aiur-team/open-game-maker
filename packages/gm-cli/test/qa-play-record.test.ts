import { describe, expect, it } from 'vitest';

import type { PlayObservation, PlayTraceEntry } from '../src/qa-play-check.js';
import { rendererStarvedLine } from '../src/qa-play-frame-rate.js';
import { classifyPlay, combinedVerdict, playRecord, type PlayDevice } from '../src/qa-play-record.js';

const booted: PlayTraceEntry[] = [
  { ms: 950, dir: 'in', t: 'ready', n: 1 },
  { ms: 4_000, dir: 'in', t: 'load.frame', n: 1 },
  { ms: 5_000, dir: 'in', t: 'load.done', n: 1 },
];

const phone: PlayDevice = {
  profile: 'phone',
  width: 390,
  height: 844,
  deviceScaleFactor: 1,
  browser: 'webkit',
  isMobile: true,
  hasTouch: true,
};
const build = { gameId: 'g_blobs', buildId: 'build_1', corePin: '0.42.0' };
const host = { loadAverage: 14.237, cpus: 8 };

/** A Blobs play that booted, took Play > Endless and moved its blob with the stick. */
function played(overrides: Partial<PlayObservation> = {}): PlayObservation {
  return {
    bridgeState: 'ready',
    trace: booted,
    bootMs: 4_100,
    tryAgain: false,
    tapPath: ['Play', 'Endless'],
    steps: ['open the game', 'tap Play', 'tap Endless', 'stick right'],
    frameStddev: 18,
    idleChange: 0.001,
    inputChange: 0.22,
    input: 'stick',
    expectsStick: true,
    ...overrides,
  };
}

function record(observation: PlayObservation, errors: string[] = [], frameCount?: number) {
  const { verdict, failures } = classifyPlay(observation, errors, frameCount);
  return playRecord({
    verdict,
    failures,
    build,
    device: phone,
    observation,
    host: { ...host, frameCount },
    stills: ['play.png'],
  });
}

describe('play-check verdict records (#2150)', () => {
  /* A loaded host without a GPU starves animation frames; that run says nothing about the game. */
  it('calls a starved renderer inconclusive-host, with the host evidence', () => {
    const starved = played({
      stopped: rendererStarvedLine([9_800, 10_200], 20_000),
      steps: ['open the game'],
      frameStddev: null,
      idleChange: null,
      inputChange: null,
      input: null,
    });
    const result = record(starved, [], 2);
    expect(result.verdict).toBe('inconclusive-host');
    expect(result.host).toEqual({
      reason: expect.stringContaining('renderer starved'),
      loadAverage: 14.24,
      cpus: 8,
      frameCount: 2,
      renderer: null,
    });
    expect(result.game).toBeUndefined();
  });

  it('calls shell frame starvation after a stalled boot inconclusive-host', () => {
    const stalled = played({ inputChange: null, idleChange: null, input: null, steps: ['open the game'] });
    expect(record(stalled, [], 3).verdict).toBe('inconclusive-host');
    expect(record(stalled, [], 30).verdict).toBe('fail');
  });

  /* A capture slot, browser launch or browser setup the host could not provide is not the game's failure. */
  it('calls a check the host could not run inconclusive-host', () => {
    const blocked = played({ stopped: 'check/host problem: capture slot: no free capture slot after 90000 ms' });
    expect(record(blocked).verdict).toBe('inconclusive-host');
    const setup = played({ stopped: 'check/host problem: browser setup: cannot create context' });
    expect(record(setup)).toMatchObject({
      verdict: 'inconclusive-host',
      host: { reason: 'check/host problem: browser setup: cannot create context' },
    });
  });

  /* #2118: a tap stop and a missing mode are the game's or the publish's, so they still fail the build. */
  it('fails a check/host stop the game can cause', () => {
    expect(record(played({ stopped: 'check/host problem: tap failed: element is not visible' })).verdict).toBe('fail');
    expect(record(played({ stopped: 'check/host problem: published build has no mode "endless"' })).verdict).toBe(
      'fail',
    );
  });

  /* The API refuses lines past 300 characters; a refused record would leave the round held. */
  it('keeps failure lines within the API limits', () => {
    const long = played({ tapFailed: 'Endless', tapError: 'x'.repeat(2_000), inputChange: null, input: null });
    const result = record(long);
    expect(result.verdict).toBe('fail');
    expect(result.game!.reason.length).toBeLessThanOrEqual(300);
  });

  /* #2118: a tap that fails is the verdict even when the frame probe after it starves. */
  it('fails a broken tap with the failed step and stills, even on a starved host', () => {
    const broken = played({
      tapFailed: 'Endless',
      tapError: 'Call log:\n  - <div class="veil"> intercepts pointer events',
      steps: ['open the game', 'tap Play'],
      inputChange: null,
      idleChange: null,
      input: null,
    });
    const result = record(broken, [], 2);
    expect(result.verdict).toBe('fail');
    expect(result.game).toEqual({
      step: 'tap Endless',
      reason: expect.stringContaining('could not tap "Endless"'),
      stills: ['play.png'],
    });
    expect(result.host).toBeUndefined();
  });

  it('names the build, device and exact path of a pass', () => {
    const result = record(played());
    expect(result).toEqual({
      verdict: 'pass',
      build: { gameId: 'g_blobs', buildId: 'build_1', corePin: '0.42.0' },
      device: phone,
      path: ['open the game', 'tap Play', 'tap Endless', 'stick right'],
    });
  });

  it('requires state evidence for a release pass when the idle frame never settled', () => {
    const moving = played({ idleChange: 0.3, inputChange: 0.6, unsettled: true });
    const release = { requireInputEvidence: true };
    expect(classifyPlay(moving, [], undefined, release)).toMatchObject({
      verdict: 'inconclusive-host',
      failures: [expect.stringContaining('the frame never settled before the input')],
    });
    expect(
      classifyPlay(
        { ...moving, stateChange: { novel: ['player.x'], idleTicks: 120, inputTicks: 20 } },
        [],
        undefined,
        release,
      ).verdict,
    ).toBe('pass');
  });

  it('checks release input against the largest change seen during idle', () => {
    const periodicMotion = played({ idleChange: 0, idlePeak: 0.05, inputChange: 0.05, unsettled: false });
    const release = { requireInputEvidence: true };
    expect(classifyPlay(periodicMotion, [], undefined, release)).toMatchObject({
      verdict: 'inconclusive-host',
      failures: [expect.stringContaining('the frame moved about as much while idle')],
    });
    expect(
      classifyPlay(
        { ...periodicMotion, stateChange: { novel: [], idleTicks: 120, inputTicks: 20 } },
        [],
        undefined,
        release,
      ),
    ).toMatchObject({ verdict: 'fail', failures: [expect.stringContaining('but not the game state')] });
    expect(classifyPlay({ ...periodicMotion, inputChange: 0.1 }, [], undefined, release).verdict).toBe('pass');
  });

  it('never lets an inconclusive viewport pass the build, and a failure outranks it', () => {
    expect(combinedVerdict(['pass', 'pass'])).toBe('pass');
    expect(combinedVerdict(['pass', 'inconclusive-host'])).toBe('inconclusive-host');
    expect(combinedVerdict(['inconclusive-host', 'fail'])).toBe('fail');
  });
});
