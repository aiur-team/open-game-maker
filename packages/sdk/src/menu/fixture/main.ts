import type { ActionFrame } from '@ogm/contracts/input';

import { installMiniRealm, type BitmapFontDefinition } from '../../mini/index.js';
import type { MenuItem } from '../index.js';

// One 5×7 bitmap per character in font.png, from left to right.
const glyphs: Record<string, BitmapFontDefinition['glyphs'][string]> = { ' ': [0, 0, 0, 0, 0, 0, 4] };
[...'ACDEILMNOPRSTUVY?'].forEach((letter, index) => {
  glyphs[letter] = [index * 5, 0, 5, 7, 0, 0, 6];
});

const canvas = document.querySelector('canvas')!;
const { width, height } = canvas;
const raw = canvas.getContext('2d', { willReadFrequently: true })!;
const { canvas: root, loadImage, registerBitmapFont } = installMiniRealm(canvas);
const atlas = 'font.png';
registerBitmapFont({ family: 'fixture', size: 8, lineHeight: 8, ascent: 7, atlas, glyphs }, await loadImage(atlas));
root.getContext('2d').font = '16px fixture';

const { createMenu } = await import('../index.js');
const { deliverMenuFrame, setMenuControlInputs } = await import('../host-frames.js');

setMenuControlInputs({
  actions: { navigate: 'stick', accept: 'button', cancel: 'button' },
  controls: {
    gameplay: {
      layout: 'dpad',
      stick: 'navigate',
      buttons: [
        { action: 'accept', icon: 'confirm', label: 'Confirm', behavior: 'tap' },
        { action: 'cancel', icon: 'back', label: 'Back', behavior: 'tap' },
      ],
    },
  },
});

const screens: { title: string; readonly focused: string | undefined; dispose(): void }[] = [];
let resets = 0;
let tick = 0;

function closeScreen() {
  screens.pop()?.dispose();
}

function openScreen(title: string, items: readonly MenuItem[]) {
  const rootScreen = screens.length === 0;
  const menu = createMenu({ root, title, items, rootScreen, onBack: rootScreen ? undefined : closeScreen });
  screens.push({
    title,
    get focused() {
      return menu.focused?.label;
    },
    dispose: () => menu.dispose(),
  });
}

function openConfirm() {
  openScreen('RESET SAVE?', [
    { label: 'CANCEL', primary: true, onSelect: closeScreen },
    {
      label: 'RESET',
      onSelect: () => {
        resets++;
        closeScreen();
      },
    },
  ]);
}

function openOptions() {
  openScreen('OPTIONS', [
    { label: 'SOUND', primary: true, onSelect: () => undefined },
    { label: 'RESET', onSelect: openConfirm },
  ]);
}

openScreen('MINI MENU', [
  { label: 'PLAY', primary: true, onSelect: () => undefined },
  { label: 'OPTIONS', onSelect: openOptions },
]);

const fixture = {
  send(actions: ActionFrame['actions'], act: boolean) {
    deliverMenuFrame({ source: 'gamepad', playerIndex: 0, tick: tick++, actions }, act);
    const active = screens.at(-1);
    return { screen: active?.title, focused: active?.focused, resets };
  },
  readPixels() {
    // The host retained its own 2D context before the shim installed.
    const { data } = raw.getImageData(0, 0, width, height);
    const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
    const colors = new Set<number>();
    let checksum = 0;
    for (const pixel of pixels) {
      colors.add(pixel);
      checksum = Math.imul(checksum, 31) + pixel;
    }
    return { checksum, colors: colors.size };
  },
};

declare global {
  interface Window {
    __miniMenuFixture: typeof fixture;
  }
}

window.__miniMenuFixture = fixture;
