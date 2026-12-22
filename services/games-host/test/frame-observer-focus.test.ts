import { createContext, runInContext } from 'node:vm';
import { beforeEach, expect, it, vi } from 'vitest';

import { FRAME_OBSERVER } from '../src/frame-observer.js';

/* What the observer does with the keyboard of a game it is put into (#3774). */
type Listener = (event: object) => void;
let listeners: [string, Listener][];
let timers: (() => void)[];
let body: object;
let document: { activeElement: object; body: object; hasFocus(): boolean };
let inFront: boolean;
const postMessage = vi.fn();

const dispatch = (type: string, event: object = {}) => {
  const target = { tagName: 'CANVAS' };
  const sent = { type, defaultPrevented: false, repeat: false, target, stopPropagation: vi.fn(), ...event };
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
  const addEventListener = (type: string, listener: Listener) => listeners.push([type, listener]);
  document = Object.assign({ activeElement: body, body, hasFocus: () => inFront }, { addEventListener });
  const context = createContext({
    HTMLCanvasElement: class {},
    getComputedStyle: () => ({}),
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    document,
    addEventListener,
    setTimeout: (run: () => void) => timers.push(run),
    parent: { postMessage },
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
