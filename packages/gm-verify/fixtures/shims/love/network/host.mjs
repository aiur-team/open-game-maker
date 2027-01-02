/* global location, document, URLSearchParams, performance, setTimeout, structuredClone */
// SPDX-License-Identifier: CC0-1.0
// Three players in one room. It passes messages on as the room server does: stamped, in order, and at most 30 a second.
import { createGameFrame } from '../../../../../host/src/index.js';

const games = new URLSearchParams(location.search).get('games');
const room = { epoch: '', refused: 0, passed: 0, bytes: 0 };
const seats = [0, 1, 2].map((seat) => ({
  ...{
    seat,
    userId: '',
    name: `P${seat}`,
    team: 0,
    connected: false,
    ready: false,
    forfeited: false,
    spectator: false,
  },
}));
const buckets = seats.map(() => ({ tokens: 30, at: 0 }));
const errors = [];
/** The seat whose messages get lost. */
let losing;
const frames = seats.map(({ seat }) => {
  const container = document.body.appendChild(document.createElement('div'));
  const frame = createGameFrame({
    ...{
      container,
      gamesOrigin: games,
      params: { fixture: 'network' },
      gameId: 'love',
      buildId: 'fixture',
      build: 'test',
    },
    ...{ mode: 'edit', playerIndex: seat, capabilities: ['host.pause', 'host.menuResume'], role: () => 'owner' },
    onLoad: ({ t }) => t === 'load.frame' && (container.dataset.drawn = 'true'),
    onError: (failure) => errors.push(failure.message),
  });
  frame.on('net.event', (payload) => relay(seat, payload));
  return frame;
});

function relay(from, payload) {
  const bucket = buckets[from];
  const now = performance.now();
  bucket.tokens = Math.min(30, bucket.tokens + ((now - bucket.at) / 1000) * 30);
  bucket.at = now;
  if (bucket.tokens < 1 || payload.epoch !== (room.epoch || 'lobby') || !seats[from].connected)
    return (room.refused += 1);
  bucket.tokens -= 1;
  room.passed += 1;
  room.bytes += payload.data.length;
  if (from === losing) return;
  for (const { seat, connected } of seats) {
    if (seat === from || !connected || (payload.target === 'seat' && payload.to !== seat)) continue;
    setTimeout(() => frames[seat].send('net.event', { ...payload, from }), 40);
  }
}

const tell = (type, payload) =>
  setTimeout(() => seats.forEach(({ seat, userId }) => userId && frames[seat].send(type, payload)), 40);
globalThis.loveRoom = {
  ...{ room, errors, games },
  lose: (seat) => (losing = seat),
  press: (seat, id) => frames[seat].send('editor.action', { id }),
  connect(seat, connected) {
    Object.assign(seats[seat], { connected, userId: `user-${seat}` });
    const players = seats.filter(({ userId }) => userId);
    frames[seat].send('net.role', { role: 'peer' });
    frames[seat].send('net.players', {
      local: seat,
      players: players.map(({ seat: playerIndex, name, connected }) => ({ playerIndex, name, connected })),
    });
    tell('net.seats', { epoch: room.epoch, seats: structuredClone(seats) });
  },
  start() {
    room.epoch = 'm1';
    tell('net.start', {
      epoch: 'm1',
      mode: 'host',
      startAt: 0,
      seed: 1,
      primarySeat: 0,
      seats: structuredClone(seats),
    });
  },
};
