import { boot } from '@gm/sdk/core';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

declare const __LOBBY_IN_GAME__: boolean;
declare const __COUNTS_PRESSES__: boolean;

/* A game that shows its own lobby in a room, as Blobs does: who is here, Ready and Start. */
const { module } = createCounterGame();
module.manifest.net = { authority: 'per-seat', maxSeats: 2 };
if (__LOBBY_IN_GAME__) module.manifest.lobbyInGame = true;
// The host puts these on A, X and B, in this order.
if (__COUNTS_PRESSES__) module.manifest.inputs = { actions: { confirm: 'button', other: 'button', back: 'button' } };
const mount = module.mount;
module.mount = async (...args) => {
  const instance = await mount(...args);
  const replay = { capture: () => ({ tick: 0, state: {} }), restore: () => undefined, digest: () => [0] };
  return { ...instance, net: { ...instance.net, ...replay } };
};

const runtime = await boot(module, { hostOrigin: new URL(document.referrer).origin, build: 'test' });
const { net } = runtime;
if (__COUNTS_PRESSES__) {
  /* Every press that gets into the frame, whatever the game would do with it: from the host and from the keyboard. */
  const presses: string[] = [];
  let down: string[] = [];
  runtime.onRawHostInput(({ source, actions }) => {
    if (source !== 'gamepad') return;
    const now = Object.keys(actions).filter((action) => actions[action] === true);
    presses.push(...now.filter((action) => !down.includes(action)));
    down = now;
  });
  window.addEventListener('keydown', ({ code, repeat }) => repeat || presses.push(code), true);
  Object.assign(window, { __presses: presses });
}
document.body.style.cssText =
  'display:grid;place-content:center;gap:12px;height:100vh;margin:0;background:#2a6f97;color:#fff;font:700 22px system-ui';
const element = (tag: string, textContent: string, onclick: (() => void) | null = null) =>
  Object.assign(document.createElement(tag), { textContent, onclick });
const draw = () => {
  if (net.started) return document.body.replaceChildren(element('h1', 'Match'));
  const mine = net.seats.find(({ seat }) => seat === net.localSeat);
  document.body.replaceChildren(
    element('h1', 'Pick your blob'),
    ...net.seats.map(({ name, ready }) => element('p', `${name}: ${ready ? 'ready' : 'waiting'}`)),
    element('button', 'Ready', () => net.setReady(!mine?.ready)),
    element('button', 'Start', () => net.requestStart()),
  );
};
net.onSeats(draw);
net.onStart(draw);
draw();
// This fixture draws no canvas, so it reports its own first frame, as solo-sdk-game.ts does.
window.dispatchEvent(new Event('gm-frame-ready'));
