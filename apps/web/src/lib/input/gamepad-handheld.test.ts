import { afterEach, beforeEach, expect, it, vi } from 'vitest';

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
  pad = {
    id: 'standard',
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

it('uses the existing Mini profile for confirm, back and Select', () => {
  pad.id = 'OGM profile miyoo-mini-flip';
  frame(0);
  setButton(1, true);
  frame(16);
  setButton(1, false);
  setButton(0, true);
  frame(32);
  setButton(0, false);
  setButton(8, true);
  frame(48);
  expect(keys).toEqual(['start:Enter', 'start:Escape', 'start:Escape']);
});

it('continues polling if the browser denies gamepad access', () => {
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => {
      throw new DOMException('blocked', 'SecurityError');
    },
  });
  expect(() => frame(0)).not.toThrow();
  expect(pending).not.toBeNull();
});

it('activates a focused checkbox with controller confirm', () => {
  document.body.innerHTML = '<input type="checkbox" aria-label="Option">';
  const checkbox = document.querySelector<HTMLInputElement>('input')!;
  checkbox.focus();
  setButton(0, true);
  frame(0);
  expect(checkbox.checked).toBe(true);
});

it('leaves Select to the running game until a host menu is open', () => {
  const unregister = input.registerGamepadStartOwner(() => true);
  try {
    setButton(8, true);
    frame(0);
    expect(keys).toEqual([]);
  } finally {
    unregister();
  }
  setButton(8, false);
  frame(16);
  setButton(8, true);
  frame(32);
  expect(keys).toEqual(['start:Escape']);
});

it('does not deliver a held direction to the screen while the app keyboard opens', () => {
  const open = () => {
    const keyboard = document.createElement('div');
    keyboard.dataset.controllerKeyboard = '';
    keyboard.innerHTML = '<button>Key</button>';
    document.body.append(keyboard);
    keyboard.querySelector('button')!.focus();
  };
  document.querySelector('#start')!.addEventListener('click', open, { once: true });
  setButton(0, true);
  setButton(15, true);
  frame(16);
  expect(keys).toEqual(['start:Enter']);
});

it('lets the app keyboard accept Start and Select even when a running game owns Start', () => {
  const unregister = input.registerGamepadStartOwner(() => true);
  const keyboard = document.createElement('div');
  keyboard.dataset.controllerKeyboard = '';
  keyboard.innerHTML = '<button id="key">Key</button>';
  document.body.append(keyboard);
  keyboard.querySelector('button')!.focus();
  try {
    setButton(9, true);
    frame(0);
    setButton(9, false);
    setButton(8, true);
    frame(16);
    expect(keys).toEqual(['key:GamepadStart', 'key:Escape']);
  } finally {
    unregister();
    keyboard.remove();
  }
});

it('sends controller confirm to the deepest focused shadow control', () => {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<button>Send</button>';
  document.body.append(host);
  const button = shadow.querySelector('button')!;
  const click = vi.fn();
  button.addEventListener('click', click);
  button.focus();
  setButton(0, true);
  frame(0);
  expect(click).toHaveBeenCalledOnce();
});

it('sends a matching keyup to a control when the confirm button is released', () => {
  const control = document.querySelector<HTMLButtonElement>('#start')!;
  const up = vi.fn();
  control.addEventListener('keydown', (event) => event.preventDefault());
  control.addEventListener('keyup', up);
  setButton(0, true);
  frame(0);
  setButton(0, false);
  frame(16);
  expect(up).toHaveBeenCalledOnce();
  expect(up.mock.calls[0]![0]).toMatchObject({ key: 'Enter' });
});
