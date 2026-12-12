import type { Envelope, HostToGame } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { boot } from './boot.js';
import type { StepListener } from './clock.js';
import { createMenu } from '../menu/index.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const bridge = vi.hoisted(() => ({
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn<(message: Envelope<string, unknown>) => void>(),
}));

vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.onMessage = options.onMessage;
    return {
      ready: Promise.resolve(),
      send: bridge.send,
      close: vi.fn(),
      request: vi.fn(),
      stats: () => ({ dropped: { tooLarge: 0, rateLimited: 0, invalid: 0 }, sent: 0, received: 0 }),
    };
  }),
}));

let id = 0;
const message = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) =>
  ({ v: 1, id: `host-${++id}`, t, payload }) as Extract<HostToGame, { t: T }>;

describe('boot menu input', () => {
  it('routes the selected named controls from the bridge to a menu', async () => {
    const fixture = createCounterGame();
    const module = {
      ...fixture.module,
      manifest: {
        ...fixture.module.manifest,
        inputs: {
          actions: {
            move: 'stick' as const,
            go: 'button' as const,
            accept: 'button' as const,
            cancel: 'button' as const,
          },
          controls: {
            menu: {
              layout: 'dpad' as const,
              stick: 'move',
              buttons: [
                { action: 'accept', icon: 'confirm' as const, label: 'Confirm', behavior: 'tap' as const },
                { action: 'cancel', icon: 'back' as const, label: 'Back', behavior: 'tap' as const },
              ],
            },
          },
        },
      },
    };
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
    );
    const runtime = await pending;
    runtime.host.controls?.set({ layout: 'menu' });
    document.body.innerHTML = '<div id="pause"><button>Resume</button></div>';
    const resume = vi.fn();
    const back = vi.fn();
    document.querySelector('button')!.addEventListener('click', resume);
    const menu = createMenu({ root: document.querySelector<HTMLElement>('#pause')!, onBack: back });
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'touch', actions: { accept: true } }));
    bridge.onMessage!(
      message('input.frame', { playerIndex: 0, tick: 1, source: 'touch', actions: { accept: false, cancel: true } }),
    );
    expect(resume).toHaveBeenCalledOnce();
    expect(back).toHaveBeenCalledOnce();
    menu.dispose();
    runtime.dispose();
  });

  it("drives an open menu from the host's on-screen controller, but not under the host's pause dialog", async () => {
    const { module } = createCounterGame();
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
    );
    const runtime = await pending;
    document.body.innerHTML = '<div id="pause"><button>Resume</button></div>';
    const resume = vi.fn();
    document.querySelector('button')!.addEventListener('click', resume);
    const menu = createMenu({ root: document.querySelector<HTMLElement>('#pause')! });

    // The counter game's only button action, `go`, is the controller's A.
    const press = (go: boolean) =>
      bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'touch', actions: { go } }));
    bridge.onMessage!(message('lifecycle.pause', {}));
    press(true);
    press(false);
    expect(resume).not.toHaveBeenCalled();

    // A held through the host's dialog, still held after it closes, is not a new press.
    press(true);
    bridge.onMessage!(message('lifecycle.resume', {}));
    press(true);
    expect(resume).not.toHaveBeenCalled();
    press(false);
    press(true);
    expect(resume).toHaveBeenCalledOnce();
    menu.dispose();
    runtime.dispose();
  });
});

it('delivers the host Back action to the registered game handler', async () => {
  const { module } = createCounterGame();
  const mount = module.mount;
  const action = vi.fn();
  module.mount = async (host, design, save) => {
    host.back?.on(action);
    host.back?.set({ enabled: true });
    return mount(host, design, save);
  };
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  bridge.onMessage!(message('navigation.back', {}));
  expect(action).toHaveBeenCalledOnce();
  runtime.dispose();
});

it('resolves a correlated text-entry reply even while the game is mounting', async () => {
  bridge.send.mockClear();
  const { module } = createCounterGame();
  const mount = module.mount;
  let result: string | null | undefined;
  module.mount = async (host, design, save) => {
    result = await host.textEntry?.open({ kind: 'initials', maxLength: 3 });
    return mount(host, design, save);
  };
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  bridge.onMessage!(
    message('hello', { protocol: 1, capabilities: ['host.textEntry'], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const request = () => bridge.send.mock.calls.find(([envelope]) => envelope.t === 'host.textEntry.open')?.[0];
  await vi.waitFor(() => expect(request()).toBeDefined());
  bridge.onMessage!({ ...message('host.textEntry.result', { value: 'ABC' }), replyTo: 'unmatched' });
  expect(result).toBeUndefined();
  bridge.onMessage!({ ...message('host.textEntry.result', { value: 'KEV' }), replyTo: request()!.id });
  const runtime = await pending;
  expect(result).toBe('KEV');
  runtime.dispose();
});

it('holds the game menu until its text-entry request returns', async () => {
  bridge.send.mockClear();
  const { module } = createCounterGame();
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  bridge.onMessage!(
    message('hello', { protocol: 1, capabilities: ['host.textEntry'], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  document.body.innerHTML = '<div id="menu"><button>Play</button></div>';
  const play = vi.fn();
  const back = vi.fn();
  document.querySelector('button')!.addEventListener('click', play);
  const menu = createMenu({ root: document.querySelector<HTMLElement>('#menu')!, onBack: back });
  try {
    const answer = runtime.host.textEntry?.open({ kind: 'name', maxLength: 12 });
    const request = bridge.send.mock.calls.find(([envelope]) => envelope.t === 'host.textEntry.open')?.[0];
    expect(request).toBeDefined();
    const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true }));
    const touch = (go: boolean) =>
      bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 1, source: 'touch', actions: { go } }));
    expect(key('Enter')).toBe(false);
    bridge.onMessage!(message('navigation.back', {}));
    touch(true);
    expect(play).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();

    bridge.onMessage!({ ...message('host.textEntry.result', { value: null }), replyTo: request!.id });
    await expect(answer).resolves.toBeNull();
    touch(true);
    expect(play).not.toHaveBeenCalled();
    touch(false);
    touch(true);
    expect(play).toHaveBeenCalledOnce();
    key('Enter');
    expect(play).toHaveBeenCalledTimes(2);
  } finally {
    menu.dispose();
    runtime.dispose();
  }
});

it('does not forward a menu press that opens text entry to gameplay', async () => {
  const { module } = createCounterGame();
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  bridge.onMessage!(
    message('hello', { protocol: 1, capabilities: ['host.textEntry'], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  document.body.innerHTML = '<div id="menu"><button>Enter name</button></div>';
  const open = vi.fn(() => runtime.host.textEntry!.open({ kind: 'name', maxLength: 12 }));
  document.querySelector('button')!.addEventListener('click', open);
  const menu = createMenu({ root: document.querySelector<HTMLElement>('#menu')! });
  const go = vi.fn();
  runtime.host.input.on('go', go);
  const touch = (pressed: boolean) =>
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'touch', actions: { go: pressed } }));
  try {
    touch(false);
    touch(true);
    expect(open).toHaveBeenCalledOnce();
    runtime.clock.advance(17);
    expect(go).not.toHaveBeenCalled();
  } finally {
    menu.dispose();
    runtime.dispose();
  }
});

it.each([false, true])('releases held local actions on the first running step (merged: %s)', async (merged) => {
  const { module } = createCounterGame();
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  bridge.onMessage!(
    message('hello', { protocol: 1, capabilities: ['host.textEntry'], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  if (merged) runtime.attachInput({ mapping: { keyboard: {}, gamepad: {}, touch: 'tap', pointerLock: false } });
  const move = vi.fn();
  const go = vi.fn();
  const remote = vi.fn();
  const step = vi.fn<StepListener>();
  runtime.host.input.on('move', move);
  runtime.host.input.on('go', go);
  runtime.host.input.on('remote', remote);
  runtime.onStep(step);
  const input = (payload: Extract<HostToGame, { t: 'input.frame' }>['payload']) =>
    bridge.onMessage!(message('input.frame', payload));
  const gamepad = { playerIndex: 0, tick: 0, source: 'gamepad' } as const;

  try {
    input({ ...gamepad, actions: { move: { x: 1, y: 0 } } });
    input({ playerIndex: 0, tick: 0, source: 'keyboard', actions: { go: true } });
    input({ ...gamepad, playerIndex: 1, actions: { move: { x: -1, y: 0 } } });
    runtime.clock.advance(17);
    expect(move.mock.calls).toEqual([[{ x: 1, y: 0 }], [{ x: -1, y: 0 }]]);
    expect(go.mock.calls).toEqual([[true]]);

    bridge.onMessage!(message('lifecycle.pause', {}));
    void runtime.host.textEntry!.open({ kind: 'initials', maxLength: 3 });
    runtime.clock.advance(17);
    expect(move).toHaveBeenCalledTimes(2);
    expect(go).toHaveBeenCalledTimes(1);

    bridge.onMessage!(message('lifecycle.resume', {}));
    input({ ...gamepad, cancelPending: true, actions: { move: { x: 0, y: 1 } } });
    input({ ...gamepad, playerIndex: 1, actions: { move: { x: 0, y: -1 } } });
    input({ playerIndex: 1, tick: 0, source: 'network', actions: { remote: true } });
    runtime.clock.advance(17);
    expect(move.mock.calls).toEqual([[{ x: 1, y: 0 }], [{ x: -1, y: 0 }], [{ x: 0, y: 0 }], [{ x: 0, y: 0 }]]);
    expect(go.mock.calls).toEqual([[true], [false]]);
    expect(remote).toHaveBeenCalledExactlyOnceWith(true);
    const frames = step.mock.lastCall![1];
    const local = frames.filter(({ playerIndex }) => playerIndex === 0);
    expect(local).toHaveLength(merged ? 1 : 2);
    expect(Object.assign({}, ...local.map(({ actions }) => actions))).toEqual({ move: { x: 0, y: 0 }, go: false });
    expect(frames).toContainEqual(
      expect.objectContaining({
        playerIndex: 1,
        source: 'network',
        actions: expect.objectContaining({ remote: true }),
      }),
    );
    expect(frames).toContainEqual(
      expect.objectContaining({ playerIndex: 1, actions: expect.objectContaining({ move: { x: 0, y: 0 } }) }),
    );

    runtime.clock.advance(17);
    expect(move).toHaveBeenCalledTimes(4);
    expect(go).toHaveBeenCalledTimes(2);
  } finally {
    runtime.dispose();
  }
});

it('does not advertise live text entry to a game booting for replay', async () => {
  const url = location.href;
  window.history.replaceState({}, '', '?replay=1&replayMode=1');
  try {
    const { module } = createCounterGame();
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    bridge.onMessage!(
      message('hello', { protocol: 1, capabilities: ['host.textEntry'], mode: 'play', build: 'draft', playerIndex: 0 }),
    );
    const runtime = await pending;
    try {
      expect(runtime.host.textEntry).toBeUndefined();
      expect(runtime.host.capabilities.has('host.textEntry')).toBe(false);
    } finally {
      runtime.dispose();
    }
  } finally {
    window.history.replaceState({}, '', url);
  }
});
