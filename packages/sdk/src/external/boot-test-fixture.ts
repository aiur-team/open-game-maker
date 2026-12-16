import type { ActionValue, Envelope, GameManifest, HostToGame } from '@ogm/contracts';
import { afterEach, beforeEach, expect, vi, type Mock } from 'vitest';

import { bootExternalGame, type ExternalGameAdapter } from './index.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const bridge: {
  onMessage: ((message: Envelope<string, unknown>) => void) | undefined;
  send: Mock;
  close: Mock;
} = vi.hoisted(() => ({
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
  close: vi.fn(),
}));

export { bridge };

vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.onMessage = options.onMessage;
    return {
      ready: Promise.resolve(),
      send: bridge.send,
      close: bridge.close,
      request: vi.fn(),
      stats: () => ({ dropped: { tooLarge: 0, rateLimited: 0, invalid: 0 }, sent: 0, received: 0 }),
    };
  }),
}));

let nextId = 0;
export function message<T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) {
  bridge.onMessage!({ v: 1, id: `host-${++nextId}`, t, payload });
}

export function adapter(): {
  engine: ExternalGameAdapter;
  action: Mock<(value: ActionValue, player: number) => void>;
  start: Mock<(value: ActionValue, player: number) => void>;
  restoreNative: Mock;
} {
  const restoreNative = vi.fn();
  const action = vi.fn<(value: ActionValue, player: number) => void>();
  const start = vi.fn<(value: ActionValue, player: number) => void>();
  const engine: ExternalGameAdapter = {
    start: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    dispose: vi.fn(),
    input: {
      disableNativeReaders: vi.fn(() => restoreNative),
      bindings: { go: action, start },
      release: vi.fn(),
      pauseAction: 'start',
    },
  };
  return { engine, action, start, restoreNative };
}

export function manifest() {
  return {
    ...createCounterGame().module.manifest,
    inputs: { actions: { go: 'button' as const, start: 'button' as const } },
    saves: false,
  };
}

export async function launch(
  engine: ExternalGameAdapter,
  startupHold = false,
  declared: GameManifest = manifest(),
  canvas?: HTMLCanvasElement,
  capabilities: string[] = ['host.pause', 'host.menuResume', 'host.externalGamepadMappings'],
  playerIndex = 0,
  standalonePreview = false,
) {
  const pending = bootExternalGame({
    manifest: declared,
    adapter: engine,
    build: 'test',
    ...(standalonePreview ? {} : { hostOrigin: 'https://app.test' }),
    canvas,
  });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  message('hello', {
    protocol: 1,
    capabilities,
    mode: 'edit',
    build: 'test',
    playerIndex,
    ...(startupHold ? { startupHold: true } : {}),
  });
  return pending;
}

beforeEach(() => {
  bridge.onMessage = undefined;
  bridge.send.mockClear();
  bridge.close.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
