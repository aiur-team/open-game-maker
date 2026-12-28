import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_ADAPTIVE_DELAY_TICKS } from '../net/foundations/input-timing.js';
import { createRuntimeRoom, type RoomOptions } from '../net/test/runtime-room.js';

import { STEP_MS } from './clock.js';

/*
 * A whole online match over the real live loop (#3379). Both players must see the same boards, the same garbage and
 * the same winner, whatever the link or the machine does: a client that skips a tick, or guesses an input it never
 * replays, decides a different match on its own.
 */
const HOME = { latencyMs: 40, jitterMs: 20 };
const FAR = { latencyMs: 130, jitterMs: 60 };
const MATCH_MS = 240_000;
let room: ReturnType<typeof createRuntimeRoom> | undefined;
// Each test plays minutes of a match.
vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  room?.dispose();
  room = undefined;
});

/** Seat 0 clears more often than seat 1, and both clear often enough for garbage to cross each way. */
const press = (seat: number, nowMs: number) => nowMs % (seat === 0 ? 2_300 : 2_900) < 400;

function play(options: Omit<RoomOptions, 'press'> & Partial<Pick<RoomOptions, 'press'>>) {
  room = createRuntimeRoom({ press, ...options });
  return room;
}

function finish(match: NonNullable<typeof room>): void {
  match.run(MATCH_MS, () => match.clients.every(({ game }) => game.shared().winner !== null));
}

/** Every tick both clients simulated ended in the same state on both. */
function firstDifference(match: NonNullable<typeof room>, after = 0): number | null {
  const [left, right] = match.clients.map(({ game }) => game.history);
  for (const [tick, digest] of left!) {
    if (tick > after && right!.has(tick) && right!.get(tick) !== digest) return tick;
  }
  return null;
}

function expectSameMatch(match: NonNullable<typeof room>): void {
  const [left, right] = match.clients.map(({ game }) => game);
  expect(left!.shared().winner).not.toBeNull();
  expect(right!.shared()).toEqual(left!.shared());
  for (const seat of [0, 1]) {
    expect(right!.stack(seat)).toEqual(left!.stack(seat));
    expect(left!.stack(seat).landed).toBeGreaterThan(0);
  }
}

describe('a per-seat match between two browsers', () => {
  it.each([
    { name: 'two smooth browsers at home', fps: [60, 60], link: HOME },
    { name: 'two smooth browsers far apart', fps: [60, 60], link: FAR },
    { name: 'a slow guest', fps: [60, 3], link: HOME },
    { name: 'a slow host', fps: [3, 60], link: HOME },
    { name: 'two slow browsers', fps: [3, 4], link: HOME },
  ] as const)('ends the same for $name', ({ fps, link }) => {
    const match = play({ fps, link });
    finish(match);

    expect(firstDifference(match)).toBeNull();
    expectSameMatch(match);
    for (const { controller, game } of match.clients) {
      expect(controller.diagnostics).toMatchObject({ desyncs: 0, desynced: false });
      // No tick is skipped: the game stepped every one it claims to have reached.
      expect(game.history.size).toBe(controller.diagnostics.tick);
    }
  });

  it('keeps a smooth client near full speed when the link is slower than the input delay', () => {
    const match = play({ fps: [60, 60], link: FAR });
    match.run(21_000);
    for (const { runtime } of match.clients) expect(runtime.clock.tick).toBeGreaterThan(20 * 60 * 0.9);
  });

  it('keeps the match moving when one browser draws 3 frames a second', () => {
    const match = play({ fps: [60, 3], link: HOME });
    match.run(21_000);
    for (const { runtime } of match.clients) expect(runtime.clock.tick).toBeGreaterThan(20 * 60 * 0.75);
  });

  it('asks again for inputs the room dropped', () => {
    const match = play({ fps: [60, 60], link: HOME, lose: (now) => now > 5_000 && now < 5_600 });
    finish(match);
    expect(firstDifference(match)).toBeNull();
    expectSameMatch(match);
  });
});

describe('a per-seat match that waits for the other player', () => {
  /** Seat 1's input stays away for a third of a second, longer than seat 0 has any in hand. */
  const gap = (now: number, sender: number) => sender === 1 && now > 5_000 && now < 5_330;
  const waitsAt = (match: NonNullable<typeof room>) => {
    const { runtime } = match.clients[0]!;
    match.run(5_100);
    let stood = 0;
    for (let tick = runtime.clock.tick; stood < 60 && match.now() < 6_000; stood += 1) {
      match.run(1);
      if (runtime.clock.tick !== tick) [tick, stood] = [runtime.clock.tick, 0];
    }
    expect(stood).toBe(60);
    return runtime.clock.tick;
  };
  /** The last tick of seat 0's own input that its page holds. */
  const ownInput = (match: NonNullable<typeof room>) => {
    const { controller, runtime } = match.clients[0]!;
    let tick = runtime.clock.tick;
    while (controller.net.frameFor(0, tick + 1)) tick += 1;
    return tick;
  };

  it('goes on taking the input of the player who is there, and sends it', () => {
    const match = play({ fps: [60, 60], link: HOME, lose: gap });
    const stands = waitsAt(match);
    const before = ownInput(match);
    match.run(100);
    expect(match.clients[0]!.runtime.clock.tick).toBe(stands);
    expect(ownInput(match) - before).toBeGreaterThanOrEqual(5);
    expect(match.clients[1]!.controller.net.frameFor(0, before + 2)).toBeDefined();
  });

  it('keeps a press that begins and ends during the wait', () => {
    let from = Infinity;
    const match = play({
      fps: [60, 60],
      link: HOME,
      lose: gap,
      press: (seat, now) => seat === 0 && now > from && now < from + 40,
    });
    waitsAt(match);
    const cleared = () => match.clients.map(({ game }) => game.stack(0).clears);
    expect(cleared()).toEqual([0, 0]);
    from = match.now();
    match.run(60);
    match.run(3_000);
    expect(cleared()).toEqual([1, 1]);
    expect(firstDifference(match)).toBeNull();
  });

  it('is level with its players again soon after', () => {
    const match = play({ fps: [60, 60], link: HOME, lose: gap });
    waitsAt(match);
    match.run(12_000);
    const { controller, runtime } = match.clients[0]!;
    expect(ownInput(match) - runtime.clock.tick).toBeLessThanOrEqual(
      controller.diagnostics.localResponseMs / STEP_MS + 1,
    );
    expect(firstDifference(match)).toBeNull();
  });

  it('stops the player too once the wait gets long', () => {
    const match = play({ fps: [60, 60], link: HOME, lose: (now, sender) => sender === 1 && now > 5_000 });
    match.run(9_000);
    const { runtime } = match.clients[0]!;
    expect(ownInput(match) - runtime.clock.tick).toBe(MAX_ADAPTIVE_DELAY_TICKS);
  });
});

describe('a per-seat match that is interrupted', () => {
  it('plays the same when both press on the same tick', () => {
    // Every press of seat 1 falls together with one of seat 0, which presses twice as often: equal play only ever draws.
    const together = (seat: number, nowMs: number) => nowMs % (seat === 0 ? 2_300 : 4_600) < 400;
    const match = play({ fps: [60, 60], link: HOME, press: together });
    finish(match);
    expect(firstDifference(match)).toBeNull();
    expectSameMatch(match);
  });

  it('plays a rematch from its own input, not from the last match', () => {
    // Only the first match has any presses, so one that shows up in the second is left over.
    const match = play({ fps: [60, 60], link: HOME, press: (seat, now) => now < 12_000 && press(seat, now) });
    match.run(12_000);
    match.rematch();
    match.run(16_000);
    for (const { runtime, game } of match.clients) {
      expect(runtime.clock.tick).toBeGreaterThan(14 * 60);
      expect([game.stack(0).clears, game.stack(1).clears]).toEqual([0, 0]);
    }
    expect(firstDifference(match)).toBeNull();
  });

  it('lets a player reach the tick of a pause although the other one is hidden', () => {
    const match = play({ fps: [60, 60], link: HOME });
    match.run(6_000);
    match.freeze(1);
    match.run(1_000);
    const boundary = match.clients[0]!.runtime.clock.tick + 12;
    match.preparePause(boundary);
    match.run(1_000);
    expect(match.clients[0]!.runtime.clock.tick).toBeGreaterThanOrEqual(boundary);

    match.thaw(1);
    finish(match);
    expect(firstDifference(match)).toBeNull();
    expectSameMatch(match);
  });

  it.each([0, 1])('brings seat %i back into the same match after a page reload', (seat) => {
    const match = play({ fps: [60, 60], link: HOME });
    match.run(8_000);
    const before = match.clients[1 - seat]!;
    const reloadedAt = before.runtime.clock.tick;
    // The half second before the page asks again: the others wait, so this is the state the player left.
    match.reload(seat);
    match.run(400);
    const left = { tick: before.runtime.clock.tick, stack: before.game.stack(seat), shared: before.game.shared() };
    match.run(2_600, () => match.clients[seat]!.runtime.clock.tick >= left.tick);
    expect(match.clients[seat]!.game.stack(seat)).toEqual(left.stack);
    expect(match.clients[seat]!.game.shared()).toEqual(left.shared);
    expect(left.stack.height + left.stack.clears).toBeGreaterThan(0);
    // It went on from a copy of the running match, and did not play it again from the start.
    expect(Math.min(...match.clients[seat]!.game.history.keys())).toBeGreaterThanOrEqual(reloadedAt);

    match.run(1_000);
    expect(match.clients[seat]!.runtime.clock.tick).toBeGreaterThan(left.tick);
    finish(match);
    expect(firstDifference(match)).toBeNull();
    expectSameMatch(match);
  });

  it.each([
    { holder: 0, broken: 0 },
    { holder: 0, broken: 1 },
    { holder: 1, broken: 0 },
    { holder: 1, broken: 1 },
  ])('settles client $holder when its copy of board $broken goes wrong', ({ holder, broken }) => {
    const match = play({ fps: [60, 20], link: HOME });
    match.run(8_000);
    match.clients[holder]!.game.corrupt(broken, 1);
    match.run(4_000);
    const settled = Math.max(...match.clients.map(({ runtime }) => runtime.clock.tick));
    finish(match);
    expect(match.clients.some(({ controller }) => controller.diagnostics.desyncs > 0)).toBe(true);
    expect(firstDifference(match, settled)).toBeNull();
    expectSameMatch(match);
  });
});

describe('a per-seat match whose player goes away', () => {
  it('carries on after a phone froze for a few seconds', () => {
    const match = play({ fps: [60, 60], link: HOME });
    match.run(6_000);
    match.freeze(1);
    match.run(5_000);
    const held = match.clients[0]!.runtime.clock.tick;
    match.run(1_000);
    expect(match.clients[0]!.runtime.clock.tick).toBe(held);

    match.thaw(1);
    match.run(1_000);
    expect(match.clients[0]!.runtime.clock.tick).toBeGreaterThan(held + 30);
    finish(match);
    expect(firstDifference(match)).toBeNull();
    expectSameMatch(match);
  });

  it('uses up no tick while the room reports a player offline', () => {
    const match = play({ fps: [60, 60], link: HOME });
    match.run(6_000);
    match.offline(1);
    const held = match.clients[0]!.runtime.clock.tick;
    match.run(3_000);
    expect(match.clients[0]!.runtime.clock.tick).toBe(held);

    match.offline();
    finish(match);
    expect(firstDifference(match)).toBeNull();
    expectSameMatch(match);
  });

  it('plays on alone once the room forfeits a player who never came back', () => {
    const match = play({ fps: [60, 60], link: HOME });
    match.run(6_000);
    match.freeze(1);
    match.run(40_000);
    const held = match.clients[0]!.runtime.clock.tick;
    match.forfeit(1);
    match.run(1_000);
    expect(match.clients[0]!.runtime.clock.tick).toBeGreaterThan(held + 55);
    expect(firstDifference(match)).toBeNull();
  });
});

describe('a per-seat match on a changing or slow browser', () => {
  it('never lets catching up make a slow browser slower and slower', () => {
    // 15 ms a step is nearly all the time there is: without a bound each frame would owe more steps than the last.
    const match = play({ fps: [60, 3], link: HOME, stepCostMs: [1, 15] });
    const gaps: number[] = [];
    let last = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      const due = match.clients[1]!.nextFrameAt;
      match.run(2_000, () => match.clients[1]!.nextFrameAt !== due);
      gaps.push(match.now() - last);
      last = match.now();
    }
    // The browser's own 333 ms (466 at worst) and the steps on top of it, which may take half the frame before.
    expect(Math.max(...gaps.slice(1))).toBeLessThan(2 * 466 + 30);
    finish(match);
    expect(firstDifference(match)).toBeNull();
    expectSameMatch(match);
  });

  it('gives no seat a longer delay than its own link and browser need', () => {
    const delays = (fps: readonly [number, number], latencyMs: number) => {
      const match = play({ fps, link: { latencyMs, jitterMs: 10 } });
      match.run(30_000);
      const both = match.clients.map(({ controller }) => controller.diagnostics.localResponseMs);
      match.dispose();
      return both;
    };
    // 100 ms round trip: 50-60 ms on the way, sent every second tick and looked for once a frame.
    for (const delay of delays([60, 60], 50)) expect(delay).toBeLessThanOrEqual(134);
    // A smooth player does not pay for the other one's slow browser.
    expect(delays([60, 3], 15)[0]).toBeLessThanOrEqual(134);
  });

  it('answers a press quickly again once a bad link is good', () => {
    const match = play({ fps: [60, 60], link: (now) => (now < 10_000 ? FAR : HOME) });
    match.run(10_000);
    const response = () => Math.max(...match.clients.map(({ controller }) => controller.diagnostics.localResponseMs));
    const bad = response();
    match.run(50_000);
    expect(response()).toBeLessThan(bad - 50);
  });
});

describe('a per-seat match whose saved board holds more than the checksum covers', () => {
  it.each([
    { name: 'at home', link: HOME, reload: false },
    { name: 'far apart', link: FAR, reload: false },
    { name: 'after a reload', link: FAR, reload: true },
  ])('stays the same $name although one value differs on every page for good', ({ link, reload }) => {
    const match = play({ fps: [60, 60], link });
    // A name each page makes up for itself (#3868): no rule uses it, no checksum covers it, no copy can make it equal.
    const ownName = (page: number) => {
      const { game } = match.clients[page]!;
      const capture = game.capture!;
      game.capture = (options) => {
        const snapshot = capture(options)!;
        if (options.seat === undefined) return snapshot;
        return { ...snapshot, state: { ...(snapshot.state as object), name: `page ${page}` } };
      };
    };
    ownName(0);
    ownName(1);
    if (reload) {
      match.run(20_000);
      match.reload(1);
      ownName(1);
    }
    finish(match);

    expect(firstDifference(match)).toBeNull();
    expectSameMatch(match);
    for (const { controller } of match.clients) expect(controller.diagnostics.desynced).toBe(false);
  });
});
