import type { GameFrame } from '@gm/host';
import { afterEach, expect, it, vi } from 'vitest';

import { shimConformanceShell } from '../shell/shim-conformance.js';

afterEach(() => vi.unstubAllGlobals());

it('uses one host pause when pointer, Escape, and a game request overlap', () => {
  const listeners = new Map<string, EventListener>();
  const window = {
    addEventListener(type: string, listener: EventListener) {
      listeners.set(type, listener);
    },
  };
  vi.stubGlobal('window', window);
  let gamePause: (() => void) | undefined;
  const send = vi.fn();
  const setMode = vi.fn();
  const frame = {
    on: vi.fn((event: string, callback: () => void) => {
      if (event === 'host.pause') gamePause = callback;
      return () => undefined;
    }),
    send,
    gamepads: { setMode, poll: vi.fn() },
  } as unknown as GameFrame;
  const shell = shimConformanceShell();
  shell.attach(frame);
  const host = Reflect.get(window, '__ogmConformanceHost') as {
    releaseStartup(): void;
    observe(): { hostPauses: number };
  };
  host.releaseStartup();
  send.mockClear();
  setMode.mockClear();
  shell.requestPause();
  listeners.get('keydown')?.({ code: 'Escape', repeat: false } as KeyboardEvent);
  gamePause?.();
  expect(host.observe().hostPauses).toBe(1);
  expect(setMode).toHaveBeenCalledExactlyOnceWith('edit');
  expect(send).toHaveBeenCalledExactlyOnceWith('lifecycle.pause', {});
});
