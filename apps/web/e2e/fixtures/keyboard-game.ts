import { boot } from '@gm/sdk/core';
import { createMenu } from '@gm/sdk/menu';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/*
 * A solo SDK game for the keyboard, built as the released ones are: its canvas takes the keys, Enter and W count one up,
 * and its title (with no way back) and its shop (with one) are the SDK's own menus. The host asks for a name and for the
 * options of a run. With `data-keys="window"` on its page it listens there itself, as many games of another engine do.
 */
const { module } = createCounterGame();
const gameOptions = [{ id: 'hints', label: 'Hints', kind: 'toggle' as const, default: true }];
const runtime = await boot(
  { ...module, manifest: { ...module.manifest, gameOptions } },
  { hostOrigin: new URL(document.referrer).origin, build: 'test' },
);

const canvas = document.body.appendChild(document.createElement('canvas'));
Object.assign(canvas.style, { position: 'fixed', inset: 0, width: '100%', height: '100%', background: '#123' });
let presses = 0;
if (document.documentElement.dataset.keys === 'window')
  window.addEventListener('keydown', ({ code, repeat }) => (presses += Number(code === 'KeyW' && !repeat)));
else {
  const keyboard = { Enter: 'go', KeyW: 'go' };
  runtime.attachInput({ canvas, mapping: { keyboard, touch: 'tap', gamepad: {}, pointerLock: false } });
}

let open: string | undefined;
function openScreen(name: string, item: string, hasBack: boolean, after?: () => void) {
  const root = document.body.appendChild(document.createElement('div'));
  root.style.position = 'relative';
  open = name;
  const close = () => {
    menu.dispose();
    root.remove();
    open = undefined;
    after?.();
  };
  const menu = createMenu({
    root,
    items: [{ label: item, onSelect: close }],
    ...(hasBack ? { onBack: close } : { rootScreen: true }),
  });
}
openScreen('title', 'Play', false);

const state = () => ({
  count: Math.max(presses, runtime.instance.serialize().data.counter),
  paused: runtime.clock.paused,
  open,
});
const game = {
  state,
  openShop: () => openScreen('shop', 'Buy', true),
  /** Two screens in a row: a press that counts twice also closes the second. */
  openLevels: () => openScreen('hero', 'Next', false, () => openScreen('level', 'Start', false)),
  askName: () => void runtime.host.textEntry?.open({ kind: 'name', maxLength: 8 }),
  askOptions: () => void runtime.host.runOptions?.({ title: 'New run', options: ['hints'] }),
};
export type KeyboardGame = typeof game;
Object.assign(window, { __keyboardGame: game });
// Without a first frame of its own the shell would reload it as stalled (solo-sdk-game.ts).
window.dispatchEvent(new Event('gm-frame-ready'));
