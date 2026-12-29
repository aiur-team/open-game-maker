import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { MiniCanvas } from '../mini/index.js';
import { deliverMenuFrame, setMenuControlInputs, setMenuControlLayout } from './host-frames.js';
import { createMenu, type Menu } from './index.js';

/* The host's copy of a pad press on a layout that names no menu action (#4635). */
const inputs = {
  actions: { move: 'stick' as const, attack: 'button' as const, confirm: 'button' as const },
  controls: {
    menu: {
      layout: 'dpad' as const,
      stick: 'move',
      buttons: [{ action: 'confirm', icon: 'confirm' as const, label: 'Confirm', behavior: 'tap' as const }],
    },
  },
};
type Held = { south?: boolean; east?: boolean; direction?: 'up' | 'down' };
let menus: Menu[] = [];
let log: string[] = [];
let index = 100;
let buttons: { pressed: boolean }[];
let pads: Gamepad[];

/** One sample of the host: `attack` is on south, and nothing is on east. */
const host = (held: Held = {}) =>
  deliverMenuFrame({
    source: 'gamepad',
    playerIndex: 0,
    tick: 0,
    browserGamepad: {
      deviceIndex: index,
      bindings: { attack: 'south', confirm: 'west', move: 'leftStick' },
      sampledAt: performance.timeOrigin + performance.now(),
    },
    ...(Object.keys(held).length && {
      menuPad: { south: false, east: false, direction: null, confirm: 'south' as const, ...held },
    }),
    actions: {
      attack: held.south ?? false,
      confirm: false,
      move: { x: 0, y: held.direction ? (held.direction === 'up' ? -1 : 1) : 0 },
    },
  });
const open = (name: string, onSelect = () => {}) => {
  const root = document.body.appendChild(document.createElement('div'));
  const item = (label: string) => ({ label, onSelect: () => (log.push(`${name} ${label}`), onSelect()) });
  const menu = createMenu({
    root,
    items: [item('first'), item('second')],
    onBack: () => log.push(`${name} back`),
  }) as unknown as Menu;
  menus.push(menu);
  return menu;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  setMenuControlInputs(inputs);
  setMenuControlLayout('none');
  index += 1;
  buttons = Array.from({ length: 17 }, () => ({ pressed: false }));
  pads = [];
  vi.stubGlobal('navigator', { getGamepads: () => pads });
  log = [];
  menus = [];
  host();
});
afterEach(() => {
  for (const menu of menus.reverse()) menu.dispose();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(['none', 'menu'])('confirms, goes back and moves once a press on layout "%s"', (layout) => {
  setMenuControlLayout(layout);
  open('title');
  const press = (held: Held) => {
    for (const sample of [held, held, {}]) {
      host(sample);
      vi.advanceTimersByTime(20);
    }
  };
  press({ south: true });
  press({ direction: 'down' });
  press({ south: true });
  press({ east: true });
  expect(log).toEqual(['title first', 'title second', 'title back']);
});

it('does not press a menu with a button that was held before it opened', () => {
  host({ south: true });
  open('title');
  host({ south: true });
  expect(log).toEqual([]);
  host();
  host({ south: true });
  expect(log).toEqual(['title first']);
});

it.each(['host copy', 'direct read'])('acts once when the frame reads the pad too, %s first', (first) => {
  pads = [{ index, connected: true, buttons, axes: [0, 0, 0, 0] } as unknown as Gamepad];
  open('title', () => open('next'));
  vi.advanceTimersByTime(20);
  for (const [button, held] of [
    [0, { south: true }],
    [1, { east: true }],
  ] as const) {
    buttons[button]!.pressed = true;
    if (first === 'direct read') vi.advanceTimersByTime(20);
    host(held);
    vi.advanceTimersByTime(40);
    host(held);
    buttons[button]!.pressed = false;
    vi.advanceTimersByTime(20);
    host();
  }
  expect(log).toEqual(['title first', 'next back']);
});

it('acts once on a canvas menu that a press read from the pad opened, and on the next press', () => {
  const context = new Proxy({} as Record<PropertyKey, unknown>, { get: (target, key) => target[key] ?? (() => {}) });
  const root = { width: 320, height: 240, getContext: () => context } as unknown as MiniCanvas;
  pads = [{ index, connected: true, buttons, axes: [0, 0, 0, 0] } as unknown as Gamepad];
  open('title', () => {
    const items = [{ label: 'only', onSelect: () => log.push('canvas') }];
    menus.push(createMenu({ root, items, onBack: () => log.push('canvas back') }) as unknown as Menu);
  });
  vi.advanceTimersByTime(20);
  for (const [button, held] of [
    [0, { south: true }],
    [0, { south: true }],
    [1, { east: true }],
  ] as const) {
    buttons[button]!.pressed = true;
    vi.advanceTimersByTime(20);
    host(held);
    vi.advanceTimersByTime(20);
    host(held);
    buttons[button]!.pressed = false;
    vi.advanceTimersByTime(20);
    host();
  }
  expect(log).toEqual(['title first', 'canvas', 'canvas back']);
});
