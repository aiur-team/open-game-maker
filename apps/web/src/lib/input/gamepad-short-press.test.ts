import { afterEach, expect, it, vi } from 'vitest';

import { startGamepadPoller } from './gamepad';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'getGamepads');
});

it('hears a press that starts and ends between two drawn frames, once', () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  let draw!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    draw = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const pads = [{ index: 0, connected: true, axes: [0, 0, 0, 0], buttons }];
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads });
  document.body.innerHTML = '<button>Start</button>';
  const button = document.querySelector('button')!;
  button.focus();
  const clicked = vi.fn();
  button.addEventListener('click', clicked);
  const stop = startGamepadPoller();

  draw(0);
  buttons[0] = { pressed: true, value: 1 };
  vi.advanceTimersByTime(60);
  buttons[0] = { pressed: false, value: 0 };
  vi.advanceTimersByTime(60);
  draw(150);
  draw(300);
  stop();

  expect(clicked).toHaveBeenCalledOnce();
});
