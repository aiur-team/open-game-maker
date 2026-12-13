export interface ShimSaveSample {
  format: number;
  bytes: readonly number[];
  slot: string;
}

export interface ShimObservation {
  bridgeReady: boolean;
  startupHold: boolean;
  progress: number;
  renderedFrames: number;
  completions: number;
  order: readonly ('restore' | 'engine-read' | 'render' | 'complete')[];
  inputDowns: number;
  inputUps: number;
  nativeInputs: number;
  held: boolean;
  hostPauses: number;
  nativePauses: number;
  gameTicks: number;
  audioTicks: number;
  gain: number;
  registrations: number;
}

type Result<T = void> = T | Promise<T>;

/** The consumer supplies actions and observable boundaries from its fixture, not the verifier's expectations. */
export interface ShimConformanceSession {
  observe(): Result<ShimObservation>;
  releaseStartup(): Result;
  advance(opportunities: number): Result;
  press(held: boolean): Result;
  pause(source: 'escape' | 'start'): Result;
  resume(): Result;
  blur(): Result;
  setVolume(volume: number, mute: boolean): Result;
  /** Dispose the engine while keeping the observation channel alive until close. */
  dispose(): Result;
  close(): Result;
  save?: {
    restore(save: ShimSaveSample): Result<boolean>;
    capture(): Result<ShimSaveSample>;
    /** Open a fresh engine/frame sharing the same game and player storage. */
    reopen(save: ShimSaveSample): Result<ShimSaveSample>;
  };
  stage?: { rejectInvalidInput(): Result<{ rejected: boolean; outputs: number }> };
}

export interface ShimConformanceFixture {
  name: string;
  open(): Result<ShimConformanceSession>;
  /** Use known, nonempty bytes. Omit only for an adapter with no save capability. */
  saved?: ShimSaveSample;
  stages?: boolean;
}

type Test = (title: string, run: () => Promise<void>) => unknown;
type Check = (session: ShimConformanceSession, sample?: ShimSaveSample) => Promise<void>;

export class ShimConformanceFailure extends Error {
  constructor(
    readonly check: string,
    detail: string,
  ) {
    super(`${check}: ${detail}`);
    this.name = 'ShimConformanceFailure';
  }
}

function check(condition: boolean, name: string, detail: string): void {
  if (!condition) throw new ShimConformanceFailure(name, detail);
}

function sameSave(actual: ShimSaveSample, expected: ShimSaveSample): boolean {
  return (
    actual.format === expected.format &&
    actual.slot === expected.slot &&
    actual.bytes.length === expected.bytes.length &&
    actual.bytes.every((byte, index) => byte === expected.bytes[index])
  );
}

function saveDriver(session: ShimConformanceSession) {
  if (!session.save) throw new Error('Shim fixture declared a save sample without a save driver');
  return session.save;
}

async function start(session: ShimConformanceSession, seed?: ShimSaveSample): Promise<void> {
  if (seed) {
    check(await saveDriver(session).restore(seed), 'boot.restore-first', 'fixture did not accept the startup save');
  }
  await session.releaseStartup();
  await session.advance(1);
}

const scenarios = {
  'boot.after-render': async (session, seed) => {
    const held = await session.observe();
    check(
      held.bridgeReady && held.startupHold && held.progress > 0,
      'boot.transport-hold',
      'transport readiness and progress must be visible during startup hold',
    );
    check(
      held.renderedFrames === 0 && held.completions === 0,
      'boot.after-render',
      'load completion appeared before the first rendered frame',
    );
    if (seed) check(await saveDriver(session).restore(seed), 'boot.restore-first', 'startup save was rejected');
    await session.releaseStartup();
    await session.advance(0);
    check(
      (await session.observe()).completions === 0,
      'boot.after-render',
      'releasing startup completed an unrendered game',
    );
    await session.advance(1);
    await session.advance(1);
    const running = await session.observe();
    check(
      running.renderedFrames > 0 &&
        running.completions === 1 &&
        running.order.indexOf('render') >= 0 &&
        running.order.indexOf('complete') > running.order.indexOf('render'),
      'boot.after-render',
      'expected one completion after the first rendered frame',
    );
    if (seed) {
      const restored = running.order.indexOf('restore');
      const read = running.order.indexOf('engine-read');
      const rendered = running.order.indexOf('render');
      check(
        restored >= 0 && restored < read && read < rendered,
        'boot.restore-first',
        'the engine must read the restored state before its first render',
      );
    }
  },
  'input.once': async (session, seed) => {
    await start(session, seed);
    const before = await session.observe();
    await session.press(true);
    await session.advance(2);
    const held = await session.observe();
    check(
      held.held && held.inputDowns - before.inputDowns === 1 && held.nativeInputs === 0,
      'input.once',
      'one host press must produce one downstream edge and zero native edges',
    );
    await session.press(false);
    await session.advance(1);
    const released = await session.observe();
    check(
      !released.held && released.inputUps - before.inputUps === 1 && released.inputDowns === held.inputDowns,
      'input.once',
      'the control must release once without generating a second press',
    );
    await session.press(true);
    await session.advance(1);
    await session.blur();
    await session.advance(1);
    check(!(await session.observe()).held, 'input.neutral-on-blur', 'a blurred control remained held');
  },
  'pause.owned': async (session, seed) => {
    await start(session, seed);
    for (const source of ['escape', 'start'] as const) {
      await session.press(true);
      await session.advance(1);
      const before = await session.observe();
      await session.pause(source);
      const paused = await session.observe();
      check(
        paused.hostPauses - before.hostPauses === 1 && paused.nativePauses === 0,
        'pause.owned',
        `${source} must open only one host pause`,
      );
      check(!paused.held, 'input.neutral-on-pause', `${source} left a control held`);
      await session.press(false);
      await session.resume();
      await session.advance(1);
    }
  },
  'pause.frozen': async (session, seed) => {
    await start(session, seed);
    await session.pause('escape');
    const before = await session.observe();
    await session.advance(60);
    const paused = await session.observe();
    check(
      paused.gameTicks === before.gameTicks,
      'clock.frozen',
      'simulation advanced during 60 paused tick opportunities',
    );
    check(
      paused.audioTicks === before.audioTicks && paused.gain === 0,
      'audio.frozen',
      'audio advanced or played during pause',
    );
    await session.resume();
    await session.advance(1);
    const resumed = await session.observe();
    check(
      resumed.gameTicks - paused.gameTicks === 1,
      'clock.no-catch-up',
      'the first resumed frame did not advance exactly once',
    );
    check(resumed.audioTicks - paused.audioTicks === 1, 'audio.no-catch-up', 'audio did not resume once with the game');
  },
  'audio.settings': async (session, seed) => {
    await start(session, seed);
    await session.setVolume(0.25, false);
    check((await session.observe()).gain === 0.25, 'audio.volume', '25 percent host volume must reach the game');
    await session.setVolume(0.25, true);
    check((await session.observe()).gain === 0, 'audio.mute', 'muted gain must be zero');
    await session.setVolume(0.25, false);
    check((await session.observe()).gain === 0.25, 'audio.unmute', 'unmute must recover the previous volume');
    await session.pause('escape');
    check((await session.observe()).gain === 0, 'audio.frozen', 'paused gain must be zero');
    await session.resume();
    check((await session.observe()).gain === 0.25, 'audio.resume', 'resume must restore host volume');
  },
  'save.round-trip': async (session, seed) => {
    if (!seed) throw new Error('Shim save conformance requires a seed');
    const save = saveDriver(session);
    await start(session, seed);
    const captured = await save.capture();
    check(sameSave(captured, seed), 'save.round-trip', 'captured bytes, format or slot did not match startup state');
    check(
      !(await save.restore({ ...seed, format: seed.format + 1 })),
      'save.reject-format',
      'adapter accepted an incompatible save format',
    );
    check(sameSave(await save.capture(), seed), 'save.reject-format', 'an incompatible save replaced mutable state');
    check(
      sameSave(await save.reopen(captured), seed),
      'save.round-trip',
      'fresh frame did not restore identical bytes, format and slot',
    );
  },
  'stage.reject-before-output': async (session) => {
    if (!session.stage) throw new Error('Shim fixture declared staging without a stage driver');
    const badPin = await session.stage.rejectInvalidInput();
    check(
      badPin.rejected && badPin.outputs === 0,
      'stage.reject-before-output',
      'an invalid pin exposed staged output',
    );
  },
  'teardown.releases': async (session, seed) => {
    await start(session, seed);
    await session.press(true);
    await session.advance(1);
    check((await session.observe()).registrations > 0, 'teardown.releases', 'fixture exposed no live registrations');
    await session.dispose();
    const disposed = await session.observe();
    check(
      disposed.registrations === 0 && !disposed.held,
      'teardown.releases',
      'teardown left registrations or held inputs',
    );
    await session.advance(1);
    const after = await session.observe();
    check(
      after.gameTicks === disposed.gameTicks && after.audioTicks === disposed.audioTicks,
      'teardown.releases',
      'a disposed frame still advanced',
    );
  },
} satisfies Record<string, Check>;

export type ShimConformanceCase = keyof typeof scenarios;

/** Allows the kit itself to assert that an intentionally broken fixture fails at the named boundary. */
export async function runShimConformanceCase(
  fixture: ShimConformanceFixture,
  name: ShimConformanceCase,
): Promise<void> {
  const session = await fixture.open();
  try {
    const scenario: Check = scenarios[name];
    await scenario(session, fixture.saved);
  } finally {
    await session.close();
  }
}

/** Test-only entry point. Pass a Vitest test function, or a compatible registration function. */
export function registerShimConformance(test: Test & { skip?: Test }, fixture: ShimConformanceFixture): void {
  for (const name of Object.keys(scenarios) as ShimConformanceCase[]) {
    const title = `${fixture.name} ${name}`;
    if ((name === 'save.round-trip' && !fixture.saved) || (name === 'stage.reject-before-output' && !fixture.stages)) {
      test.skip?.(title, () => Promise.resolve());
      continue;
    }
    test(title, () => runShimConformanceCase(fixture, name));
  }
}
