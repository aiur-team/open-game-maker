import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { usePlayKeyboard } from './use-play-keyboard';

/* Who has the keyboard while a game runs (#3978). e2e/play-keyboard.spec.ts does the same with a real game. */
const focusGame = vi.fn(() => document.querySelector('iframe')!.focus());
const passKey = vi.fn();
const frame = { focusGame, passKey };

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom lays nothing out, and a dialog that takes no room is not on screen.
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  document.body.append(document.createElement('iframe'));
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  focusGame.mockClear();
  passKey.mockClear();
});

const plays = (starts = true) =>
  renderHook(({ playing }) => usePlayKeyboard(frame, playing), { initialProps: { playing: starts } });
const add = (html: string) => {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  const element = holder.firstElementChild as HTMLElement;
  document.body.append(element);
  return element;
};
const later = () => vi.advanceTimersByTime(1_000);

it('gives the game the keyboard once it can be played, and not again while it has it', () => {
  const { rerender } = plays(false);
  later();
  expect(focusGame).not.toHaveBeenCalled();
  rerender({ playing: true });
  expect(focusGame).toHaveBeenCalledOnce();
  later();
  expect(focusGame).toHaveBeenCalledOnce();
});

it('gives it back when the button that had it goes away, and stops with the game', () => {
  const { unmount } = plays();
  const button = add('<button>Start</button>');
  button.focus();
  later();
  expect(focusGame).toHaveBeenCalledOnce();
  button.remove();
  later();
  expect(focusGame).toHaveBeenCalledTimes(2);
  unmount();
  (document.activeElement as HTMLElement).blur();
  later();
  expect(focusGame).toHaveBeenCalledTimes(2);
});

it('takes it at the start from the closed Menu button, where Restart leaves it, and never later', () => {
  const menu = add('<button aria-controls="studio-menu-panel" aria-expanded="false">Menu</button>');
  menu.focus();
  plays();
  expect(focusGame).toHaveBeenCalledOnce();
  menu.focus();
  later();
  expect(focusGame).toHaveBeenCalledOnce();
});

it('takes it from the closed Menu button when a window that lay over the game leaves it there', () => {
  const menu = add('<button aria-controls="studio-menu-panel" aria-expanded="false">Menu</button>');
  const cover = add('<section role="dialog"><button>Close</button></section>');
  plays();
  cover.querySelector('button')!.focus();
  later();
  menu.focus();
  later();
  expect(focusGame).not.toHaveBeenCalled();
  cover.remove();
  later();
  expect(focusGame).toHaveBeenCalledOnce();
  // Somebody who goes to the button later keeps it.
  menu.focus();
  later();
  expect(focusGame).toHaveBeenCalledOnce();
});

it.each([
  ['a text field', '<input />'],
  ['the message box of the chat', '<div contenteditable="true" tabindex="0"></div>'],
  ['a button', '<button>Update</button>'],
  ['the Menu button of an open menu', '<button aria-controls="studio-menu-panel" aria-expanded="true">Menu</button>'],
])('never takes it from %s', (_what, html) => {
  const holder = add(html);
  holder.focus();
  plays();
  later();
  expect(focusGame).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(holder);
});

it.each([
  ['an open menu or sheet', '<div role="dialog" aria-modal="true"></div>'],
  ['a question', '<section role="alertdialog"></section>'],
  ['a dialog of the browser', '<dialog open></dialog>'],
  ['a room that connects', '<div class="room-entry" role="status"></div>'],
  ['a lobby', '<div class="room-phase-screen room-lobby"></div>'],
])('waits while %s lies over the game', (_what, html) => {
  const cover = add(html);
  plays();
  later();
  expect(focusGame).not.toHaveBeenCalled();
  cover.remove();
  later();
  expect(focusGame).toHaveBeenCalledOnce();
});

it('does not wait for a dialog that the page only keeps', () => {
  add('<div hidden><div role="dialog"></div></div>');
  plays();
  expect(focusGame).toHaveBeenCalledOnce();
});

it('leaves a page in the background alone until it is shown', () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  plays();
  later();
  expect(focusGame).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  later();
  expect(focusGame).toHaveBeenCalledOnce();
});

const onTouchscreen = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
/** A key as a keyboard sends it: jsdom marks every event of a script as not trusted. */
const press = (code: string, init: KeyboardEventInit = {}, type = 'keydown', isTrusted = true) => {
  const event = new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...init });
  const read = (target: KeyboardEvent, name: string | symbol) => {
    const value: unknown = name === 'isTrusted' ? isTrusted : Reflect.get(target, name);
    return typeof value === 'function' ? value.bind(target) : value;
  };
  const seen = new Proxy(event, { get: read });
  for (const [name, listener] of listeners) if (name === type) listener(seen);
  return event;
};
let listeners: [string, (event: KeyboardEvent) => void][] = [];
const hearKeys = () => {
  listeners = [];
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((type: string, listener: unknown, options?: unknown) => {
    if (type.startsWith('key')) listeners.push([type, listener as (event: KeyboardEvent) => void]);
    else add(type, listener as EventListener, options as boolean);
  });
};

it('moves nothing on a touchscreen until a key is pressed, which the game gets with its release (#5315)', () => {
  onTouchscreen();
  hearKeys();
  plays();
  later();
  expect([focusGame.mock.calls.length, passKey.mock.calls.length]).toEqual([0, 0]);
  expect(press('KeyA').defaultPrevented).toBe(true);
  press('KeyB', {}, 'keyup');
  press('KeyA', {}, 'keyup');
  expect(passKey.mock.calls.map(([{ type, code }]) => [type, code])).toEqual([
    ['keydown', 'KeyA'],
    ['keyup', 'KeyA'],
  ]);
});

it('releases a key that is still down when the play screen ends', () => {
  onTouchscreen();
  hearKeys();
  const { unmount } = plays();
  press('KeyA');
  unmount();
  expect(passKey.mock.lastCall![0]).toMatchObject({ type: 'keyup', code: 'KeyA' });
});

it('leaves a key on a touchscreen to the page when it is not for the game', () => {
  onTouchscreen();
  hearKeys();
  plays();
  press('Escape');
  press('Tab');
  press('F5');
  press('KeyR', { ctrlKey: true });
  press('KeyA', { repeat: true });
  press('KeyA', {}, 'keydown', false);
  const field = add('<input />');
  field.focus();
  press('KeyA');
  field.remove();
  add('<div role="dialog"></div>');
  press('KeyA');
  expect(passKey).not.toHaveBeenCalled();
});
