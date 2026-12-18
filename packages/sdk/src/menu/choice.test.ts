import type { ActionFrame } from '@ogm/contracts/input';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deliverMenuFrame, setMenuControlInputs } from './host-frames.js';
import { createMenu, type Menu } from './index.js';
import { SdkHostApi } from '../core/host-api.js';

/*
 * Kevin 12-18 (#3423, board ControllerMenuMode3423): on a menu the controller keeps the game's own buttons, ← → on the
 * left and ✗ ✓ on the right. ← and → cycle through every character and each move is the same as tapping it; ✓ goes
 * forward and ✗ goes back; tapping still works. This is Blobs' declared menu set.
 */
const inputs = {
  actions: { left: 'button', right: 'button', back: 'button', confirm: 'button', move: 'stick' },
  controls: {
    menu: {
      layout: 'tap',
      buttons: [
        { action: 'left', icon: 'left', label: 'Previous', behavior: 'tap', side: 'left' },
        { action: 'right', icon: 'right', label: 'Next', behavior: 'tap', side: 'left' },
        { action: 'back', icon: 'back', label: 'Back', behavior: 'tap', side: 'right' },
        { action: 'confirm', icon: 'confirm', label: 'Confirm', behavior: 'tap', side: 'right' },
      ],
    },
  },
} as const;

const names = ['chud', 'sylvi', 'husk', 'oswin', 'tilly', 'snivel'];

function select() {
  document.body.innerHTML = `<div id="roster">${names.map((name) => `<button id="${name}">${name}</button>`).join('')}</div>`;
  const taps: string[] = [];
  for (const button of document.querySelectorAll('button'))
    button.addEventListener('click', () => taps.push(button.id));
  return { root: document.querySelector<HTMLElement>('#roster')!, taps };
}

const touch = (actions: ActionFrame['actions']): ActionFrame => ({ playerIndex: 0, tick: 0, source: 'touch', actions });
const press = (action: string) => {
  deliverMenuFrame(touch({ [action]: true }));
  deliverMenuFrame(touch({ [action]: false }));
};
const key = (code: string) => document.body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));

/** Opens menus on Blobs' menu set and disposes them after each test. */
function menus() {
  let opened: Menu[] = [];
  beforeEach(() => {
    setMenuControlInputs(structuredClone(inputs) as never);
    new SdkHostApi(
      () => undefined,
      () => undefined,
    ).controls.set({ layout: 'menu' });
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  });
  afterEach(() => {
    for (const menu of opened) menu.dispose();
    opened = [];
    vi.restoreAllMocks();
  });
  return (...args: Parameters<typeof createMenu>) => {
    const menu = createMenu(...args);
    opened.push(menu);
    return menu;
  };
}

describe('choice screens on the menu controller', () => {
  const open = menus();

  it('taps the next character on →, once per press, and the previous on ←', () => {
    const { root, taps } = select();
    const menu = open({ root, choice: { onConfirm: vi.fn() } });
    deliverMenuFrame(touch({ right: true }));
    deliverMenuFrame(touch({ right: true }));
    deliverMenuFrame(touch({ right: false }));
    expect(menu.focused?.id).toBe('sylvi');
    expect(taps).toEqual(['sylvi']);
    press('right');
    press('left');
    expect(taps).toEqual(['sylvi', 'husk', 'sylvi']);
  });

  it('cycles through every character: → from the end of a row and of the list, ← from the first', () => {
    const { root, taps } = select();
    const menu = open({ root, initial: document.querySelector<HTMLElement>('#husk'), choice: { onConfirm: vi.fn() } });
    press('right');
    expect(menu.focused?.id).toBe('oswin');
    for (let i = 0; i < 3; i++) press('right');
    expect(taps.at(-1)).toBe('chud');
    press('left');
    expect(taps).toEqual(['oswin', 'tilly', 'snivel', 'chud', 'snivel']);
  });

  it('goes forward on ✓ without tapping the character again, and back one screen on ✗', () => {
    const { root, taps } = select();
    const onConfirm = vi.fn();
    const onBack = vi.fn();
    open({ root, onBack, choice: { onConfirm } });
    press('confirm');
    press('back');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(taps).toEqual([]);
  });

  it('continues from a character the player tapped', () => {
    const { root, taps } = select();
    const menu = open({ root, choice: { onConfirm: vi.fn() } });
    document.querySelector<HTMLElement>('#tilly')!.click();
    expect(menu.focused?.id).toBe('tilly');
    press('right');
    expect(taps).toEqual(['tilly', 'snivel']);
  });

  it('gives the keyboard the same moves and forward step', () => {
    const { root, taps } = select();
    const onConfirm = vi.fn();
    open({ root, choice: { onConfirm } });
    key('ArrowRight');
    key('ArrowLeft');
    key('ArrowLeft');
    key('Enter');
    expect(taps).toEqual(['sylvi', 'chud', 'snivel']);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('choice screens with two thumbs, game re-renders and other sets', () => {
  const open = menus();

  it('moves once per arrow press when a thumb holds or rolls across both arrows', () => {
    const { root, taps } = select();
    open({ root, choice: { onConfirm: vi.fn() } });
    deliverMenuFrame(touch({ right: true }));
    deliverMenuFrame(touch({ right: true, left: true }));
    deliverMenuFrame(touch({ right: true, left: false }));
    expect(taps).toEqual(['sylvi']);
    deliverMenuFrame(touch({ right: true, left: true }));
    deliverMenuFrame(touch({ right: false, left: true }));
    expect(taps).toEqual(['sylvi', 'chud']);
  });

  it('keeps the place of a tapped character when the game re-renders the roster or stops the click', () => {
    const { root, taps } = select();
    const menu = open({ root, choice: { onConfirm: vi.fn() } });
    const rerender = () => {
      root.innerHTML = names.map((name) => `<button id="${name}">${name}</button>`).join('');
      for (const button of root.querySelectorAll('button')) {
        button.addEventListener('click', (event) => {
          taps.push(button.id);
          if (button.id === 'husk') event.stopPropagation();
          else rerender();
        });
      }
    };
    rerender();
    root.querySelector<HTMLElement>('#tilly')!.click();
    press('right');
    expect(taps).toEqual(['tilly', 'snivel']);
    root.querySelector<HTMLElement>('#husk')!.click();
    expect(menu.focused?.id).toBe('husk');
    press('left');
    expect(taps.at(-1)).toBe('sylvi');
  });

  it("confirms with a set's first button that is not ✗, ← or → when the set has no ✓ icon", () => {
    setMenuControlInputs({
      ...structuredClone(inputs),
      controls: {
        menu: {
          layout: 'tap',
          buttons: [
            { action: 'left', icon: 'left', behavior: 'tap', side: 'left' },
            { action: 'right', icon: 'right', behavior: 'tap', side: 'left' },
            { action: 'back', icon: 'back', behavior: 'tap', side: 'right' },
            { action: 'confirm', icon: 'action', behavior: 'tap', side: 'right' },
          ],
        },
      },
    } as never);
    new SdkHostApi(
      () => undefined,
      () => undefined,
    ).controls.set({ layout: 'menu' });
    const { root } = select();
    const onConfirm = vi.fn();
    open({ root, choice: { onConfirm } });
    press('left');
    expect(onConfirm).not.toHaveBeenCalled();
    press('confirm');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('only moves focus with ← and → on an ordinary menu, and never confirms with them', () => {
    const { root, taps } = select();
    const menu = open({ root });
    press('right');
    expect(menu.focused?.id).toBe('sylvi');
    expect(taps).toEqual([]);
    press('confirm');
    expect(taps).toEqual(['sylvi']);
  });
});
