import { createContext, runInContext } from 'node:vm';
import { beforeEach, expect, it, vi } from 'vitest';

import { FRAME_OBSERVER } from '../src/frame-observer.js';

/* What the observer does with the keyboard of a game it is put into (#3774). */
type Listener = (event: object) => void;
type Part = ReturnType<typeof part>;
let listeners: [string, Listener][];
let timers: (() => void)[];
let body: object;
let document: { activeElement: object; body: object; hasFocus(): boolean };
let inFront: boolean;
let touchscreen: boolean;
let parts: Record<string, Part[]>;
const postMessage = vi.fn();
const host = { postMessage };

const dispatch = (type: string, event: object = {}) => {
  const target = { tagName: 'CANVAS' };
  const sent = {
    type,
    defaultPrevented: false,
    repeat: false,
    target,
    stopPropagation: vi.fn(),
    stopImmediatePropagation: vi.fn(),
    ...event,
  };
  for (const [name, listener] of listeners) if (name === type) listener(sent);
  return sent;
};
/** Whether an Escape gets to what has the focus in the game, which for the SDK's canvas means also to the host. */
const goesOn = (event: object = {}) =>
  dispatch('keydown', { key: 'Escape', ...event }).stopPropagation.mock.calls.length === 0;
const settle = () => {
  for (const run of timers.splice(0)) run();
};
const reports = () => {
  settle();
  return postMessage.mock.calls.map(([message]) => message).filter(({ type }) => type === 'ogm.frame.escape.v1');
};

beforeEach(() => {
  postMessage.mockClear();
  listeners = [];
  timers = [];
  body = {};
  inFront = true;
  touchscreen = false;
  parts = {};
  const addEventListener = (type: string, listener: Listener) => listeners.push([type, listener]);
  const querySelectorAll = (selector: string) => parts[selector] ?? [];
  document = Object.assign(
    { activeElement: body, body, hasFocus: () => inFront },
    { addEventListener, querySelectorAll },
  );
  const context = createContext({
    HTMLCanvasElement: Canvas,
    innerWidth: 9,
    innerHeight: 9,
    getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
    matchMedia: () => ({
      get matches() {
        return touchscreen;
      },
    }),
    dispatchEvent: vi.fn(),
    Event: class {},
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    document,
    addEventListener,
    setTimeout: (run: () => void) => timers.push(run),
    parent: host,
    KeyboardEvent: class {
      constructor(
        readonly type: string,
        init: object,
      ) {
        Object.assign(this, init);
      }
    },
  });
  runInContext('globalThis.window = globalThis', context);
  runInContext(FRAME_OBSERVER, context);
});

it('reports an Escape that the game leaves alone, once for each press', () => {
  dispatch('keydown', { key: 'Enter' });
  dispatch('keydown', { key: 'Escape' });
  dispatch('keydown', { key: 'Escape', repeat: true });
  dispatch('keyup', { key: 'Escape' });
  expect(reports()).toEqual([
    { type: 'ogm.frame.escape.v1', down: true },
    { type: 'ogm.frame.escape.v1', down: false },
  ]);
});

it('says nothing of an Escape that the game takes after the observer saw it', () => {
  const event = dispatch('keydown', { key: 'Escape' });
  event.defaultPrevented = true;
  expect(reports()).toEqual([]);
});

it('ends an Escape that a menu of the game took, also while the key is held', () => {
  expect(goesOn({ defaultPrevented: true })).toBe(false);
  // The menu is gone, and the canvas has the keyboard.
  expect(goesOn({ repeat: true })).toBe(false);
  expect(reports()).toEqual([]);
  expect(goesOn()).toBe(true);
  expect(goesOn({ repeat: true })).toBe(true);
  expect(reports()).toHaveLength(1);
});

it('leaves an Escape to a text field, and its repeats to nobody', () => {
  for (const target of [{ tagName: 'INPUT' }, { tagName: 'DIV', isContentEditable: true }]) {
    expect(goesOn({ target })).toBe(true);
    // The game closed the field for it.
    expect(goesOn({ repeat: true })).toBe(false);
  }
  expect(reports()).toEqual([]);
});

class Canvas {}
/** An element of the game, which gets the focus when it is asked to take it. */
function part(tagName = 'BUTTON', shown = true) {
  const size = Number(shown);
  const bounds = { width: size, height: size, right: size, bottom: size, left: 0, top: 0 };
  const element = Object.assign(tagName === 'CANVAS' ? new Canvas() : {}, {
    tagName,
    isConnected: true,
    style: { outline: '' },
    getBoundingClientRect: () => bounds,
    focus: vi.fn(() => {
      document.activeElement = element;
      dispatch('focusin', { target: element });
    }),
  });
  return element;
}
const canvasIsAsked = { preventScroll: true, focusVisible: false };

/** Moves the focus as a browser does: to an element of the game, to its page, or out to the host. */
const focus = (target: object | 'host') => {
  if (document.activeElement !== body) {
    document.activeElement = body;
    dispatch('focusout');
  }
  const wasInFront = inFront;
  inFront = target !== 'host';
  if (inFront && !wasInFront) dispatch('focus');
  if (target !== 'host' && target !== body) {
    document.activeElement = target;
    dispatch('focusin', { target });
  }
  settle();
};

it('gives the focus back to what had it when the host took it', () => {
  const canvas = { isConnected: true, focus: vi.fn() };
  focus('host');
  focus(body);
  focus(canvas);
  // Another window: the browser itself still knows what has the focus.
  dispatch('focus');
  expect(canvas.focus).not.toHaveBeenCalled();
  focus('host');
  focus(body);
  expect(canvas.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
});

it('ends the repeats of an Escape that was pressed on the host’s page and gave the game the keyboard', () => {
  expect(goesOn()).toBe(true);
  focus('host');
  focus(body);
  expect(goesOn({ repeat: true })).toBe(false);
});

it('leaves out what the game let go of or took away', () => {
  const field = { isConnected: true, focus: vi.fn() };
  focus(field);
  focus(body);
  focus('host');
  focus(body);
  focus(field);
  focus('host');
  field.isConnected = false;
  focus(body);
  expect(field.focus).not.toHaveBeenCalled();
});

it('gives the keys to the canvas when nothing in the game has them, without a ring', () => {
  const [hidden, canvas] = [part('CANVAS', false), part('CANVAS')];
  parts['canvas[tabindex]'] = [hidden, canvas];
  focus('host');
  focus(body);
  expect(hidden.focus).not.toHaveBeenCalled();
  expect(canvas.focus).toHaveBeenCalledExactlyOnceWith(canvasIsAsked);
  expect(canvas.style.outline).toBe('none');
  // The same after the host's menu, which the browser would answer with a ring around the whole game.
  focus('host');
  document.activeElement = body;
  focus(body);
  expect(canvas.focus).toHaveBeenCalledTimes(2);
  expect(canvas.focus).toHaveBeenLastCalledWith(canvasIsAsked);
});

it('gives them to the item of an open menu first, which would lose an Enter to the canvas', () => {
  const [canvas, item] = [part('CANVAS'), part()];
  parts = { 'canvas[tabindex]': [canvas], '[data-gm-focus]': [item] };
  focus('host');
  focus(body);
  expect(item.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  expect(canvas.focus).not.toHaveBeenCalled();
});

it.each([
  ['a menu item that went away', part(), true],
  ['the canvas, after a click beside it', part('CANVAS'), false],
  ['a name field that went away', part('INPUT'), true],
])('gives them back when they were lost by %s', (_what, holder, goes) => {
  const canvas = holder.tagName === 'CANVAS' ? holder : part('CANVAS');
  parts['canvas[tabindex]'] = [canvas];
  focus(holder);
  holder.isConnected = !goes;
  focus(body);
  expect(canvas.focus).toHaveBeenCalledExactlyOnceWith(canvasIsAsked);
});

it('leaves them with nobody when a field that is still there let go of them', () => {
  const [canvas, field] = [part('CANVAS'), part('INPUT')];
  parts['canvas[tabindex]'] = [canvas];
  focus(field);
  focus(body);
  expect(canvas.focus).not.toHaveBeenCalled();
});

it('gives them out with the first frame, after a click into the game while it loaded', () => {
  const canvas = part('CANVAS');
  inFront = false;
  focus(body);
  expect(postMessage).not.toHaveBeenCalled();
  parts['canvas[tabindex]'] = [canvas];
  dispatch('gm-frame-ready');
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'ogm.frame.ready.v2' }, '*');
  expect(canvas.focus).toHaveBeenCalledExactlyOnceWith(canvasIsAsked);
});

it('takes nothing: not from the host’s page, and not from what has them in the game', () => {
  const [canvas, field] = [part('CANVAS'), part('INPUT')];
  parts['canvas[tabindex]'] = [canvas];
  focus('host');
  dispatch('gm-frame-ready');
  document.activeElement = field;
  inFront = true;
  dispatch('focus');
  dispatch('focusout');
  settle();
  expect(canvas.focus).not.toHaveBeenCalled();
});

it('moves nothing on a touchscreen, whose keyboard follows the focus', () => {
  touchscreen = true;
  const [canvas, button] = [part('CANVAS'), part()];
  parts['canvas[tabindex]'] = [canvas];
  focus('host');
  focus(body);
  dispatch('gm-frame-ready');
  focus(button);
  button.isConnected = false;
  focus(body);
  expect(canvas.focus).not.toHaveBeenCalled();
});

it('gives a game on a touchscreen the key that the host sends after the focus, and its release (#5315)', () => {
  touchscreen = true;
  const canvas = Object.assign(part('CANVAS'), { dispatchEvent: vi.fn() });
  // Safari may keep the focus from the canvas: the key goes there by itself.
  canvas.focus = vi.fn();
  parts['canvas[tabindex]'] = [canvas];
  const key = { code: 'KeyA', key: 'a', keyCode: 65 };
  const send = (down: boolean, source: object = host) =>
    dispatch('message', { source, data: { type: 'ogm.frame.key.v1', down, key }, stopImmediatePropagation: vi.fn() });
  send(true, {});
  expect(canvas.dispatchEvent).not.toHaveBeenCalled();
  send(true);
  expect(canvas.focus).toHaveBeenCalledWith(canvasIsAsked);
  expect(canvas.dispatchEvent.mock.calls).toEqual([[expect.objectContaining({ type: 'keydown', ...key })]]);
  dispatch('keyup', { ...key, isTrusted: true, target: body });
  expect(canvas.dispatchEvent.mock.calls.slice(1)).toEqual([[expect.objectContaining({ type: 'keyup', ...key })]]);
  // The browser keeps the release on the host's page when it is quicker than the focus.
  send(true);
  send(false);
  expect(canvas.dispatchEvent).toHaveBeenCalledTimes(4);
  // The game was busy, and hears the release before the key: it is not left held.
  dispatch('keyup', { ...key, isTrusted: true, target: body });
  send(true);
  expect(canvas.dispatchEvent.mock.calls.slice(4).map(([{ type }]) => type)).toEqual(['keydown', 'keyup']);
  // One that the frame had all along says nothing about the next.
  dispatch('keydown', { ...key, isTrusted: true, target: canvas });
  dispatch('keyup', { ...key, isTrusted: true, target: canvas });
  send(true);
  expect(canvas.dispatchEvent).toHaveBeenCalledTimes(7);
});

it('keeps the key of the host from a field of the game', () => {
  const field = Object.assign(part('INPUT'), { dispatchEvent: vi.fn() });
  parts['canvas[tabindex]'] = [part('CANVAS')];
  focus(field);
  const data = { type: 'ogm.frame.key.v1', down: true, key: { code: 'KeyA', key: 'a', keyCode: 65 } };
  dispatch('message', { source: host, data, stopImmediatePropagation: vi.fn() });
  expect(field.dispatchEvent).not.toHaveBeenCalled();
});

it('reports the first frame of a game whose page does not say what has the focus', () => {
  Object.defineProperty(document, 'activeElement', {
    get() {
      throw new TypeError('document.activeElement is not available');
    },
  });
  expect(() => dispatch('gm-frame-ready')).not.toThrow();
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'ogm.frame.ready.v2' }, '*');
});

it('gives the canvas the first key that reached the page, when the browser kept the focus from it (#4535)', () => {
  const field = part('INPUT');
  const canvas = Object.assign(part('CANVAS'), { dispatchEvent: vi.fn(() => false) });
  // Safari: the canvas is asked, and the page keeps the focus until a press.
  const asked = canvas.focus;
  canvas.focus = vi.fn();
  parts['canvas[tabindex]'] = [canvas];
  focus('host');
  focus(body);
  expect(document.activeElement).toBe(body);
  canvas.focus = asked;
  // No key goes to the canvas while a field the game let go of is still there.
  focus(field);
  focus(body);
  const typed = dispatch('keydown', { target: body, stopImmediatePropagation: vi.fn() });
  expect([document.activeElement, typed.stopImmediatePropagation.mock.calls.length]).toEqual([body, 0]);
  field.isConnected = false;
  class KeyDown {
    constructor(
      readonly type: string,
      readonly init: object,
    ) {}
  }
  const sent = dispatch('keydown', {
    constructor: KeyDown,
    code: 'KeyW',
    keyCode: 87,
    which: 87,
    charCode: 0,
    target: body,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
  });
  expect(document.activeElement).toBe(canvas);
  expect(sent.stopImmediatePropagation).toHaveBeenCalled();
  expect(canvas.dispatchEvent).toHaveBeenCalledExactlyOnceWith(expect.any(KeyDown));
  // A browser's constructor drops the old key numbers, which Emscripten's SDL reads.
  expect(canvas.dispatchEvent.mock.calls[0]![0]).toMatchObject({ type: 'keydown', init: sent, keyCode: 87, which: 87 });
  // The game took the key, so the page does nothing with it either.
  expect(sent.preventDefault).toHaveBeenCalled();
  // Once the canvas has the keys, they go to it without help.
  const next = dispatch('keydown', { target: canvas, stopImmediatePropagation: vi.fn() });
  expect(next.stopImmediatePropagation).not.toHaveBeenCalled();
});

it('reports a key in a game whose page does not say what its body is', () => {
  Object.defineProperty(document, 'body', {
    get() {
      throw new TypeError('document.body is not available');
    },
  });
  expect(() => dispatch('keydown', { target: body })).not.toThrow();
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'ogm.frame.other.v1' }, '*');
});
