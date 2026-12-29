import type { NetSeat, NetStart } from '@ogm/contracts';

import { decodeBase64, encodeBase64, NET_LIMITS } from '../../net/codec.js';
import { luaTable } from './design.js';

/** The file in which the game finds what the room said since it last asked. */
const inbox = '/ogm-online';
/** A page that nobody looks at runs no frame, so nothing reads the messages. Beyond this many the game is told instead. */
const maxWaiting = 600;

interface OnlineEngine {
  FS?: { writeFile(path: string, data: string): void };
}

type Player = { playerIndex: number; name: string; connected: boolean };
type Send = (type: 'net.event' | 'net.ready' | 'net.start.request' | 'net.end.request', payload: object) => void;

/** Keeps what the host says about the room. */
function roomFacts() {
  let local: number | undefined;
  let first: number | undefined;
  let players: readonly Player[] = [];
  let seats: readonly NetSeat[] | undefined;
  let match: { epoch: string; seed: number } | undefined;
  /** Counts signs of life of the room, so a game can tell its own dead connection from another player's. */
  let beats = 0;
  const present = () =>
    seats
      ? seats
          .filter(({ userId, connected, forfeited, spectator }) => userId && connected && !forfeited && !spectator)
          .map(({ seat, name }) => ({ seat, name }))
      : players.filter(({ connected }) => connected).map(({ playerIndex, name }) => ({ seat: playerIndex, name }));
  return {
    /** This player's seat. One who only watches has none. */
    seat: () => (local === undefined || local < 0 ? undefined : local),
    match: () => match?.epoch,
    told() {
      const seats = present();
      // Before a match the room takes the lowest seat that is there, and says so only once the match begins.
      const starts = match ? first : seats.map(({ seat }) => seat).sort((a, b) => a - b)[0];
      return { seat: local, first: starts, seats, match: match?.epoch, seed: match?.seed, beats };
    },
    /** True when this device comes back into a match it was in: the room says its start once, and again then. */
    handle(type: string, payload: unknown): boolean {
      if (type === 'net.tick') beats += 1;
      else if (type === 'net.players') ({ local, players } = payload as { local: number; players: Player[] });
      else if (type === 'net.seats') ({ seats } = payload as { seats: NetSeat[] });
      else if (type === 'net.primary') first = (payload as { seat: number }).seat;
      else if (type === 'net.epoch.end' || type === 'net.start.cancel') match = undefined;
      else if (type === 'net.start') {
        const start = payload as NetStart;
        const again = match?.epoch === start.epoch;
        match = { epoch: start.epoch, seed: start.seed };
        first = start.primarySeat;
        seats = start.seats;
        return again;
      } else if (type === 'net.room.detached') {
        local = first = seats = match = undefined;
        players = [];
      }
      return false;
    },
  };
}

/**
 * Carries a room to `love.ogm.online`: who is in it, whether a match runs, and the messages of the players' games. What
 * those say, and which of the games leads the match, is the game's own business. A request is one text:
 * `receive`, `ready,1`, `start`, `finish`, `leave`, `invite`, or `send,<seat or *>,<text>`.
 */
export function createLoveOnline(send: Send, leave: () => void, invite: () => void) {
  const room = roomFacts();
  let engine: OnlineEngine | undefined;
  /** Counts the times that messages may have been lost: too many waited, or the connection broke during a match. */
  let missed = 0;
  let sequence = 0;
  let changed = false;
  let waiting: string[] = [];

  function receive() {
    if (!changed && waiting.length === 0) return;
    const facts = room.seat() === undefined ? '' : `room=${luaTable({ ...room.told(), missed })},`;
    engine?.FS?.writeFile(inbox, `{${facts}messages={${waiting.join(',')}}}`);
    waiting = [];
    changed = false;
  }

  function sendText(target: string, text: string) {
    const from = room.seat();
    if (from === undefined) return;
    const bytes = new TextEncoder().encode(text);
    if (bytes.byteLength > NET_LIMITS.eventBytes)
      return console.warn('love.ogm.online.send refused a message that is too long');
    sequence += 1;
    send('net.event', {
      epoch: room.match() ?? 'lobby',
      id: `${from}-${sequence}`,
      seq: sequence,
      from,
      ...(target === '*' ? { target: 'all' } : { target: 'seat', to: Number(target) }),
      data: encodeBase64(bytes),
    });
  }

  function lost() {
    waiting = [];
    missed += 1;
  }

  return {
    ready(module: object) {
      engine = module as OnlineEngine;
    },
    /** What the game asked for. */
    request(text: string) {
      const [name, value = ''] = text.split(',', 2);
      const epoch = room.match();
      if (name === 'receive') receive();
      else if (name === 'send' && /^(?:\*|\d)$/u.test(value))
        sendText(value, text.slice(name.length + value.length + 2));
      else if (name === 'ready') send('net.ready', { ready: value === '1' });
      else if (name === 'start') send('net.start.request', {});
      else if (name === 'finish' && epoch) send('net.end.request', { epoch });
      else if (name === 'leave') leave();
      else if (name === 'invite') invite();
    },
    /** What the host says about the room. */
    handle(type: string, payload: unknown) {
      if (type === 'net.event') {
        const { from, data } = payload as { from?: number; data: string };
        if (from === undefined) return;
        if (waiting.length >= maxWaiting) lost();
        let text: string;
        try {
          text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(decodeBase64(data));
        } catch {
          // Not what `send` makes, so not from this game.
          return;
        }
        waiting.push(luaTable({ from, text }));
      } else {
        if (room.handle(type, payload)) lost();
        if (type === 'net.room.detached') waiting = [];
      }
      changed = true;
    },
  };
}
