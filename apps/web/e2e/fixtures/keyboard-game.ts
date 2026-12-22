import { boot } from '@gm/sdk/core';
import { createMenu } from '@gm/sdk/menu';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/*
 * A solo SDK game for the keyboard, built as the released ones are: its canvas takes the keys, Enter counts one up, and
 * its title (with no way back) and its shop (with one) are the SDK's own menus. The host asks for a name.
 */
const { module } = createCounterGame();
const runtime = await boot(module, { hostOrigin: new URL(document.referrer).origin, build: 'test' });

const canvas = document.body.appendChild(document.createElement('canvas'));
Object.assign(canvas.style, { position: 'fixed', inset: 0, width: '100%', height: '100%', background: '#123' });
runtime.attachInput({ canvas, mapping: { keyboard: { Enter: 'go' }, touch: 'tap', gamepad: {}, pointerLock: false } });

let open: string | undefined;
function openScreen(name: string, item: string, hasBack: boolean) {
  const root = document.body.appendChild(document.createElement('div'));
  root.style.position = 'relative';
  open = name;
  const close = () => {
    menu.dispose();
    root.remove();
    open = undefined;
  };
  const menu = createMenu({
    root,
    items: [{ label: item, onSelect: close }],
    ...(hasBack ? { onBack: close } : { rootScreen: true }),
  });
}
openScreen('title', 'Play', false);

const state = () => ({ count: runtime.instance.serialize().data.counter, paused: runtime.clock.paused, open });
const game = {
  state,
  openShop: () => openScreen('shop', 'Buy', true),
  askName: () => void runtime.host.textEntry?.open({ kind: 'name', maxLength: 8 }),
};
export type KeyboardGame = typeof game;
Object.assign(window, { __keyboardGame: game });
// Without a first frame of its own the shell would reload it as stalled (solo-sdk-game.ts).
window.dispatchEvent(new Event('gm-frame-ready'));
