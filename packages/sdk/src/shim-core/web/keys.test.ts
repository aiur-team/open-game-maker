import { expect, it, vi } from 'vitest';

import { KeyboardInput } from '../../input/keyboard.js';
import { alternateKeyCode, createKeyInput, normalizeKeyCode } from './keys.js';

it('preserves explicitly requested keypad codes independently from arrow codes', () => {
  const target = new EventTarget();
  const events: string[] = [];
  for (const type of ['keydown', 'keyup']) {
    target.addEventListener(type, (event) => {
      const key = event as KeyboardEvent;
      events.push(`${type}:${key.code}:${key.keyCode}`);
    });
  }
  const input = createKeyInput(
    [
      { action: 'arrow', code: 'ArrowUp', key: 'ArrowUp', keyCode: 38, preserveCode: true },
      { action: 'numpad', code: 'Numpad8', key: '8', keyCode: 104, preserveCode: true },
    ],
    { now: () => 0 },
    window,
    target,
  );
  input.setPaused(false);
  input.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { arrow: true, numpad: true } });
  input.dispatch({ playerIndex: 0, tick: 2, source: 'gamepad', actions: { arrow: false, numpad: true } });
  expect(events).toEqual(['keydown:ArrowUp:38', 'keydown:Numpad8:104', 'keyup:ArrowUp:38']);
  input.dispose();
});

it('includes the legacy key code consumed by Emscripten on synthetic edges', () => {
  const target = new EventTarget();
  const events: number[][] = [];
  for (const type of ['keydown', 'keyup']) {
    target.addEventListener(type, (event) => {
      const key = event as KeyboardEvent;
      events.push([key.keyCode, key.which]);
    });
  }
  const input = createKeyInput(
    [{ action: 'jump', code: 'Space', key: ' ', keyCode: 32 }],
    { now: () => 0 },
    window,
    target,
  );
  input.setPaused(false);
  input.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { jump: true } });
  input.dispatch({ playerIndex: 0, tick: 2, source: 'gamepad', actions: { jump: false } });
  expect(events).toEqual([
    [32, 32],
    [32, 32],
  ]);
  input.dispose();
});

it('injects text as Unicode code points and pairs the control key edges on the private target', () => {
  const target = new EventTarget();
  const input = createKeyInput([], { now: () => 12 }, window, target);
  const events: Array<[string, string, number, number, number]> = [];
  for (const type of ['keypress', 'keydown', 'keyup'] as const) {
    input.addKeyListener(type, (event) => {
      const key = event as KeyboardEvent;
      events.push([type, key.key, key.charCode, key.keyCode, key.timeStamp]);
    });
  }
  input.text('paused');
  input.tapKey('Enter');
  input.setPaused(false);
  input.text('Aé🎮');
  input.tapKey('Backspace');
  input.tapKey('Enter');
  input.dispose();
  input.text('disposed');
  input.tapKey('Enter');
  expect(events).toEqual([
    ['keypress', 'A', 65, 65, 12],
    ['keypress', 'é', 233, 233, 12],
    ['keypress', '🎮', 0x1f3ae, 0x1f3ae, 12],
    ['keydown', 'Backspace', 0, 8, 12],
    ['keyup', 'Backspace', 0, 8, 12],
    ['keydown', 'Enter', 0, 13, 12],
    ['keyup', 'Enter', 0, 13, 12],
  ]);
});

it('stops delivering text if the first character pauses the game', () => {
  const input = createKeyInput([], { now: () => 0 }, window);
  const received: string[] = [];
  input.addKeyListener('keypress', (event) => {
    received.push((event as KeyboardEvent).key);
    input.setPaused(true);
  });
  input.setPaused(false);
  input.text('Probe');
  expect(received).toEqual(['P']);
  input.dispose();
});

it('delivers the matching control keyup if the game disposes input during keydown', () => {
  const input = createKeyInput([], { now: () => 0 }, window);
  const events: string[] = [];
  input.addKeyListener('keydown', () => input.dispose());
  for (const type of ['keydown', 'keyup'] as const)
    input.addKeyListener(type, (event) => events.push(`${event.type}:${(event as KeyboardEvent).key}`));
  input.setPaused(false);
  input.tapKey('Enter');
  input.tapKey('Backspace');
  expect(events).toEqual(['keydown:Enter', 'keyup:Enter']);
});

it('keeps an already-held action bound to the same key balanced', () => {
  const input = createKeyInput(
    [{ action: 'confirm', code: 'Enter', key: 'Enter', keyCode: 13 }],
    { now: () => 0 },
    window,
  );
  const events: string[] = [];
  for (const type of ['keydown', 'keyup'] as const) input.addKeyListener(type, () => events.push(type));
  input.setPaused(false);
  input.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { confirm: true } });
  input.tapKey('Enter');
  input.dispatch({ playerIndex: 0, tick: 2, source: 'gamepad', actions: { confirm: false } });
  input.tapKey('Enter');
  expect(events).toEqual(['keydown', 'keyup', 'keydown', 'keyup']);
  input.dispose();
});

it.each([
  ['Numpad8', 'ArrowUp'],
  ['Numpad2', 'ArrowDown'],
  ['Numpad4', 'ArrowLeft'],
  ['Numpad6', 'ArrowRight'],
  ['KeyW', 'KeyW'],
])('normalizes %s to %s', (code, expected) => {
  expect(normalizeKeyCode(code)).toBe(expected);
});

it('removes only its listeners from a supplied target when the input is disposed', () => {
  const target = new EventTarget();
  const previous = vi.fn();
  const independent = vi.fn();
  target.addEventListener('keydown', independent);
  const binding = [{ action: 'up', code: 'ArrowUp', key: 'ArrowUp' }];
  const first = createKeyInput(binding, { now: () => 0 }, window, target);
  const external = new AbortController();
  const cancelled = vi.fn();
  first.addKeyListener('keydown', cancelled, { signal: external.signal });
  external.abort();
  target.dispatchEvent(new KeyboardEvent('keydown'));
  expect(cancelled).not.toHaveBeenCalled();
  independent.mockClear();
  first.addKeyListener('keydown', previous, { capture: true, once: true });
  first.dispose();
  const next = createKeyInput(binding, { now: () => 0 }, window, target);
  const current = vi.fn();
  next.addKeyListener('keydown', current);
  next.setPaused(false);
  next.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { up: true } });
  expect(previous).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledOnce();
  expect(independent).toHaveBeenCalledOnce();
  next.dispose();
});

it('releases signal subscriptions when a game removes a listener', () => {
  const target = new EventTarget();
  const external = new AbortController();
  const remove = vi.spyOn(external.signal, 'removeEventListener');
  const listener = vi.fn();
  const input = createKeyInput([], { now: () => 0 }, window, target);
  input.addKeyListener('keydown', listener, { signal: external.signal });
  input.removeKeyListener('keydown', listener);
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  input.dispose();
});

it('keeps the listener options captured when it was added', () => {
  const target = new EventTarget();
  const input = createKeyInput([], { now: () => 0 }, window, target);
  const listener = vi.fn();
  const options = { once: true };
  input.addKeyListener('keydown', listener, options);
  options.once = false;
  target.dispatchEvent(new KeyboardEvent('keydown'));
  target.dispatchEvent(new KeyboardEvent('keydown'));
  expect(listener).toHaveBeenCalledOnce();
  input.dispose();
});

it('counts aliases only once when opposite stick directions are held', () => {
  const canvas = document.createElement('canvas');
  const actions = vi.fn();
  const keyboard = new KeyboardInput(
    canvas,
    { ArrowUp: 'move.up', ArrowDown: 'move.down' },
    actions,
    () => undefined,
    undefined,
    false,
    alternateKeyCode,
  );
  for (const code of ['ArrowUp', 'ArrowDown', 'Numpad8']) {
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code }));
  }
  expect(actions).toHaveBeenLastCalledWith({ move: { x: 0, y: 0 } });
  canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowUp' }));
  expect(actions).toHaveBeenLastCalledWith({ move: { x: 0, y: 0 } });
  canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowDown' }));
  expect(actions).toHaveBeenLastCalledWith({ move: { x: 0, y: -1 } });
  keyboard.dispose();
});

it('only consults keyboard aliases when an exact binding is absent', () => {
  const canvas = document.createElement('canvas');
  const alias = vi.fn(alternateKeyCode);
  const keyboard = new KeyboardInput(
    canvas,
    { ArrowUp: 'up' },
    () => undefined,
    () => undefined,
    undefined,
    false,
    alias,
  );
  canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
  expect(alias).not.toHaveBeenCalled();
  canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Numpad8' }));
  expect(alias).toHaveBeenCalledWith('Numpad8');
  keyboard.dispose();
});

it('stops a multi-action frame if a listener disposes input during the first edge', () => {
  const target = new EventTarget();
  const events: string[] = [];
  for (const type of ['keydown', 'keyup']) {
    target.addEventListener(type, (event) => events.push(`${event.type}:${(event as KeyboardEvent).code}`));
  }
  const input = createKeyInput(
    [
      { action: 'up', code: 'ArrowUp', key: 'ArrowUp' },
      { action: 'right', code: 'ArrowRight', key: 'ArrowRight' },
    ],
    { now: () => 0 },
    window,
    target,
  );
  input.addKeyListener('keydown', () => input.dispose());
  input.setPaused(false);
  input.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { up: true, right: true } });
  expect(events).toEqual(['keydown:ArrowUp', 'keyup:ArrowUp']);
});

it('releases after all keydown listeners when an earlier listener disposes input', () => {
  const target = new EventTarget();
  const events: string[] = [];
  const input = createKeyInput([{ action: 'up', code: 'ArrowUp', key: 'ArrowUp' }], { now: () => 0 }, window, target);
  input.addKeyListener('keydown', () => input.dispose());
  for (const type of ['keydown', 'keyup']) {
    target.addEventListener(type, (event) => events.push(`${event.type}:${(event as KeyboardEvent).code}`));
  }
  input.setPaused(false);
  input.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { up: true } });
  expect(events).toEqual(['keydown:ArrowUp', 'keyup:ArrowUp']);
});

it.each(['pause', 'blur', 'cancel'] as const)(
  'releases after the current keydown when a listener requests %s',
  (operation) => {
    const target = new EventTarget();
    const events: string[] = [];
    const input = createKeyInput([{ action: 'up', code: 'ArrowUp', key: 'ArrowUp' }], { now: () => 0 }, window, target);
    input.addKeyListener('keydown', () => {
      if (operation === 'pause') input.setPaused(true);
      else if (operation === 'blur') window.dispatchEvent(new Event('blur'));
      else input.dispatch({ playerIndex: 0, tick: 2, source: 'gamepad', cancelPending: true, actions: {} });
    });
    for (const type of ['keydown', 'keyup']) {
      target.addEventListener(type, (event) => events.push(`${event.type}:${(event as KeyboardEvent).code}`));
    }
    input.setPaused(false);
    input.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { up: true } });
    expect(events).toEqual(['keydown:ArrowUp', 'keyup:ArrowUp']);
    input.dispose();
  },
);

it('does not emit later actions from a frame superseded by a reentrant cancellation', () => {
  const target = new EventTarget();
  const events: string[] = [];
  const input = createKeyInput(
    [
      { action: 'up', code: 'ArrowUp', key: 'ArrowUp' },
      { action: 'right', code: 'ArrowRight', key: 'ArrowRight' },
    ],
    { now: () => 0 },
    window,
    target,
  );
  input.addKeyListener('keydown', () => {
    input.dispatch({ playerIndex: 0, tick: 2, source: 'gamepad', cancelPending: true, actions: {} });
  });
  for (const type of ['keydown', 'keyup']) {
    target.addEventListener(type, (event) => events.push(`${event.type}:${(event as KeyboardEvent).code}`));
  }
  input.setPaused(false);
  input.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { up: true, right: true } });
  expect(events).toEqual(['keydown:ArrowUp', 'keyup:ArrowUp']);
  input.dispose();
});

it('honors an abort signal even when another abort listener stops propagation', () => {
  const target = new EventTarget();
  const controller = new AbortController();
  controller.signal.addEventListener('abort', (event) => event.stopImmediatePropagation());
  const listener = vi.fn();
  const input = createKeyInput([], { now: () => 0 }, window, target);
  input.addKeyListener('keydown', listener, { signal: controller.signal });
  controller.abort();
  target.dispatchEvent(new KeyboardEvent('keydown'));
  expect(listener).not.toHaveBeenCalled();
  input.addKeyListener('keydown', listener);
  target.dispatchEvent(new KeyboardEvent('keydown'));
  expect(listener).toHaveBeenCalledOnce();
  input.dispose();
});

it('injects normalized edges into a supplied target and blocks held input through blur', () => {
  const target = new EventTarget();
  const received: Array<[string, string, string, number]> = [];
  const record: EventListener = (event) => {
    const key = event as KeyboardEvent;
    received.push([key.type, key.code, key.key, key.timeStamp]);
  };
  target.addEventListener('keydown', record);
  target.addEventListener('keyup', record);
  const input = createKeyInput([{ action: 'up', code: 'Numpad8', key: '8' }], { now: () => 46 }, window, target);
  const send = (up: boolean) => input.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions: { up } });
  input.setPaused(false);
  send(true);
  send(true);
  window.dispatchEvent(new Event('blur'));
  send(true);
  send(false);
  send(true);
  input.dispose();
  expect(received).toEqual([
    ['keydown', 'ArrowUp', 'ArrowUp', 46],
    ['keyup', 'ArrowUp', 'ArrowUp', 46],
    ['keydown', 'ArrowUp', 'ArrowUp', 46],
    ['keyup', 'ArrowUp', 'ArrowUp', 46],
  ]);
});
