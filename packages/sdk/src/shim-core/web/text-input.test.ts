// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

import { answerTextRequests, askHostText, createTextInput } from './text-input.js';

const rect = { x: 10, y: 20, width: 200, height: 40 };
const selector = '[data-ogm-text-input]';
const cleanups: (() => void)[] = [];

function setup(coarse = true, onActiveChange?: (active: boolean) => void, canvas?: HTMLCanvasElement) {
  const media = Object.assign(new EventTarget(), { matches: coarse, media: '(pointer: coarse)' });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => media),
  );
  const sink = { text: vi.fn(), tapKey: vi.fn() };
  const input = createTextInput(window, sink, onActiveChange, canvas);
  cleanups.push(input.dispose);
  return { input, sink, media };
}

function field() {
  return document.querySelector<HTMLInputElement>(selector)!;
}

function enterText(value: string, inputType = 'insertText') {
  const element = field();
  element.value += value;
  element.dispatchEvent(new InputEvent('input', { data: value, inputType, bubbles: true }));
}

function press(key: string, isComposing = false) {
  const event = new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true });
  field().dispatchEvent(event);
  return event;
}

afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose();
  vi.unstubAllGlobals();
});

it('retires a request synchronously released during initial focus', () => {
  const activeChange = vi.fn();
  const { input } = setup(true, activeChange);
  const button = document.createElement('button');
  document.body.append(button);
  cleanups.push(() => button.remove());
  button.focus();
  button.addEventListener('blur', () => input.release(), { once: true });
  input.request(rect);
  expect(field()).toBeNull();
  expect(activeChange.mock.calls).toEqual([[true], [false]]);
});

it('keeps activation when restoring gameplay focus opens another text request', () => {
  const activeChange = vi.fn();
  const { input } = setup(true, activeChange);
  const button = document.createElement('button');
  document.body.append(button);
  cleanups.push(() => button.remove());
  button.focus();
  input.request(rect);
  const old = field();
  button.addEventListener('focus', () => input.request(rect), { once: true });
  input.release();
  expect(field()).not.toBe(old);
  expect(document.activeElement).toBe(field());
  expect(activeChange.mock.calls).toEqual([[true]]);
  input.release();
  expect(activeChange.mock.calls).toEqual([[true], [false]]);
});

it('focuses a single visually hidden native input only while touch text is requested', () => {
  const { input, media } = setup();
  input.request(rect);
  const element = field();
  expect(document.activeElement).toBe(element);
  expect(element.style.opacity).toBe('0');
  expect(element.style.pointerEvents).toBe('none');
  expect(element.style.bottom).toBe('0px');
  expect(element.autocomplete).toBe('off');
  expect(element.tabIndex).toBe(-1);
  expect(element.hidden).toBe(false);
  input.request({ ...rect, y: 0 });
  expect(document.querySelectorAll(selector)).toHaveLength(1);
  expect(field()).toBe(element);
  media.matches = false;
  media.dispatchEvent(new Event('change'));
  expect(field()).toBeNull();
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  expect(field()).toBeTruthy();
  input.release();
  expect(field()).toBeNull();
});

it('avoids any native text field or focus change on desktop', () => {
  const { input, sink } = setup(false);
  const button = document.createElement('button');
  document.body.append(button);
  cleanups.push(() => button.remove());
  button.focus();
  input.request(rect);
  expect(field()).toBeNull();
  expect(document.activeElement).toBe(button);
  expect(sink.text).not.toHaveBeenCalled();
  expect(sink.tapKey).not.toHaveBeenCalled();
});

it('types from a physical keyboard on the canvas, and keeps those keys from the game actions while text is on', () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  cleanups.push(() => canvas.remove());
  const { input, sink } = setup(false, undefined, canvas);
  const action = vi.fn();
  canvas.addEventListener('keydown', (event) => action(event.key));
  const type = (key: string, init: KeyboardEventInit = {}, target: Element = canvas) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  /* Text is on by default in a desktop engine, so typing works before a game asks, beside the key's own action. */
  expect(type('w').defaultPrevented).toBe(false);
  type('Enter');
  expect(sink.text.mock.calls).toEqual([['w']]);
  expect(action.mock.calls).toEqual([['w'], ['Enter']]);
  input.request(rect);
  for (const key of ['a', 'É', '🙂', ' ', 'Enter', 'Backspace']) expect(type(key).defaultPrevented, key).toBe(true);
  expect(sink.text.mock.calls.flat()).toEqual(['w', 'a', 'É', '🙂', ' ']);
  expect(sink.tapKey.mock.calls).toEqual([['Enter'], ['Backspace']]);
  expect(action).toHaveBeenCalledTimes(2);
  type('ArrowDown');
  type('c', { ctrlKey: true });
  expect(action.mock.calls.slice(2)).toEqual([['ArrowDown'], ['c']]);
  type('n', { isComposing: true });
  type('b', {}, document.body);
  input.setPaused(true);
  type('p');
  input.dispose();
  type('d');
  expect(sink.text).toHaveBeenCalledTimes(5);
});

it('delivers committed text, paste, Enter and Backspace once without bubbling keys', () => {
  const { input, sink } = setup();
  const bubble = vi.fn();
  window.addEventListener('keydown', bubble);
  cleanups.push(() => window.removeEventListener('keydown', bubble));
  input.request(rect);
  for (const char of 'Probe') {
    press(char);
    enterText(char);
  }
  enterText(' é🙂', 'insertFromPaste');
  expect(press('Enter').defaultPrevented).toBe(true);
  expect(press('Backspace').defaultPrevented).toBe(true);
  expect(sink.text.mock.calls.flat().join('')).toBe('Probe é🙂');
  expect(sink.tapKey.mock.calls).toEqual([['Enter'], ['Backspace']]);
  expect(bubble).not.toHaveBeenCalled();
});

it('handles soft keyboard editing events even without useful keydown events', () => {
  const { input, sink } = setup();
  input.request(rect);
  for (const inputType of ['deleteContentBackward', 'insertLineBreak']) {
    const beforeInput = new InputEvent('beforeinput', { inputType, cancelable: true });
    field().dispatchEvent(beforeInput);
    expect(beforeInput.defaultPrevented).toBe(true);
  }
  field().value = '';
  field().dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward' }));
  expect(sink.tapKey.mock.calls).toEqual([['Backspace'], ['Enter'], ['Backspace']]);
  expect(sink.text).not.toHaveBeenCalled();
});

it('delivers the final IME composition once and ignores a composition-confirming Enter', () => {
  const { input, sink } = setup();
  input.request(rect);
  const element = field();
  element.dispatchEvent(new CompositionEvent('compositionstart'));
  enterText('に', 'insertCompositionText');
  expect(press('Enter', true).defaultPrevented).toBe(false);
  expect(sink.text).not.toHaveBeenCalled();
  expect(sink.tapKey).not.toHaveBeenCalled();
  element.dispatchEvent(new CompositionEvent('compositionend', { data: '日本' }));
  enterText('日本', 'insertFromComposition');
  expect(sink.text).toHaveBeenCalledExactlyOnceWith('日本');
  press('Enter');
  expect(sink.tapKey).toHaveBeenCalledExactlyOnceWith('Enter');
});

it('removes the input on pause, release and disposal and ignores events from old fields', () => {
  const { input, sink, media } = setup();
  input.request(rect);
  const old = field();
  input.setPaused(true);
  expect(field()).toBeNull();
  old.value = 'late';
  old.dispatchEvent(new InputEvent('input'));
  expect(sink.text).not.toHaveBeenCalled();
  input.setPaused(false);
  expect(field()).toBeTruthy();
  expect(field()).not.toBe(old);
  input.release();
  input.setPaused(true);
  input.setPaused(false);
  expect(field()).toBeNull();
  input.request(rect);
  input.dispose();
  input.request(rect);
  media.dispatchEvent(new Event('change'));
  expect(field()).toBeNull();
});

it('reports activation only when the native field is mounted or removed', () => {
  const activeChange = vi.fn((active: boolean) => expect(Boolean(field())).toBe(active));
  const { input, media } = setup(false, activeChange);
  input.request(rect);
  expect(activeChange).not.toHaveBeenCalled();
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  input.request(rect);
  input.setPaused(true);
  input.setPaused(true);
  input.setPaused(false);
  media.matches = false;
  media.dispatchEvent(new Event('change'));
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  input.release();
  input.release();
  input.request(rect);
  input.dispose();
  input.dispose();
  expect(activeChange.mock.calls).toEqual([[true], [false], [true], [false], [true], [false], [true], [false]]);
});

it('removes the field and retires activation when its activation callback fails', () => {
  const notify = vi.fn((active: boolean) => {
    if (active) throw new Error('activation failed');
  });
  const { input } = setup(true, notify);
  expect(() => input.request(rect)).toThrow('activation failed');
  expect(field()).toBeNull();
  expect(notify.mock.calls).toEqual([[true], [false]]);
});

it('restores the prior focus on explicit release while the field owns focus', () => {
  const { input } = setup();
  const previous = document.createElement('button');
  const other = document.createElement('button');
  document.body.append(previous, other);
  cleanups.push(
    () => previous.remove(),
    () => other.remove(),
  );
  previous.focus();
  input.request(rect);
  input.release();
  expect(document.activeElement).toBe(previous);
  input.request(rect);
  other.focus();
  input.release();
  expect(document.activeElement).toBe(other);
  input.request(rect);
  other.remove();
  input.release();
  expect(document.activeElement).toBe(document.body);
});

it('does not restore focus while pausing or disposing', () => {
  const { input } = setup();
  const button = document.createElement('button');
  document.body.append(button);
  cleanups.push(() => button.remove());
  button.focus();
  input.request(rect);
  input.setPaused(true);
  expect(document.activeElement).toBe(document.body);
  input.release();
  input.setPaused(false);
  button.focus();
  input.request(rect);
  input.dispose();
  expect(document.activeElement).toBe(document.body);
});

// A host that forwards touches never gives the frame the tap an iPhone needs, so the host's entry types for the game.
it("puts the host entry's name in place of what the field held and ends it with Enter", async () => {
  const sink = { text: vi.fn(), tapKey: vi.fn() };
  const ask = vi.fn().mockResolvedValue('Ada');
  expect(askHostText(() => ({ open: ask }), sink)({ kind: 'name', maxLength: 16 })).toBe(true);
  await vi.waitFor(() => expect(sink.tapKey).toHaveBeenCalledWith('Enter'));
  expect(ask).toHaveBeenCalledWith({ kind: 'name', maxLength: 16 });
  expect(sink.text).toHaveBeenCalledWith('Ada');
  expect(sink.tapKey.mock.calls.map(([key]) => key as string)).toEqual([
    ...Array<string>(16).fill('Backspace'),
    'Enter',
  ]);
});

it('leaves the game as it was when the entry is cancelled, and opens one entry at a time', async () => {
  const sink = { text: vi.fn(), tapKey: vi.fn() };
  let close: (value: string | null) => void = () => undefined;
  const ask = vi.fn(() => new Promise<string | null>((resolve) => (close = resolve)));
  const open = askHostText(() => ({ open: ask }), sink);
  open({ kind: 'name', maxLength: 16 });
  open({ kind: 'name', maxLength: 16 });
  expect(ask).toHaveBeenCalledTimes(1);
  close(null);
  await vi.waitFor(() => {
    open({ kind: 'name', maxLength: 16 });
    expect(ask).toHaveBeenCalledTimes(2);
  });
  expect(sink.text).not.toHaveBeenCalled();
  expect(sink.tapKey).not.toHaveBeenCalled();
});

it('leaves the field to the game when the host has no entry', () => {
  const sink = { text: vi.fn(), tapKey: vi.fn() };
  expect(askHostText(() => undefined, sink)({ kind: 'name', maxLength: 16 })).toBe(false);
});

it.each([
  ['a touchscreen', true, false, true],
  ['a controller', false, true, true],
  ['a computer', false, false, false],
])('sends a declared field to the host on %s: %s %s %s', (_name, touch, usesPad, asks) => {
  const { input } = setup(touch);
  const open = vi.fn().mockResolvedValue(null);
  const request = vi.spyOn(input, 'request');
  const receive = answerTextRequests(input, () => ({ open }), { text: vi.fn(), tapKey: vi.fn() });
  receive({ enabled: true, rect, options: { kind: 'name', maxLength: 16 } }, usesPad);
  expect(open).toHaveBeenCalledTimes(asks ? 1 : 0);
  expect(request).toHaveBeenCalledTimes(asks ? 0 : 1);
  receive({ enabled: true, rect }, usesPad);
  expect(request).toHaveBeenLastCalledWith(rect);
});
