// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

import { createTextInput } from './text-input.js';

const rect = { x: 10, y: 20, width: 200, height: 40 };
const selector = '[data-ogm-text-input]';
const cleanups: (() => void)[] = [];

function setup(coarse = true) {
  const media = Object.assign(new EventTarget(), { matches: coarse, media: '(pointer: coarse)' });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => media),
  );
  const sink = { text: vi.fn(), tapKey: vi.fn() };
  const input = createTextInput(window, sink);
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
