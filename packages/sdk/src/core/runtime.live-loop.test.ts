import type { GameInstance } from '@ogm/contracts';
import { gameToHostSchema, type Envelope } from '@ogm/contracts/bridge';
import { afterEach, expect, it, vi } from 'vitest';

import { createBootSender } from './boot-sender.js';
import { EventRing } from './events.js';
import type { SdkHostApi } from './host-api.js';
import { LIVE_LOOP_FAILURE_MS } from './live-loop.js';
import { RuntimeImpl } from './runtime.js';

function createFrameDriver() {
  let nextId = 0;
  let requests = 0;
  const pending = new Map<number, FrameRequestCallback>();
  const cancelled: number[] = [];

  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    requests += 1;
    const id = ++nextId;
    pending.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    cancelled.push(id);
    pending.delete(id);
  });

  function nextCallback(): FrameRequestCallback {
    const first = pending.entries().next();
    if (first.done) throw new Error('expected a scheduled animation frame');
    const [id, callback] = first.value;
    pending.delete(id);
    return callback;
  }

  return {
    pending,
    cancelled,
    requests: () => requests,
    run(nowMs: number): void {
      nextCallback()(nowMs);
    },
    runCatching(nowMs: number): unknown {
      const callback = nextCallback();
      try {
        callback(nowMs);
        return undefined;
      } catch (error) {
        return error;
      }
    },
  };
}

function createRuntime(withSender = true) {
  const sent: Envelope<string, unknown>[] = [];
  const host = {
    settings: { onChange: () => () => undefined },
    dispatchInput: vi.fn(),
  } as unknown as SdkHostApi;
  const instance = { dispose: vi.fn() } as unknown as GameInstance<unknown, unknown>;
  const runtime = new RuntimeImpl(instance, host, 'draft', 'play', new EventRing(), () => undefined);
  if (withSender) {
    const { send } = createBootSender(() => ({
      send: (envelope) => {
        sent.push(envelope);
      },
    }));
    runtime.attachSender(send);
  }
  return { runtime, sent };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('keeps the exact order of steps and drawing', () => {
  const driver = createFrameDriver();
  const { runtime } = createRuntime();
  const order: string[] = [];
  runtime.onStep(() => order.push(`step:${runtime.clock.tick}`));
  runtime.onFrame(() => order.push('render'));

  runtime.startLiveLoop();
  driver.run(0);
  driver.run(20);
  driver.run(40);
  runtime.dispose();

  expect(order).toEqual(['render', 'step:1', 'render', 'step:2', 'render']);
});

it.each([30, 60, 120])('draws as much time as passes, at %i frames a second', (fps) => {
  const driver = createFrameDriver();
  const { runtime } = createRuntime();
  let steps = 0;
  let drawn = 0;
  runtime.onStep(() => (steps += 1));
  runtime.startLiveLoop();
  driver.run(0);
  runtime.onFrame((dt) => (drawn += dt));
  for (let frame = 1; frame <= 2 * fps; frame += 1) driver.run((frame * 1000) / fps);
  runtime.dispose();

  expect(drawn).toBeCloseTo(2);
  expect(steps).toBe(120);
});

/* A test in slow motion shows the rules and the figures at one speed: a figure that ran on would hide the wind-up. */
it('slows and stops the drawing with the rules', () => {
  const driver = createFrameDriver();
  const { runtime } = createRuntime();
  let steps = 0;
  const drawn: number[] = [];
  runtime.onStep(() => (steps += 1));
  runtime.onFrame((dt) => drawn.push(dt));
  const total = () => drawn.reduce((sum, dt) => sum + dt, 0);
  runtime.startLiveLoop();
  driver.run(0);
  drawn.length = 0;

  let now = 0;
  const frames = (count: number) => {
    for (let i = 0; i < count; i += 1) driver.run((now += 1000 / 60));
  };
  runtime.clock.setRate(0.25);
  frames(60);
  expect(steps).toBe(15);
  expect(total()).toBeCloseTo(0.25);

  runtime.clock.setRate(0);
  drawn.length = 0;
  frames(10);
  expect(steps).toBe(15);
  expect(drawn).toEqual(Array(10).fill(0));

  drawn.length = 0;
  runtime.stepHeld(3);
  expect(steps).toBe(18);
  expect(drawn).toEqual([3 / 60]);
  runtime.dispose();
});

it('keeps going after one error in a step', () => {
  const driver = createFrameDriver();
  const { runtime, sent } = createRuntime();
  const steps: number[] = [];
  const renders: number[] = [];
  let threw = false;
  runtime.onStep(() => {
    if (!threw) {
      threw = true;
      throw new TypeError('step glitch');
    }
    steps.push(runtime.clock.tick);
  });
  runtime.onFrame(() => renders.push(runtime.clock.tick));

  runtime.startLiveLoop();
  driver.run(0);
  expect(driver.runCatching(20)).toBeInstanceOf(TypeError);
  expect(driver.pending.size).toBe(1);

  driver.run(40);
  driver.run(1_040);
  runtime.dispose();

  expect(steps).toEqual([2, 3, 4, 5]);
  expect(renders).toEqual([0, 2, 5]);
  expect(sent).toEqual([]);
});

it('keeps going after one error in the drawing', () => {
  const driver = createFrameDriver();
  const { runtime, sent } = createRuntime();
  let draws = 0;
  let threw = false;
  runtime.onFrame(() => {
    if (!threw) {
      threw = true;
      throw new Error('draw glitch');
    }
    draws += 1;
  });

  runtime.startLiveLoop();
  expect(driver.runCatching(0)).toBeInstanceOf(Error);
  expect(driver.pending.size).toBe(1);

  driver.run(20);
  driver.run(1_040);
  runtime.dispose();

  expect(draws).toBe(2);
  expect(sent).toEqual([]);
});

it('does not end the game when a good frame breaks up errors', () => {
  const driver = createFrameDriver();
  const { runtime, sent } = createRuntime();
  let failNext = true;
  runtime.onFrame(() => {
    if (failNext) throw new Error('intermittent');
  });

  runtime.startLiveLoop();
  expect(driver.runCatching(0)).toBeInstanceOf(Error);
  expect(driver.runCatching(900)).toBeInstanceOf(Error);
  failNext = false;
  driver.run(950);
  failNext = true;
  expect(driver.runCatching(1_100)).toBeInstanceOf(Error);
  failNext = false;
  driver.run(1_120);
  runtime.dispose();

  expect(sent).toEqual([]);
});

it('sends runtime_failed without replyTo once when every drawing fails for a second', () => {
  const driver = createFrameDriver();
  const { runtime, sent } = createRuntime();
  runtime.onFrame(() => {
    throw new TypeError('draw broken');
  });

  runtime.startLiveLoop();
  let failedAt: number | undefined;
  for (let nowMs = 0; nowMs <= 2_000 && driver.pending.size > 0; nowMs += 16) {
    expect(driver.runCatching(nowMs)).toBeInstanceOf(TypeError);
    if (sent.length > 0 && failedAt === undefined) failedAt = nowMs;
  }

  expect(failedAt).toBeGreaterThanOrEqual(LIVE_LOOP_FAILURE_MS);
  expect(failedAt).toBeLessThanOrEqual(LIVE_LOOP_FAILURE_MS + 32);
  expect(driver.pending.size).toBe(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    t: 'error',
    payload: { code: 'runtime_failed', message: 'TypeError: draw broken' },
  });
  expect('replyTo' in sent[0]!).toBe(false);
  expect(gameToHostSchema.safeParse(sent[0]).success).toBe(true);

  // Calling startLiveLoop again after failure must not ask for another picture or send a second error.
  const requestsAtFailure = driver.requests();
  runtime.startLiveLoop();
  expect(driver.requests()).toBe(requestsAtFailure);
  expect(driver.pending.size).toBe(0);
  expect(sent).toHaveLength(1);
  runtime.dispose();
});

it.each([16, 8])('sends runtime_failed once when every step fails at %dms frames', (frameMs) => {
  const driver = createFrameDriver();
  const { runtime, sent } = createRuntime();
  runtime.onStep(() => {
    throw new TypeError('step broken');
  });

  runtime.startLiveLoop();
  let firstErrorAt: number | undefined;
  let failedAt: number | undefined;
  for (let nowMs = 0; nowMs <= 2_000 && driver.pending.size > 0; nowMs += frameMs) {
    const error = driver.runCatching(nowMs);
    if (error !== undefined && firstErrorAt === undefined) firstErrorAt = nowMs;
    if (sent.length > 0 && failedAt === undefined) failedAt = nowMs;
  }

  expect(firstErrorAt).toBeDefined();
  expect(failedAt).toBeDefined();
  expect(failedAt! - firstErrorAt!).toBeGreaterThanOrEqual(LIVE_LOOP_FAILURE_MS);
  expect(failedAt! - firstErrorAt!).toBeLessThanOrEqual(LIVE_LOOP_FAILURE_MS + 32);
  expect(driver.pending.size).toBe(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    t: 'error',
    payload: { code: 'runtime_failed', message: 'TypeError: step broken' },
  });
  expect('replyTo' in sent[0]!).toBe(false);
  runtime.dispose();
});

it('stops cleanly on continuous failure even when no sender is attached', () => {
  const driver = createFrameDriver();
  const { runtime } = createRuntime(false);
  runtime.onFrame(() => {
    throw new Error('no sender');
  });

  runtime.startLiveLoop();
  expect(driver.runCatching(0)).toBeInstanceOf(Error);
  expect(driver.runCatching(LIVE_LOOP_FAILURE_MS)).toBeInstanceOf(Error);
  expect(driver.pending.size).toBe(0);
  runtime.dispose();
});

it('clears a step failure streak when the clock is paused', () => {
  const driver = createFrameDriver();
  const { runtime, sent } = createRuntime();
  let failStep = true;
  runtime.onStep(() => {
    if (failStep) throw new Error('transient step');
  });

  runtime.startLiveLoop();
  driver.run(0);
  expect(driver.runCatching(20)).toBeInstanceOf(Error);
  runtime.clock.pause();
  driver.run(40);
  runtime.clock.resume();
  expect(driver.runCatching(1_500)).toBeInstanceOf(Error);
  failStep = false;
  driver.run(1_520);
  runtime.dispose();

  expect(sent).toEqual([]);
});

it('never asks twice for a picture or asks after stop or dispose', () => {
  const driver = createFrameDriver();
  const { runtime } = createRuntime();
  let stepCalls = 0;
  let renderCalls = 0;

  runtime.onStep(() => {
    stepCalls += 1;
    runtime.startLiveLoop();
  });
  runtime.onFrame(() => {
    renderCalls += 1;
    runtime.startLiveLoop();
  });

  runtime.startLiveLoop();
  runtime.startLiveLoop();
  expect(driver.requests()).toBe(1);
  expect(driver.pending.size).toBe(1);

  driver.run(0);
  driver.run(20);
  expect(stepCalls).toBe(1);
  expect(renderCalls).toBe(2);
  expect(driver.requests()).toBe(3);
  expect(driver.pending.size).toBe(1);

  const stale = driver.pending.values().next().value!;
  runtime.dispose();
  expect(driver.pending.size).toBe(0);
  expect(driver.cancelled).toHaveLength(1);

  const requestsAfterDispose = driver.requests();
  stale(40);
  runtime.startLiveLoop();
  expect(driver.requests()).toBe(requestsAfterDispose);
  expect(driver.pending.size).toBe(0);
  expect(stepCalls).toBe(1);
  expect(renderCalls).toBe(2);
});

it('does not render or ask again when disposed inside a step or drawing', () => {
  const stepDriver = createFrameDriver();
  const first = createRuntime();
  let firstRenders = 0;
  first.runtime.onStep(() => first.runtime.dispose());
  first.runtime.onFrame(() => {
    firstRenders += 1;
  });
  first.runtime.startLiveLoop();
  stepDriver.run(0);
  expect(firstRenders).toBe(1);
  const requestsBeforeDispose = stepDriver.requests();
  stepDriver.run(20);
  expect(firstRenders).toBe(1);
  expect(stepDriver.requests()).toBe(requestsBeforeDispose);
  expect(stepDriver.pending.size).toBe(0);

  const renderDriver = createFrameDriver();
  const second = createRuntime();
  second.runtime.onFrame(() => second.runtime.dispose());
  second.runtime.startLiveLoop();
  expect(renderDriver.requests()).toBe(1);
  renderDriver.run(0);
  expect(renderDriver.requests()).toBe(1);
  expect(renderDriver.pending.size).toBe(0);

  const beforeDriver = createFrameDriver();
  const third = createRuntime();
  third.runtime.dispose();
  third.runtime.startLiveLoop();
  expect(beforeDriver.requests()).toBe(0);
  expect(beforeDriver.pending.size).toBe(0);
});

it('runs a quarter of the steps at a quarter of the speed, and draws every frame', () => {
  const frames = createFrameDriver();
  const { runtime } = createRuntime();
  const drawn = vi.fn();
  runtime.onFrame(drawn);
  runtime.clock.setRate(0.25);
  runtime.startLiveLoop();
  for (let now = 0; now <= 1_000; now += 50) frames.run(now);
  expect(runtime.clock.tick).toBe(15);
  runtime.clock.setRate(0);
  for (let now = 1_050; now <= 2_000; now += 50) frames.run(now);
  expect(runtime.clock.tick).toBe(15);
  expect(drawn).toHaveBeenCalledTimes(41);
  runtime.dispose();
});
