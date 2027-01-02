import type { ActionFrame, GameInstance, GameManifest } from '@ogm/contracts';

import { STEP_MS } from '../../core/clock.js';
import { EventRing } from '../../core/events.js';
import type { SdkHostApi } from '../../core/host-api.js';
import { SeededRng } from '../../core/rng.js';
import { RuntimeImpl } from '../../core/runtime.js';
import { createNetController, type NetController } from '../index.js';
import { createVersusGame, type VersusGame } from './versus-game.js';

/**
 * Browsers and a room, in virtual time: each client runs the real live loop on its own uneven frames, and the
 * room relays in order over a link with latency and jitter, routes recoveries and broadcasts its tick once a second.
 */
export interface Link {
  latencyMs: number;
  jitterMs: number;
}

export interface RoomOptions {
  /** Frames per second each client draws at, one per seat; a frame varies by up to 40 %. */
  fps: readonly number[];
  link: Link | ((nowMs: number) => Link);
  /** Milliseconds one game step keeps a client's browser busy. */
  stepCostMs?: readonly [number, number];
  seed?: number;
  /** Whether a seat's button is down at `nowMs`. */
  press(seat: number, nowMs: number): boolean;
  /** True loses the message, as a room over its rate limit does. */
  lose?(nowMs: number, sender: number, type: string): boolean;
  /** True refuses a message when it reaches the room, as the room does over its rate limit. */
  refuse?(nowMs: number, sender: number, type: string): boolean;
  /** After each step a client takes, at the time its browser has reached. */
  afterStep?(seat: number, tick: number, nowMs: number, controller: NetController): void;
}

interface Client {
  game: VersusGame;
  runtime: RuntimeImpl<unknown, unknown>;
  controller: NetController;
  frame: (nowMs: number) => void;
  nextFrameAt: number;
}

const manifestFor = (seats: number) =>
  ({
    inputs: { actions: { jump: 'button' } },
    net: { authority: 'per-seat', maxSeats: seats },
  }) as unknown as GameManifest;
const START_LEAD_MS = 1_000;

interface Wire {
  relay(sender: number, to: number, type: string, payload: unknown): void;
  send(sender: number, type: string, payload: unknown): void;
  due(): { to: number; type: string; payload: unknown }[];
}

/** One ordered socket per pair: jitter delays a message, it never lets a later one overtake it. */
function createWire(options: RoomOptions, rng: SeededRng, now: () => number): Wire {
  const seats = options.fps.length;
  let queue: { due: number; sender: number; to: number; type: string; payload: unknown }[] = [];
  const lastDue = new Map<string, number>();

  function relay(sender: number, to: number, type: string, payload: unknown): void {
    const pair = `${sender}:${to}`;
    const link = typeof options.link === 'function' ? options.link(now()) : options.link;
    const due = Math.max(lastDue.get(pair) ?? 0, now() + link.latencyMs + rng.next() * link.jitterMs);
    lastDue.set(pair, due);
    queue.push({ due, sender, to, type, payload: structuredClone(payload) });
  }

  return {
    relay,
    send(sender, type, payload) {
      if (options.lose?.(now(), sender, type)) return;
      const request = payload as { scope?: string; seat?: number };
      if (type === 'net.recovery.request' && (request.scope === 'shared' ? 0 : request.seat) === sender) return;
      for (let to = 0; to < seats; to += 1) if (to !== sender) relay(sender, to, type, payload);
    },
    due() {
      if (!queue.some(({ due }) => due <= now())) return [];
      const arrived = queue.filter(({ due }) => due <= now());
      queue = queue.filter(({ due }) => due > now());
      return arrived.filter(({ sender, type }) => !options.refuse?.(now(), sender, type));
    },
  };
}

const seatTable = (count: number, forfeited: readonly number[] = [], offline: readonly number[] = []) =>
  Array.from({ length: count }, (_, seat) => ({
    seat,
    userId: `u${seat}`,
    name: `P${seat}`,
    team: 0,
    connected: !forfeited.includes(seat) && !offline.includes(seat),
    ready: true,
    forfeited: forfeited.includes(seat),
    spectator: false,
  }));

/** Runs `body` with the client's live loop asking this harness, not the browser, for its next frame. */
function withFrames(client: Client, body: () => void): void {
  const global = globalThis as { requestAnimationFrame?: unknown };
  const before = global.requestAnimationFrame;
  global.requestAnimationFrame = (callback: (nowMs: number) => void) => {
    client.frame = callback;
    return 1;
  };
  body();
  global.requestAnimationFrame = before;
}

function connect(seat: number, wire: Wire, time: { now: number; busy: number }, options: RoomOptions): Client {
  const stepCostMs = options.stepCostMs?.[seat] ?? 0;
  const seats = options.fps.length;
  const game = createVersusGame(seats);
  const runtime = new RuntimeImpl(
    { net: game, dispose: () => undefined } as unknown as GameInstance<unknown, unknown>,
    {
      dispatchInput: () => undefined,
      settings: { onChange: () => () => undefined },
      textEntry: null,
    } as unknown as SdkHostApi,
    'draft',
    'play',
    new EventRing(),
    () => undefined,
  );
  const controller = createNetController({
    manifest: manifestFor(seats),
    hooks: game,
    localPlayerIndex: seat,
    send: (type, payload) => wire.send(seat, type, payload),
    acceptInput: () => undefined,
    syncPlayers: () => undefined,
    setLocalPlayerIndex: () => undefined,
    recordEvent: () => undefined,
    now: () => time.now,
    pauseClock: () => runtime.clock.pause(),
    resumeClock: () => runtime.clock.resume(),
    resetClock: (tick) => runtime.clock.reset(tick),
  });
  runtime.installNet(controller);
  runtime.setLocalPlayerIndex(seat);
  runtime.onStep((_dt, frames) => {
    time.busy += stepCostMs;
    game.step(runtime.clock.tick, frames);
    options.afterStep?.(seat, runtime.clock.tick, time.now + time.busy, controller);
  });
  const client: Client = { game, runtime, controller, frame: () => undefined, nextFrameAt: time.now };
  withFrames(client, () => runtime.startLiveLoop());
  startMatch(controller, 'epoch-1', START_LEAD_MS, seats);
  return client;
}

function startMatch(controller: NetController, epoch: string, startAt: number, seats: number): void {
  controller.handleMessage('net.start', {
    epoch,
    mode: 'per-seat',
    seed: 7,
    startAt,
    primarySeat: 0,
    seats: seatTable(seats),
  });
}

export function createRuntimeRoom(options: RoomOptions) {
  const rng = new SeededRng(options.seed ?? 1);
  const time = { now: 0, busy: 0 };
  const frozen = new Set<number>();
  const realNow = performance.now.bind(performance);
  performance.now = () => time.now + time.busy;
  const wire = createWire(options, rng, () => time.now);
  const join = (seat: number) => connect(seat, wire, time, options);
  const all = options.fps.map((_, seat) => seat);
  const clients = all.map(join);
  let nextRoomTick = START_LEAD_MS;
  let startedAt = START_LEAD_MS;
  let epoch = 'epoch-1';

  function draw(seat: number): void {
    const client = clients[seat]!;
    const actions: ActionFrame['actions'] = { jump: options.press(seat, time.now) };
    client.runtime.acceptHostFrame({ playerIndex: seat, tick: 0, source: 'gamepad', actions });
    time.busy = 0;
    withFrames(client, () => client.frame(time.now));
    client.nextFrameAt = time.now + time.busy + (1_000 / options.fps[seat]!) * (0.8 + rng.next() * 0.4);
  }

  function deliver(): void {
    if (time.now >= nextRoomTick) {
      nextRoomTick += 1_000;
      const tick = Math.floor((time.now - startedAt) / STEP_MS);
      for (const seat of all) wire.relay(all.length, seat, 'net.tick', { epoch, serverTime: time.now, tick });
    }
    for (const { to, type, payload } of wire.due()) clients[to]!.controller.handleMessage(type, payload);
  }

  return {
    clients,
    now: () => time.now,
    /** Runs until `done` or for `limitMs` more of virtual time. */
    run(limitMs: number, done: () => boolean = () => false): void {
      const end = time.now + limitMs;
      while (time.now < end && !done()) {
        time.now += 1;
        deliver();
        for (const seat of all) if (!frozen.has(seat) && clients[seat]!.nextFrameAt <= time.now) draw(seat);
      }
    },
    /** A phone locks or a tab goes to the background: no frames, though messages still reach the page. */
    freeze: (seat: number) => void frozen.add(seat),
    thaw: (seat: number) => void frozen.delete(seat),
    /** The room saw a seat's connection drop, or come back. */
    offline(...seats: number[]): void {
      for (const { controller } of clients)
        controller.handleMessage('net.seats', { seats: seatTable(all.length, [], seats) });
    },
    /** The room's last word once a seat's rejoin window ran out. */
    forfeit(seat: number): void {
      for (const { controller } of clients)
        controller.handleMessage('net.seats', { seats: seatTable(all.length, [seat]) });
    },
    /** The room closes the match and starts the next one with the same seats. */
    rematch(): void {
      for (const { controller } of clients) controller.handleMessage('net.epoch.end', { epoch, tick: 0 });
      epoch = 'epoch-2';
      startedAt = nextRoomTick = time.now + START_LEAD_MS;
      for (const client of clients) {
        client.game.restart();
        startMatch(client.controller, epoch, startedAt, all.length);
      }
    },
    /** The room stops every seat at `tick`. */
    preparePause(tick: number): void {
      for (const { controller } of clients) controller.handleMessage('net.pause.prepare', { epoch, tick });
    },
    /** A page reload: the client comes back with nothing but the room's `net.start`. */
    reload(seat: number): void {
      clients[seat]!.runtime.dispose();
      clients[seat] = join(seat);
    },
    dispose(): void {
      for (const { runtime } of clients) runtime.dispose();
      performance.now = realNow;
    },
  };
}
