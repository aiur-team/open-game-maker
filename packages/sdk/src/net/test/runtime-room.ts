import type { ActionFrame, GameInstance, GameManifest } from '@ogm/contracts';

import { STEP_MS } from '../../core/clock.js';
import { EventRing } from '../../core/events.js';
import type { SdkHostApi } from '../../core/host-api.js';
import { SeededRng } from '../../core/rng.js';
import { RuntimeImpl } from '../../core/runtime.js';
import { createNetController, type NetController } from '../index.js';
import { createVersusGame, type VersusGame } from './versus-game.js';

/**
 * Two browsers and a room, in virtual time: each client runs the real live loop on its own uneven frames, and the
 * room relays in order over a link with latency and jitter, routes recoveries and broadcasts its tick once a second.
 */
export interface Link {
  latencyMs: number;
  jitterMs: number;
}

export interface RoomOptions {
  /** Frames per second each client draws at; a frame varies by up to 40 %. */
  fps: readonly [number, number];
  link: Link | ((nowMs: number) => Link);
  /** Milliseconds one game step keeps a client's browser busy. */
  stepCostMs?: readonly [number, number];
  seed?: number;
  /** Whether a seat's button is down at `nowMs`. */
  press(seat: number, nowMs: number): boolean;
  /** True loses the message, as a room over its rate limit does. */
  lose?(nowMs: number, sender: number, type: string): boolean;
}

interface Client {
  game: VersusGame;
  runtime: RuntimeImpl<unknown, unknown>;
  controller: NetController;
  frame: (nowMs: number) => void;
  nextFrameAt: number;
}

const manifest = {
  inputs: { actions: { jump: 'button' } },
  net: { authority: 'per-seat', maxSeats: 2 },
} as unknown as GameManifest;
const START_LEAD_MS = 1_000;

export function createRuntimeRoom(options: RoomOptions) {
  const rng = new SeededRng(options.seed ?? 1);
  const time = { now: 0, busy: 0 };
  const frozen = new Set<number>();
  const realNow = performance.now.bind(performance);
  performance.now = () => time.now + time.busy;
  const queue: { due: number; to: number; type: string; payload: unknown }[] = [];
  const lastDue = new Map<string, number>();
  const clients: Client[] = [];
  let nextRoomTick = START_LEAD_MS;

  /* One ordered socket per pair: jitter delays a message, it never lets a later one overtake it. */
  function relay(sender: number, to: number, type: string, payload: unknown): void {
    const pair = `${sender}:${to}`;
    const link = typeof options.link === 'function' ? options.link(time.now) : options.link;
    const due = Math.max(lastDue.get(pair) ?? 0, time.now + link.latencyMs + rng.next() * link.jitterMs);
    lastDue.set(pair, due);
    queue.push({ due, to, type, payload: structuredClone(payload) });
  }

  function send(sender: number, type: string, payload: unknown): void {
    if (options.lose?.(time.now, sender, type)) return;
    const request = payload as { scope?: string; seat?: number };
    if (type === 'net.recovery.request' && (request.scope === 'shared' ? 0 : request.seat) === sender) return;
    relay(sender, 1 - sender, type, payload);
  }

  function connect(seat: number): Client {
    const game = createVersusGame();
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
      manifest,
      hooks: game,
      localPlayerIndex: seat,
      send: (type, payload) => send(seat, type, payload),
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
      time.busy += options.stepCostMs?.[seat] ?? 0;
      game.step(runtime.clock.tick, frames);
    });
    const client: Client = { game, runtime, controller, frame: () => undefined, nextFrameAt: time.now };
    const global = globalThis as { requestAnimationFrame?: unknown };
    const before = global.requestAnimationFrame;
    global.requestAnimationFrame = (callback: (nowMs: number) => void) => {
      client.frame = callback;
      return 1;
    };
    runtime.startLiveLoop();
    global.requestAnimationFrame = before;
    relayStart(client);
    return client;
  }

  const seatTable = (forfeited: readonly number[] = [], offline: readonly number[] = []) =>
    [0, 1].map((seat) => ({
      seat,
      userId: `u${seat}`,
      name: `P${seat}`,
      team: 0,
      connected: !forfeited.includes(seat) && !offline.includes(seat),
      ready: true,
      forfeited: forfeited.includes(seat),
      spectator: false,
    }));

  function relayStart(client: Client): void {
    client.controller.handleMessage('net.start', {
      epoch: 'epoch-1',
      mode: 'per-seat',
      seed: 7,
      startAt: START_LEAD_MS,
      primarySeat: 0,
      seats: seatTable(),
    });
  }

  function draw(seat: number): void {
    const client = clients[seat]!;
    const actions: ActionFrame['actions'] = { jump: options.press(seat, time.now) };
    client.runtime.acceptHostFrame({ playerIndex: seat, tick: 0, source: 'gamepad', actions });
    const global = globalThis as { requestAnimationFrame?: unknown };
    const before = global.requestAnimationFrame;
    global.requestAnimationFrame = (callback: (nowMs: number) => void) => {
      client.frame = callback;
      return 1;
    };
    time.busy = 0;
    client.frame(time.now);
    global.requestAnimationFrame = before;
    client.nextFrameAt = time.now + time.busy + (1_000 / options.fps[seat]!) * (0.8 + rng.next() * 0.4);
  }

  function deliver(): void {
    if (time.now >= nextRoomTick) {
      nextRoomTick += 1_000;
      const tick = Math.floor((time.now - START_LEAD_MS) / STEP_MS);
      for (const seat of [0, 1]) relay(2, seat, 'net.tick', { epoch: 'epoch-1', serverTime: time.now, tick });
    }
    for (const message of queue.filter(({ due }) => due <= time.now)) {
      queue.splice(queue.indexOf(message), 1);
      clients[message.to]!.controller.handleMessage(message.type, message.payload);
    }
  }

  clients.push(connect(0), connect(1));
  return {
    clients,
    now: () => time.now,
    /** Runs until `done` or for `limitMs` more of virtual time. */
    run(limitMs: number, done: () => boolean = () => false): void {
      const end = time.now + limitMs;
      while (time.now < end && !done()) {
        time.now += 1;
        deliver();
        for (const seat of [0, 1]) if (!frozen.has(seat) && clients[seat]!.nextFrameAt <= time.now) draw(seat);
      }
    },
    /** A phone locks or a tab goes to the background: no frames, though messages still reach the page. */
    freeze: (seat: number) => void frozen.add(seat),
    thaw: (seat: number) => void frozen.delete(seat),
    /** The room saw a seat's connection drop, or come back. */
    offline(...seats: number[]): void {
      for (const { controller } of clients) controller.handleMessage('net.seats', { seats: seatTable([], seats) });
    },
    /** The room's last word once a seat's rejoin window ran out. */
    forfeit(seat: number): void {
      for (const { controller } of clients) controller.handleMessage('net.seats', { seats: seatTable([seat]) });
    },
    /** A page reload: the client comes back with nothing but the room's `net.start`. */
    reload(seat: number): void {
      clients[seat]!.runtime.dispose();
      clients[seat] = connect(seat);
    },
    dispose(): void {
      for (const { runtime } of clients) runtime.dispose();
      performance.now = realNow;
    },
  };
}
