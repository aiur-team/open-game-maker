import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { phoneFrame } from './frame-controls.fixture.js';
import { observedInput, textEntryOptions } from './frame-input.js';
import type { GameFrameOptions } from './frame.js';
import type { GamepadPoller } from './gamepad.js';
import { TouchOverlay } from './overlay.js';
import { ViewportTracker } from './viewport.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* The games host's script reports an Escape that neither the SDK nor the game saw (#3774). */
it('hands the app an Escape from the frame as the raw key it is', () => {
  const onRawKey = vi.fn();
  const overlay = { noteTouchInput: vi.fn(), noteKeyboardInput: vi.fn() } as unknown as TouchOverlay;
  const report = (data: unknown) => observedInput({ data } as MessageEvent, overlay, onRawKey);
  expect(report({ type: 'ogm.frame.escape.v1', down: true })).toBe(true);
  expect(report({ type: 'ogm.frame.escape.v1', down: false })).toBe(true);
  expect(onRawKey.mock.calls).toEqual([
    ['Escape', true],
    ['Escape', false],
  ]);
  expect(report({ type: 'ogm.frame.ready.v2' })).toBe(false);
  expect(report('ogm.frame.escape.v1')).toBe(false);
  expect(onRawKey).toHaveBeenCalledTimes(2);
});

it('asks for a name with letters only after a controller was used last (#3833)', () => {
  const overlay = new TouchOverlay({
    layer: document.createElement('div'),
    inputs: { actions: {} },
    touch: 'tap',
    playerIndex: 0,
    onFrame: vi.fn(),
    coarsePointer: () => false,
  });
  onTestFinished(() => overlay.dispose());
  let connected: string | undefined = 'OGM profile trimui-smart-pro';
  const gamepads = { primaryPadId: () => connected } as GamepadPoller;
  const entry = (options: Partial<GameFrameOptions> = {}) =>
    textEntryOptions(options as GameFrameOptions, overlay, gamepads);

  /* A connected controller only names its confirm button. */
  expect(entry()).toMatchObject({ input: 'keyboard', confirm: 'east' });
  overlay.noteGamepadInput();
  expect(entry().input).toBe('gamepad');
  overlay.noteTouchInput();
  expect(entry().input).toBe('touch');
  overlay.noteGamepadInput();
  entry().onKeyboard!();
  expect(entry().input).toBe('keyboard');
  connected = undefined;
  expect(entry().confirm).toBe('south');
  /* A handheld has nothing but its buttons. */
  expect(entry({ tier: 'mini' })).toMatchObject({ input: 'gamepad', confirm: 'east' });
});

it('uses a connected controller profile for text entry before the controller claims a player', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = { index: 0, id: 'OGM profile trimui-smart-pro', connected: true, axes: [0, 0, 0, 0], buttons };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const { frame, game } = phoneFrame();
  const { transport } = frame.bridge as unknown as { transport: { send(message: unknown): void } };
  vi.spyOn(transport, 'send').mockImplementation(() => undefined);
  const hold = vi.spyOn(ViewportTracker.prototype, 'hold');
  try {
    expect(frame.inputProfile().id).toBe('generic-standard');
    game('host.textEntry.open', { kind: 'initials', maxLength: 3 });
    /* A phone's keyboard must not shrink the game behind the entry. */
    expect(hold).toHaveBeenLastCalledWith(true);
    const entered = () => document.querySelector('dialog[open] [role="status"]')?.textContent;
    /* Up: the first press only brings the letters. */
    buttons[12] = { pressed: true, touched: true, value: 1 };
    frame.gamepads.poll(16);
    expect(entered()).toBe('No characters entered');
    buttons[1] = { pressed: true, touched: true, value: 1 };
    frame.gamepads.poll(32);
    expect(entered()).toBe('Entered text: Q');
    buttons[9] = { pressed: true, touched: true, value: 1 };
    frame.gamepads.poll(48);
    expect(entered()).toBeUndefined();
    expect(hold).toHaveBeenLastCalledWith(false);
  } finally {
    frame.dispose();
  }
});
