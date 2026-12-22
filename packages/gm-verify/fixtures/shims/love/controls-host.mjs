/* global location, document */
import { createGameFrame } from '../../../../host/src/index.js';

const query = new URLSearchParams(location.search);
const seen = { drawn: false, pauses: 0, rawKeys: [], errors: [] };
/* The app's title screen takes a tap before it loads the game. */
if (query.has('tap')) await new Promise((resolve) => addEventListener('pointerup', resolve, { once: true }));
const frame = createGameFrame({
  container: document.querySelector('#game'),
  gamesOrigin: query.get('games'),
  params: { fixture: query.get('fixture') },
  gameId: 'love',
  buildId: 'fixture',
  build: 'test',
  mode: 'play',
  playerIndex: 0,
  capabilities: ['host.pause', 'host.menuResume'],
  role: () => 'owner',
  onLoad: ({ t }) => (seen.drawn ||= t === 'load.frame'),
  onError: (failure) => seen.errors.push(failure.message),
});
frame.on('host.pause', () => {
  seen.pauses++;
  frame.send('lifecycle.pause', {});
});
frame.on('input.rawKey', ({ code }) => seen.rawKeys.push(code));
globalThis.loveHost = {
  seen,
  pause: () => frame.send('lifecycle.pause', {}),
  resume: () => {
    frame.send('lifecycle.resume', {});
    frame.send('navigation.menuResume', {});
  },
};
