import { GamepadPoller, mountTextEntry } from '@gm/host';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSettings, saveSettings } from '../../features/editor/hud/settings';

type Input = typeof import('./gamepad');

// A fake pad and a hand-cranked animation frame: each frame() call runs one poll at time t.
let pad: {
  id: string;
  index: number;
  connected: boolean;
  axes: number[];
  buttons: { pressed: boolean; value: number }[];
};
let pending: FrameRequestCallback | null = null;
let input: Input;
let stop: () => void;
let keys: string[];

const setButton = (i: number, pressed: boolean) => {
  pad.buttons[i] = { pressed, value: pressed ? 1 : 0 };
};
const frame = (t: number) => {
  const cb = pending!;
  pending = null;
  cb(t);
};

beforeEach(async () => {
  vi.resetModules();
  input = await import('./gamepad');
  localStorage.clear();
  pad = {
    id: '',
    index: 0,
    connected: true,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
  };
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    pending = cb;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    pending = null;
  });
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad, null] });
  keys = [];
  document.body.innerHTML = '<button id="start">Start</button>';
  document.querySelector<HTMLButtonElement>('#start')!.focus();
  document.addEventListener('keydown', record);
  stop = input.startGamepadPoller();
});

afterEach(() => {
  stop();
  document.removeEventListener('keydown', record);
  vi.unstubAllGlobals();
});

function record(e: KeyboardEvent) {
  keys.push(`${(e.target as HTMLElement).id || 'body'}:${e.key}`);
}

describe('gamepad poller', () => {
  it('turns an A press into one Enter on the focused control', () => {
    frame(0);
    setButton(0, true);
    frame(16);

    expect(keys).toEqual(['start:Enter']);
  });

  it('uses the connected profile and applies the confirm override at the next edge', () => {
    pad.id = 'OGM profile miyoo-mini-flip';
    expect(input.hasSeenGamepad()).toBe(false);
    setButton(1, true);
    frame(0);
    expect(input.hasSeenGamepad()).toBe(true);

    saveSettings({ ...loadSettings(), confirmButton: 'south' });
    frame(16);
    setButton(1, false);
    setButton(0, true);
    frame(32);
    setButton(0, false);
    setButton(1, true);
    frame(48);

    expect(keys).toEqual(['start:Enter', 'start:Enter', 'start:Escape']);
  });

  it('does not repeat a held button', () => {
    setButton(0, true);
    for (let i = 0; i < 10; i++) frame(i * 16);

    expect(keys).toEqual(['start:Enter']);
  });

  it('maps a fresh Start press to Escape only while menus own navigation', () => {
    input.setPlayMode(true);
    setButton(9, true);
    frame(0);
    input.setPlayMode(false);
    frame(16);
    expect(keys).toEqual([]);
    setButton(9, false);
    frame(32);
    setButton(9, true);
    frame(48);
    frame(64);
    expect(keys).toEqual(['start:Escape']);
  });

  it('clicks the focused button so A activates it like a real Enter', () => {
    const click = vi.fn();
    document.querySelector('#start')!.addEventListener('click', click);
    setButton(0, true);
    frame(0);

    expect(click).toHaveBeenCalledOnce();
  });

  it('gives controller Escape a keyboard code without making navigation bindable', () => {
    const keydown = vi.fn();
    document.querySelector('#start')!.addEventListener('keydown', keydown);
    setButton(9, true);
    setButton(13, true);
    frame(0);

    expect(keydown).toHaveBeenNthCalledWith(1, expect.objectContaining({ key: 'Escape', code: 'Escape' }));
    expect(keydown).toHaveBeenNthCalledWith(2, expect.objectContaining({ key: 'ArrowDown', code: '' }));
  });

  it('routes gamepad Escape past an inert HUD to the active HUD', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div inert><div data-gamepad-escape-target><div id="hidden" role="dialog"></div></div></div>' +
        '<div data-gamepad-escape-target><div id="shown" role="dialog"></div></div>',
    );

    input.dispatchGamepadEscape();

    expect(keys).toEqual(['shown:Escape']);
  });

  it('sends nothing to the menus in play mode but still hands frames to the game', () => {
    const frames: number[] = [];
    input.onFrame((f) => frames.push(f.t));
    input.setPlayMode(true);

    setButton(0, true);
    pad.axes[0] = -0.9;
    frame(0);
    frame(16);

    expect(keys).toEqual([]);
    expect(frames).toEqual([0, 16]);
  });

  it('lets the host text-entry dialog own the pad until its held buttons are released', () => {
    const grid = document.createElement('dialog');
    grid.dataset.gmTextEntry = '';
    grid.open = true;
    document.body.append(grid);

    setButton(0, true);
    setButton(14, true);
    frame(16);
    expect(keys).toEqual([]);

    grid.remove();
    frame(1_000);
    expect(keys).toEqual([]);

    setButton(0, false);
    setButton(14, false);
    frame(1_016);
    setButton(0, true);
    setButton(14, true);
    frame(1_032);
    expect(keys).toEqual(['start:Enter', 'start:ArrowLeft']);
  });

  it('stops app controls in the same poll that opens text entry', () => {
    const secondPad = { ...structuredClone(pad), index: 1 };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad, secondPad] });
    const gamepads = new GamepadPoller();
    const result = vi.fn();
    const open = () => mountTextEntry(document.body, { kind: 'initials', maxLength: 1 }, result, { gamepads });
    document.querySelector('#start')!.addEventListener('click', open, { once: true });

    setButton(0, true);
    setButton(15, true);
    secondPad.buttons[0] = { pressed: true, value: 1 };
    frame(16);

    const focusedKey = document.activeElement?.textContent;
    document.querySelector<HTMLButtonElement>('dialog button[aria-label="Done"]')!.click();
    expect(focusedKey).toBe('Q');
    expect(result).toHaveBeenCalledExactlyOnceWith('');
  });

  it('seeds held controls when the host closes text entry before the app polls', () => {
    frame(0);
    const gamepads = new GamepadPoller();
    const result = vi.fn();
    const dialog = mountTextEntry(document.body, { kind: 'initials', maxLength: 1 }, result, {
      confirm: 'east',
      gamepads,
    });
    try {
      setButton(0, true); // South cancels on the Mini and activates the app's focused button.
      setButton(14, true);
      gamepads.poll(16);
      expect(result).toHaveBeenCalledExactlyOnceWith(null);

      frame(16);
      frame(1_000);
      expect(keys).toEqual([]);

      setButton(0, false);
      setButton(14, false);
      frame(1_016);
      setButton(0, true);
      setButton(14, true);
      frame(1_032);
      expect(keys).toEqual(['start:Enter', 'start:ArrowLeft']);
    } finally {
      dialog?.dispose();
    }

    setButton(0, false);
    setButton(14, false);
    frame(1_048);
    const nextDialog = mountTextEntry(document.body, { kind: 'initials', maxLength: 1 }, vi.fn(), { gamepads });
    nextDialog?.dispose();
    setButton(0, true);
    frame(1_064);
    expect(keys).toEqual(['start:Enter', 'start:ArrowLeft', 'start:Enter']);
  });

  it('accepts text with Start and requires a fresh Start press for the app menu', () => {
    frame(0);
    document.querySelector('#start')!.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
    setButton(9, true);
    frame(8);
    expect(input.menuHandledStart(0)).toBe(true);
    keys.length = 0;

    // The controller can release between app polls and reopen text entry via another input source.
    setButton(9, false);
    const gamepads = new GamepadPoller();
    const result = vi.fn();
    const dialog = mountTextEntry(document.body, { kind: 'initials', maxLength: 3, initial: 'KEV' }, result, {
      gamepads,
    });
    try {
      setButton(9, true);
      gamepads.poll(16);
      frame(16);

      expect(result).toHaveBeenCalledExactlyOnceWith('KEV');
      expect(keys).toEqual([]);
      expect(input.menuHandledStart(0)).toBe(false);

      document.querySelector('#start')!.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
      setButton(9, false);
      frame(32);
      setButton(9, true);
      frame(48);

      expect(keys).toEqual(['start:Escape']);
      expect(input.menuHandledStart(0)).toBe(true);
    } finally {
      dialog?.dispose();
    }
  });

  it('moves left once on a stick push, then repeats after 400 ms', () => {
    pad.axes[0] = -0.9;
    frame(0);
    frame(200);
    expect(keys).toEqual(['start:ArrowLeft']);

    frame(400);
    frame(450);
    frame(520);
    expect(keys).toEqual(['start:ArrowLeft', 'start:ArrowLeft', 'start:ArrowLeft']);
  });

  it('ignores a stick inside the dead zone', () => {
    pad.axes[1] = 0.3;
    frame(0);

    expect(keys).toEqual([]);
  });
});
