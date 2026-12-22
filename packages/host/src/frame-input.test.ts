import { expect, it, onTestFinished, vi } from 'vitest';

import { observedInput, textEntryOptions } from './frame-input.js';
import type { GameFrameOptions } from './frame.js';
import type { GamepadPoller } from './gamepad.js';
import { TouchOverlay } from './overlay.js';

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
