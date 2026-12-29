import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { usePlayKeyboard } from './use-play-keyboard';

/* Who has the keyboard while a game runs (#3978). e2e/play-keyboard.spec.ts does the same with a real game. */
const focusGame = vi.fn(() => document.querySelector('iframe')!.focus());
const frame = { focusGame };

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

it('moves nothing on a touchscreen', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
  plays();
  later();
  expect(focusGame).not.toHaveBeenCalled();
});
