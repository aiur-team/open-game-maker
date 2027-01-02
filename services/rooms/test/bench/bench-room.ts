import { CloseCode, type Client } from '@colyseus/core';

import type { RoomTransport } from '../../../../apps/web/src/net/room-client.js';
import { GameRoom, type GameRoomOptions } from '../../src/game-room.js';
import { DEFAULT_ROOM_TIMINGS } from '../../src/lifecycle.js';

/** One way between a page and the room. */
const LATENCY_MS = 30;
export const PIN = { gameId: 'g_bench', branchId: 'main', buildId: 'build-1' };

/** A page's connection. Without `toPage` or `toRoom` what is sent that way is lost, and neither end notices. */
export type Connection = {
  client: Client;
  toPage: boolean;
  toRoom: boolean;
  /** What waits for a page that the phone has put to sleep. */
  asleep?: (() => void)[];
  heard: { state(state: unknown): void; message(type: string, payload: unknown): void; leave(code: number): void };
};
export type BenchTransport = RoomTransport & { connection: Connection };

/** A sleeping page hears everything at once when it wakes. */
function reach(page: Omit<Connection, 'client'>, work: () => void): void {
  if (!page.toPage) return;
  if (page.asleep) page.asleep.push(work);
  else work();
}
const later = (work: () => void) => void setTimeout(work, LATENCY_MS);
const nothing = () => undefined;

/** The real room without its server: its clients are at the other end of a `setTimeout`. */
export class BenchRoom {
  readonly room = new GameRoom();
  private readonly clients = this.room.clients as unknown as Client[];
  private readonly connections: Connection[] = [];
  private hear!: (client: Client, type: string, payload: unknown) => void;
  private lastState = '';
  private sessions = 0;

  constructor(options: Partial<GameRoomOptions>) {
    this.room.roomId = 'room-bench';
    Object.assign(this.room, {
      onMessage: (_type: string, listener: typeof this.hear) => void (this.hear = listener),
      broadcast: (type: string, payload: unknown, { except }: { except?: Client } = {}) => {
        for (const client of [...this.clients]) if (client !== except) client.send(type, payload);
      },
      disconnect: async () => undefined,
    });
    const runtime = {
      grantSecret: '',
      internalSecret: '',
      apiInternalUrl: 'http://127.0.0.1:1',
      gamesOrigin: 'https://games.example.test',
      timings: DEFAULT_ROOM_TIMINGS,
      fetchFn: async () => new Response(null, { status: 204 }),
    };
    const match = { protocol: 2, mode: 'per-seat', initialPhase: 'playing' } as const;
    this.room.onCreate({ ...PIN, ownerId: 'host', maxPlayers: 4, ...match, runtime, ...options });
    this.room.clock.start();
  }

  /** The room's clock moves, and the pages hear of a changed state. */
  tick(): void {
    this.room.clock.tick();
    const state = JSON.stringify(this.room.state.toJSON());
    if (state === this.lastState) return;
    this.lastState = state;
    for (const connection of this.connections) {
      if (!this.clients.includes(connection.client)) continue;
      later(() => reach(connection, () => connection.heard.state(JSON.parse(state))));
    }
  }

  /** What the room does when a connection ends, however it ends. */
  drop({ client }: Connection, code = 1006): void {
    const at = this.clients.indexOf(client);
    if (at < 0) return;
    this.clients.splice(at, 1);
    Object.assign(client, { readyState: 3 });
    void this.room.onLeave(client, code);
  }

  /** A join. The grant is taken as read. */
  connect(userId: string, deviceId?: string): BenchTransport {
    const sessionId = `s${++this.sessions}-${userId}`;
    const role = userId === 'host' ? 'owner' : 'player';
    const grant = { sub: userId, name: userId, role, jti: sessionId, ...(deviceId && { deviceId }) };
    this.room['evaluateV2Join']({}, grant as never);
    const connection: Omit<Connection, 'client'> = {
      toPage: true,
      toRoom: true,
      heard: { state: nothing, message: nothing, leave: nothing },
    };
    const client = {
      sessionId,
      auth: grant,
      readyState: 1,
      send(type: string, payload: unknown) {
        const copy = structuredClone(payload);
        later(() => reach(connection, () => connection.heard.message(type, copy)));
      },
      leave: (code = 1000) => {
        Object.assign(client, { readyState: 2 });
        later(() => this.drop(joined, code));
        later(() => reach(connection, () => connection.heard.leave(code)));
      },
    } as unknown as Client;
    const joined: Connection = Object.assign(connection, { client });
    this.connections.push(joined);
    this.clients.push(client);
    this.room.onJoin(client, {}, grant as never);
    return this.transport(joined, structuredClone(this.room.state.toJSON()));
  }

  private transport(connection: Connection, state: unknown): BenchTransport {
    const { client, heard } = connection;
    const signal = <T>(add: (listener: T) => void) => Object.assign(add, { remove: nothing });
    return {
      connection,
      sessionId: client.sessionId,
      reconnectionToken: '',
      onStateChange: signal((listener: Connection['heard']['state']) => {
        heard.state = listener;
        listener(state);
      }),
      onLeave: signal((listener: Connection['heard']['leave']) => void (heard.leave = listener)),
      onMessage: (_type, listener) => {
        heard.message = listener;
        return () => void (heard.message = nothing);
      },
      send: (type, payload) => {
        if (connection.asleep) return;
        const copy = structuredClone(payload);
        later(() => connection.toRoom && this.clients.includes(client) && this.hear(client, type, copy));
      },
      leave: async (consented = true) => {
        later(() => connection.toRoom && this.drop(connection, consented ? CloseCode.CONSENTED : 1006));
        if (!consented) heard.leave(1006);
      },
    };
  }
}
