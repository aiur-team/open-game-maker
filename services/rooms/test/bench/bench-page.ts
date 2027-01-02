import type { Envelope, GameModule } from '@ogm/contracts';
import { z } from 'zod';

import { attachBridgeForwarding } from '../../../../apps/web/src/net/bridge-forwarding.js';
import { RoomClient, type RoomGrant } from '../../../../apps/web/src/net/room-client.js';
import { createRoomStore } from '../../../../apps/web/src/net/room-store.js';
import { boot } from '../../../../packages/sdk/src/core/boot.js';
import type { RuntimeImpl } from '../../../../packages/sdk/src/core/runtime.js';
import { type BenchTransport, type Connection, PIN } from './bench-room.js';
import { useWire, type Wire } from './game-wire.js';
import { createPressGame } from './press-game.js';

export const FRAME_MS = 16;
type Frame = (nowMs: number) => void;

/** Whose game runs now: it gets the next animation frame that is asked for. */
let drawing: { frame?: Frame } = {};
export const requestFrame = (callback: Frame) => ((drawing.frame = callback), 1);

/** The game, started by the real SDK, at the end of a wire. */
async function startGame(hear: (message: Envelope<string, unknown>) => void) {
  const mine: { frame?: Frame } = {};
  const game = createPressGame(4);
  const wire: Wire = { onMessage: () => undefined, send: hear };
  const tell = (t: string, payload: unknown) => {
    drawing = mine;
    wire.onMessage({ v: 1, id: 'bench', t, payload });
  };
  useWire(wire);
  drawing = mine;
  const starting = boot(gameModule(game), { hostOrigin: 'https://app.test', build: 'published' });
  tell('hello', { protocol: 1, capabilities: [], mode: 'play', build: 'published', playerIndex: 0 });
  const runtime = (await starting) as RuntimeImpl<unknown, unknown>;
  runtime.onStep((_dt, frames) => game.step(runtime.clock.tick, frames));
  runtime.net.onStart(() => game.restart());
  const draw = () => {
    drawing = mine;
    mine.frame?.(performance.now());
  };
  return { game, runtime, tell, draw };
}

function gameModule(game: ReturnType<typeof createPressGame>): GameModule<unknown, unknown> {
  const manifest = {
    id: 'bench',
    sdk: '*',
    title: 'Bench',
    inputs: { actions: { jump: 'button' } },
    presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
    view: 'topdown',
    dimension: '2d',
    capabilities: [],
    palette: { categories: [], items: [] },
    tools: [],
    gizmos: {},
    saves: false,
    overrides: { aliases: {}, retired: [] },
    net: { authority: 'per-seat', maxSeats: 4 },
  };
  const nothing = () => undefined;
  const hooks = { pause: nothing, resume: nothing, dispose: nothing, serialize: () => ({}), applyDesign: () => 'live' };
  return { manifest, designSchema: z.object({}), controls: [], mount: async () => ({ net: game, ...hooks }) } as never;
}

export class BenchPage {
  readonly store = createRoomStore();
  readonly client: RoomClient;
  game!: ReturnType<typeof createPressGame>;
  runtime!: RuntimeImpl<unknown, unknown>;
  connection!: Connection;
  private transport!: BenchTransport;
  private parts!: Awaited<ReturnType<typeof startGame>>;
  private pressed: (nowMs: number) => boolean = () => false;
  private online = true;
  private looks = true;
  private held = false;
  private saidBack = false;
  private closed = false;
  private nextFrameAt = 0;

  constructor(
    readonly userId: string,
    connect: (userId: string) => BenchTransport,
  ) {
    const network = () => {
      if (!this.online) throw new TypeError('Load failed');
    };
    const joinById = async () => {
      network();
      this.transport = connect(userId);
      this.connection = this.transport.connection;
      return this.transport;
    };
    this.client = new RoomClient({
      roomsUrl: 'ws://bench.test',
      store: this.store,
      fetchGrant: async () => (network(), this.grant()),
      clientFactory: () => ({ joinById, reconnect: () => Promise.reject(new Error('not honoured')) }),
    });
  }

  private grant = (): RoomGrant => ({ grant: this.userId, pin: PIN, expiresAt: Date.now() + 3_600_000 });

  async open(): Promise<this> {
    const { client, store } = this;
    let hear: (message: Envelope<string, unknown>) => void = () => undefined;
    this.parts = await startGame((message) => hear(message));
    this.game = this.parts.game;
    this.runtime = this.parts.runtime;
    const bridge = {
      send: ({ t, payload }: Envelope<string, unknown>) => void (this.closed || this.parts.tell(t, payload)),
    };
    const forwarding = attachBridgeForwarding({ bridge: bridge as never, client, store });
    hear = (message) => forwarding.handleGameMessage(message);
    store.subscribe(() => this.follow());
    await client.join({ roomId: 'room-bench', ...this.grant() });
    return this;
  }

  private follow(): void {
    /* As GameScreen does: the room's pause, or a page that its player has left, holds the game. */
    const { matchAway, matchPause, status, you } = this.store.getState();
    const hold = !this.looks || matchPause !== undefined;
    if (hold !== this.held) this.parts.tell(hold ? 'lifecycle.pause' : 'lifecycle.resume', {});
    this.held = hold;
    /* As `useAwayReturn` does: whom the room counts as missing although he looks at the page is back. */
    const back = this.looks && status === 'connected' && matchAway?.away.some(({ userId }) => userId === you?.userId);
    if (back && !this.saidBack) this.client.send({ t: 'match.pause.request', away: false });
    this.saidBack = back === true;
  }

  get tick(): number {
    return this.runtime.clock.tick;
  }

  /** Whether this player holds the button at a time. */
  press(pressed: (nowMs: number) => boolean): void {
    this.pressed = pressed;
  }

  draw(): void {
    if (this.closed || !this.looks || Date.now() < this.nextFrameAt) return;
    this.nextFrameAt = Date.now() + FRAME_MS;
    const playerIndex = this.store.getState().you?.playerIndex ?? 0;
    const actions = { jump: this.pressed(Date.now()) };
    this.runtime.acceptHostFrame({ playerIndex, tick: 0, source: 'gamepad', actions });
    this.parts.draw();
  }

  /** He opens another app, or puts the phone away. */
  hide(): void {
    this.looks = false;
    this.pause();
    this.client.send({ t: 'match.pause.request', away: true });
    this.follow();
  }

  show(): void {
    this.looks = true;
    this.follow();
  }

  /** The phone is locked: nothing runs on the page, and its connection stays open. */
  sleep(): void {
    this.looks = false;
    this.connection.asleep = [];
  }

  wake(): void {
    const waiting = this.connection.asleep ?? [];
    delete this.connection.asleep;
    for (const work of waiting) work();
    this.show();
  }

  /** The menu, and Resume in it. */
  pause = () => this.client.send({ t: 'match.pause.request' });
  resume = () => this.client.send({ t: 'match.resume.request' });

  /** No network from now on. Neither the page nor the room has noticed yet. */
  loseNetwork(): void {
    this.online = false;
    Object.assign(this.connection, { toPage: false, toRoom: false });
  }

  /** The network is there again, and the page notices that its old connection is dead. */
  findNetwork(): void {
    this.online = true;
    void this.transport.leave(false);
  }

  close(): void {
    this.closed = true;
    void this.client.leave(false, false);
    this.runtime.dispose();
  }
}
