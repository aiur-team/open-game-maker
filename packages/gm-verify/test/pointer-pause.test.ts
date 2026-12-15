import { HOST_BUTTONS, type GameFrame } from '@gm/host';
import { afterEach, expect, it, vi } from 'vitest';

import { capturePointerResume } from '../shell/pointer-pause.js';

afterEach(() => vi.unstubAllGlobals());

it.each(['gamepadconnected', 'gamepaddisconnected'])(
  'reseeds a controller on %s before accepting a fresh resume press',
  (type) => {
    const window = new EventTarget();
    vi.stubGlobal('window', window);
    const removeListener = vi.spyOn(window, 'removeEventListener');
    let capture: Parameters<GameFrame['gamepads']['captureSnapshots']>[0] = () => undefined;
    const release = vi.fn();
    const frame = {
      gamepads: {
        captureSnapshots(callback: typeof capture) {
          capture = callback;
          return release;
        },
        primaryPadId: () => 'standard',
      },
    } as unknown as GameFrame;
    const resume = vi.fn();
    const stop = capturePointerResume(frame, resume);
    const sample = (start: boolean, armed = true) => {
      const buttons = Array<number>(HOST_BUTTONS.length).fill(0);
      buttons[HOST_BUTTONS.indexOf('start')] = Number(start);
      capture({ deviceIndex: 0, playerIndex: 0, buttons, axes: [], timestamp: 0 }, armed);
    };

    sample(false, false);
    const connectionChange = new Event(type);
    Object.defineProperty(connectionChange, 'gamepad', { value: { index: 0 } });
    window.dispatchEvent(connectionChange);
    sample(true);
    expect(resume).not.toHaveBeenCalled();
    sample(false);
    sample(true);
    expect(resume).toHaveBeenCalledOnce();
    stop();
    expect(release).toHaveBeenCalledOnce();
    expect(removeListener).toHaveBeenCalledWith('gamepadconnected', expect.any(Function));
    expect(removeListener).toHaveBeenCalledWith('gamepaddisconnected', expect.any(Function));
  },
);
