/* global location, document, URLSearchParams */
// SPDX-License-Identifier: CC0-1.0
import { createGameFrame } from '../../../../../host/src/index.js';

const query = new URLSearchParams(location.search);
const seen = { drawn: false, applied: [], errors: [], net: [] };
let rev = 0;
const apply = (globals) =>
  frame.send('design.apply', { rev: ++rev, doc: { schemaVersion: 1, globals, entities: {} }, patches: [] });
const frame = createGameFrame({
  container: document.querySelector('#game'),
  gamesOrigin: query.get('games'),
  params: { fixture: query.get('fixture') },
  gameId: 'love',
  buildId: 'fixture',
  build: 'test',
  mode: query.get('mode'),
  playerIndex: 0,
  capabilities: ['host.pause', 'host.menuResume'],
  role: () => 'owner',
  onLoad: ({ t }) => (seen.drawn ||= t === 'load.frame'),
  onError: (failure) => seen.errors.push(failure.message),
});
/* A value the editor holds from the start arrives as soon as the game is ready for it. */
frame.on('ready', () => query.has('initial') && apply(JSON.parse(query.get('initial'))));
frame.on('design.applied', ({ result }) => seen.applied.push(result));
for (const t of [
  'host.pause',
  'net.event',
  'net.ready',
  'net.start.request',
  'net.end.request',
  'net.room.leave',
  'net.snapshot',
])
  frame.on(t, (payload) => seen.net.push([t, payload]));
globalThis.loveDesignHost = {
  seen,
  apply,
  room: (t, payload) => frame.send(t, payload),
  action: (id) => frame.send('editor.action', { id }),
  pause: () => frame.send('lifecycle.pause', {}),
  resume: () => frame.send('lifecycle.resume', {}),
};
