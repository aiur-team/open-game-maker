// @vitest-environment jsdom

import type { TextEntryOptions } from '@ogm/contracts/game';
import { expect, it, onTestFinished, vi } from 'vitest';

import { GamepadPoller } from './gamepad.js';
import { mountTextEntry, type TextEntryViewOptions } from './text-entry-view.js';

const NAME = { kind: 'name', maxLength: 10 } as const;

function open(request: TextEntryOptions, options: TextEntryViewOptions = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const result = vi.fn();
  const view = mountTextEntry(host, request, result, options);
  onTestFinished(() => {
    view?.dispose();
    host.remove();
  });
  const dialog = host.querySelector<HTMLDialogElement>('dialog[data-gm-text-entry]')!;
  const input = dialog.querySelector('input')!;
  return {
    dialog,
    field: input.parentElement!,
    input,
    result,
    button: (name: string) =>
      [...dialog.querySelectorAll('button')].find(
        (button) => (button.getAttribute('aria-label') ?? button.textContent) === name,
      )!,
    /** What the browser does with a key: the page hears it first, and a letter lands where the focus is by then. */
    press(key: string, init: KeyboardEventInit = {}) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      document.activeElement!.dispatchEvent(event);
      if (!event.defaultPrevented && key.length === 1 && document.activeElement === input) this.type(key);
      return event;
    },
    type(text: string, isComposing = false) {
      const end = input.selectionStart! + text.length;
      input.value = input.value.slice(0, input.selectionStart!) + text + input.value.slice(input.selectionEnd!);
      input.setSelectionRange(end, end);
      input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing }));
    },
    tap(target: Element, pointerType = 'touch') {
      const pointer = new MouseEvent('pointerdown', { bubbles: true });
      target.dispatchEvent(Object.assign(pointer, { pointerType }));
      const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      target.dispatchEvent(mouse);
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      return mouse;
    },
  };
}

function simulatedPad() {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }));
  const pad = { index: 0, connected: true, buttons, axes: [] } as unknown as Gamepad;
  const gamepads = new GamepadPoller({ getGamepads: () => [pad] });
  const hold = (index: number, down: boolean) => {
    buttons[index] = { pressed: down, value: Number(down), touched: down };
    gamepads.poll();
  };
  return {
    pad,
    gamepads,
    hold,
    press(index: number) {
      hold(index, true);
      hold(index, false);
    },
  };
}
const SOUTH = 0;
const START = 9;
const DOWN = 13;

it("heads the dialog with the game's own words, or with the kind when the game sends none", () => {
  const heading = (request: TextEntryOptions) => {
    const view = mountTextEntry(document.body, request, vi.fn());
    const dialog = document.querySelector('[data-gm-text-entry]')!;
    const words = [dialog.getAttribute('aria-label'), dialog.querySelector('h2')?.textContent];
    view?.dispose();
    return words;
  };
  expect(heading({ ...NAME, title: "Your ship's name" })).toEqual(["Your ship's name", "Your ship's name"]);
  expect(heading(NAME)).toEqual(['Your name', 'Your name']);
});

it('shows the letters to a controller only, and one field to everybody else (#3833)', () => {
  const pad = open(NAME, { input: 'gamepad' });
  expect(pad.dialog.className).toContain('ogm-text-entry-letters');
  expect(pad.field.hasAttribute('inert')).toBe(true);
  expect(document.activeElement).toBe(pad.button('Q'));
  pad.button('Done').click();

  for (const input of ['keyboard', 'touch', undefined] as const) {
    const entry = open({ ...NAME, initial: 'Marigold' }, input ? { input } : {});
    expect(entry.dialog.className).toContain('ogm-text-entry-typing');
    expect(entry.field.hasAttribute('inert')).toBe(false);
    /* On a phone the tap has to give the focus, or a slow one brings no keyboard. */
    expect(document.activeElement).toBe(input === 'touch' ? document.body : entry.input);
    /* The first letter replaces the given name. A phone shows its keyboard after a tap, and its caret at the end. */
    expect(entry.input.selectionStart).toBe(input === 'touch' ? 8 : 0);
    expect(entry.field.hasAttribute('data-waiting')).toBe(input === 'touch');
    entry.button('Done').click();
    expect(entry.result).toHaveBeenCalledExactlyOnceWith('Marigold');
  }
});

it('knows a phone by itself, and tells its keyboard which capitals to offer', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
  onTestFinished(() => void vi.unstubAllGlobals());
  const capitals = (request: TextEntryOptions) => {
    const entry = open(request);
    expect(entry.dialog.dataset.input).toBe('touch');
    entry.press('Escape');
    return entry.input.getAttribute('autocapitalize');
  };
  expect(capitals(NAME)).toBe('words');
  expect(capitals({ kind: 'initials', maxLength: 3 })).toBe('characters');
  expect(capitals({ kind: 'code', maxLength: 6, charset: 'aB' })).toBe('none');
});

it('follows what the player used last in the middle of a name, and the name stays', () => {
  const { gamepads, press } = simulatedPad();
  const onKeyboard = vi.fn();
  const entry = open({ ...NAME, initial: 'Ma' }, { gamepads, input: 'gamepad', onKeyboard });
  press(SOUTH);
  expect(entry.dialog.querySelector('[role="status"]')?.textContent).toBe('Entered text: MaQ');

  entry.press('r');
  expect(onKeyboard).toHaveBeenCalledOnce();
  expect(entry.dialog.dataset.input).toBe('keyboard');
  expect(entry.input.value).toBe('MaQr');
  expect(entry.dialog.querySelector('[role="status"]')?.textContent).toBe('');

  /* Any button brings the letters back, Start and South too, and does nothing else. */
  press(START);
  expect(entry.result).not.toHaveBeenCalled();
  expect(entry.dialog.dataset.input).toBe('gamepad');
  expect(document.activeElement).toBe(entry.button('Q'));
  press(SOUTH);
  expect(entry.input.value).toBe('MaQrQ');

  entry.tap(entry.button('W'));
  expect(entry.dialog.dataset.input).toBe('touch');
  expect(entry.input.value).toBe('MaQrQW');
  expect(document.activeElement).toBe(entry.input);
  expect(entry.field.hasAttribute('data-waiting')).toBe(false);
  /* A phone's keyboard sends keys too. */
  entry.press('x');
  expect(entry.dialog.dataset.input).toBe('touch');

  press(START);
  entry.tap(entry.button('E'), 'mouse');
  expect(entry.dialog.dataset.input).toBe('keyboard');
  expect(document.activeElement).toBe(entry.input);
  entry.press('Enter');
  expect(entry.result).toHaveBeenCalledExactlyOnceWith('MaQrQWxE');
});

it('only brings the field with the first Enter or Tab, and leaves other keys alone', () => {
  for (const key of ['Enter', 'Tab']) {
    const entry = open(NAME, { input: 'gamepad' });
    expect(entry.press('Shift').defaultPrevented).toBe(false);
    expect(entry.dialog.dataset.input).toBe('gamepad');
    expect(entry.press(key).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(entry.input);
    /* Held down, it still does nothing else. */
    entry.press(key, { repeat: true });
    expect(entry.result).not.toHaveBeenCalled();
    entry.press('Escape');
    expect(entry.result).toHaveBeenCalledExactlyOnceWith(null);
  }
});

it('leaves Enter on Cancel to Cancel', () => {
  const entry = open({ ...NAME, initial: 'K' }, { input: 'keyboard' });
  entry.button('Cancel').focus();
  expect(entry.press('Enter').defaultPrevented).toBe(false);
  expect(entry.result).not.toHaveBeenCalled();
});

it('takes what is typed or pasted, and shows what a name can keep', () => {
  const entry = open(NAME, { input: 'keyboard' });
  entry.type('Zo\u00eb \u{1f984}');
  expect(entry.input.value).toBe('Zoe ');
  entry.type('Marigold');
  expect(entry.input.value).toBe('Zoe Marigo');
  entry.input.setSelectionRange(3, 3);
  entry.type('x');
  expect([entry.input.value, entry.input.selectionStart]).toEqual(['Zoe Marigo', 3]);
  entry.press('Enter', { ctrlKey: true });
  expect(entry.result).toHaveBeenCalledExactlyOnceWith('Zoe Marigo');
});

it('leaves a word alone while a phone keyboard composes it, and shows what counts', () => {
  const entry = open({ ...NAME, maxLength: 5 }, { input: 'touch' });
  entry.tap(entry.input);
  const shown = () => entry.dialog.querySelector('.ogm-text-entry-echo')!.textContent;
  /* Without suggestions most Android keyboards hand over each letter by itself. */
  expect(entry.input.getAttribute('autocomplete')).toBe('off');
  entry.type('Jos\u00e9', true);
  expect(entry.input.value).toBe('Jos\u00e9');
  expect(entry.field.hasAttribute('data-composing')).toBe(true);
  expect(shown()).toBe('Jose');
  entry.type('phine', true);
  expect(entry.input.value).toBe('Jos\u00e9phine');
  /* Dimmed: the letters that found no room. */
  expect(shown()).toBe('Josephine');
  expect(entry.dialog.querySelector('.ogm-text-entry-echo s')!.textContent).toBe('hine');
  /* The Enter that ends the word. Safari reports it after the end. */
  expect(entry.press('Enter', { keyCode: 229, isComposing: true }).defaultPrevented).toBe(false);
  expect(entry.press('Enter', { keyCode: 229 }).defaultPrevented).toBe(false);
  /* An Escape that ends the word and is held doesn't cancel the name. */
  entry.press('Escape', { keyCode: 229, isComposing: true });
  entry.press('Escape', { repeat: true });
  expect(entry.result).not.toHaveBeenCalled();

  /* The keyboard would delete by its own idea of the text, so the text stays until the player is done or taps it. */
  entry.input.dispatchEvent(new Event('compositionend'));
  expect(entry.input.value).toBe('Jos\u00e9phine');
  expect(shown()).toBe('Josephine');
  entry.input.click();
  expect(entry.field.hasAttribute('data-composing')).toBe(false);
  expect(entry.input.value).toBe('Josep');
  entry.press('Enter');
  expect(entry.result).toHaveBeenCalledExactlyOnceWith('Josep');
});

it("takes Android's Done before the word is ended", () => {
  const entry = open(NAME, { input: 'touch' });
  entry.tap(entry.input);
  entry.type('Zo\u00eb', true);
  expect(entry.press('Enter', { keyCode: 13, isComposing: true }).defaultPrevented).toBe(true);
  expect(entry.result).toHaveBeenCalledExactlyOnceWith('Zoe');
});

it("asks for a tap until the phone's keyboard is there, and keeps to the room above it", () => {
  const screen = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', screen);
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(844);
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const entry = open(NAME, { input: 'touch' });
  const waiting = () => entry.field.hasAttribute('data-waiting');
  const resize = (change: Partial<typeof screen>) => Object.assign(screen, change).dispatchEvent(new Event('resize'));
  expect(waiting()).toBe(true);

  /* An iPhone opens its keyboard only when the field gets the focus within the tap. */
  const focused = vi.fn();
  entry.input.addEventListener('focus', focused);
  expect(entry.tap(entry.dialog.querySelector('h2')!).defaultPrevented).toBe(true);
  expect(focused).toHaveBeenCalledOnce();
  expect(waiting()).toBe(false);
  resize({ height: 500, offsetTop: 12 });
  expect(entry.dialog.style.getPropertyValue('--te-screen-height')).toBe('500px');
  expect(entry.dialog.style.getPropertyValue('--te-screen-top')).toBe('12px');
  /* With the keyboard there, a tap beside the field changes nothing, and one on the field puts the caret. */
  entry.tap(entry.dialog.querySelector('h2')!);
  expect(entry.tap(entry.input).defaultPrevented).toBe(false);
  expect(focused).toHaveBeenCalledOnce();

  resize({ height: 844, offsetTop: 0 });
  expect(waiting()).toBe(true);
  resize({ height: 500 });
  expect(waiting()).toBe(false);
  resize({ height: 250, scale: 2 });
  expect(entry.dialog.style.getPropertyValue('--te-screen-height')).toBe('');

  /* A tablet with a keyboard of its own: whoever types or clicks waits for nothing. */
  resize({ height: 844, scale: 1 });
  expect(waiting()).toBe(true);
  entry.type('K');
  expect(waiting()).toBe(false);
  entry.tap(entry.input, 'mouse');
  resize({ height: 500 });
  resize({ height: 844 });
  expect(waiting()).toBe(false);
  entry.tap(entry.button('Cancel'));
  expect(entry.result).toHaveBeenCalledExactlyOnceWith(null);
});

it('leaves the caret where a tap on the field puts it, and cancels with the back of a phone', () => {
  const entry = open({ ...NAME, initial: 'Marigold' }, { input: 'touch' });
  entry.input.setSelectionRange(4, 4);
  entry.tap(entry.input);
  expect(entry.field.hasAttribute('data-waiting')).toBe(false);
  expect(entry.input.selectionStart).toBe(4);
  entry.dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  expect(entry.result).toHaveBeenCalledExactlyOnceWith(null);
});

it('ignores a key held from the game until it is pressed anew', () => {
  const entry = open({ ...NAME, initial: 'K' }, { input: 'gamepad' });
  expect(entry.press('a', { repeat: true }).defaultPrevented).toBe(true);
  expect(entry.dialog.dataset.input).toBe('gamepad');
  entry.press('a');
  entry.press('a', { repeat: true });
  expect(entry.input.value).toBe('Kaa');
  expect(entry.press('Enter', { repeat: true }).defaultPrevented).toBe(true);
  expect(entry.press('Escape', { repeat: true }).defaultPrevented).toBe(true);
  expect(entry.result).not.toHaveBeenCalled();
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a' }));
  entry.press('a', { repeat: true });
  expect(entry.input.value).toBe('Kaa');
});

it('gives the focus back, and keeps its keys from the page', () => {
  const previous = document.createElement('button');
  document.body.append(previous);
  previous.focus();
  const heard = vi.fn();
  window.addEventListener('keydown', heard);
  onTestFinished(() => {
    previous.remove();
    window.removeEventListener('keydown', heard);
  });
  const entry = open(NAME, { input: 'keyboard' });
  /* Something over the entry, such as a message of the app, keeps its own keys. */
  previous.focus();
  entry.press('x');
  expect(heard).toHaveBeenCalledOnce();
  heard.mockClear();
  entry.input.focus();
  entry.press('K');
  /* The focus can get lost, for example with a closed browser menu. */
  entry.input.blur();
  entry.press('i');
  entry.press('Enter');
  expect(entry.result).toHaveBeenCalledExactlyOnceWith('Ki');
  expect(entry.dialog.isConnected).toBe(false);
  expect(document.activeElement).toBe(previous);
  expect(heard).not.toHaveBeenCalled();
});

it('lets a controller change case, type a space and delete, and asks again before it cancels', () => {
  const entry = open({ kind: 'initials', maxLength: 3, initial: 'K' }, { input: 'gamepad' });
  const e = entry.button('E');
  entry.button('Space').click();
  entry.button('Shift').click();
  expect(entry.button('Shift').getAttribute('aria-pressed')).toBe('true');
  expect(e.textContent).toBe('e');
  e.click();
  entry.button('Shift').click();
  expect(e.textContent).toBe('E');
  expect(entry.input.value).toBe('K e');
  for (let count = 0; count < 3; count += 1) entry.dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  expect(entry.input.value).toBe('');
  expect(entry.result).not.toHaveBeenCalled();
  /* The browser itself can close the dialog, whatever the page says. */
  entry.dialog.dispatchEvent(new Event('close'));
  expect(entry.result).toHaveBeenCalledExactlyOnceWith(null);
});

it('works when the browser blocks controllers', () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => {
      throw new DOMException('blocked by permissions policy', 'SecurityError');
    },
  });
  onTestFinished(() => {
    if (descriptor) Object.defineProperty(navigator, 'getGamepads', descriptor);
    else Reflect.deleteProperty(navigator, 'getGamepads');
  });
  const entry = open({ kind: 'code', maxLength: 2, charset: 'K7' });
  entry.press('k');
  entry.press('7');
  entry.tap(entry.button('Done'), 'mouse');
  expect(entry.result).toHaveBeenCalledExactlyOnceWith('K7');
});

it('assigns the pad to one dialog per document and waits for a new Start press after transfer', () => {
  const { gamepads, hold, pad, press } = simulatedPad();
  const otherGamepads = new GamepadPoller({ getGamepads: () => [pad] });
  const initials = { kind: 'initials', maxLength: 2 } as const;
  const first = open(initials, { gamepads, input: 'gamepad' });
  const otherHost = document.createElement('div');
  document.body.append(otherHost);
  onTestFinished(() => otherHost.remove());
  expect(mountTextEntry(otherHost, initials, vi.fn(), { gamepads: otherGamepads })).toBeNull();
  expect(otherHost.children).toHaveLength(0);

  press(DOWN); // From Q to A.
  press(SOUTH);
  hold(START, true);
  expect(first.result).toHaveBeenCalledExactlyOnceWith('A');

  const second = open({ ...initials, initial: 'A' }, { gamepads: otherGamepads, input: 'gamepad' });
  otherGamepads.poll();
  expect(second.result).not.toHaveBeenCalled();
  hold(START, false);
  otherGamepads.poll();
  hold(START, true);
  otherGamepads.poll();
  expect(second.result).toHaveBeenCalledExactlyOnceWith('A');
});
