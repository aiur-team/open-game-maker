import type { Envelope, HostToGame } from '@ogm/contracts/bridge';
import type { Bridge, BridgeStats, HostBridgeOptions as TransportOptions } from '@ogm/iframe-bridge';
import { vi, type Mock } from 'vitest';

import { HostBridge, type HostBridgeOptions } from './bridge.js';
import { liveEditReply } from './bridge.live-edit.fixture.js';

/** The cell the game answers `editor.project` with. */
export const outline = [
  { x: 0.2, y: 0.7 },
  { x: 0.3, y: 0.7 },
  { x: 0.3, y: 0.8 },
  { x: 0.2, y: 0.8 },
];

export const hello: Extract<HostToGame, { t: 'hello' }>['payload'] = {
  protocol: 1,
  capabilities: [],
  mode: 'play',
  build: 'draft',
  playerIndex: 0,
};

export function ready(id = 'ready-1', portable?: unknown): Envelope<'ready', unknown> {
  return {
    v: 1,
    id,
    t: 'ready',
    payload: {
      protocol: 1,
      manifest: {
        id: 'host-test',
        sdk: '^1.0.0',
        title: 'Host Test',
        inputs: { actions: { move: 'stick', jump: 'button' } },
        presentation: { orientation: 'landscape', minLogical: { w: 640, h: 360 }, fit: 'responsive' },
        view: 'iso',
        dimension: '3d',
        capabilities: [],
        palette: { categories: [], items: [] },
        tools: [],
        gizmos: {},
        saves: false,
        overrides: { aliases: {}, retired: [] },
        ...(portable === undefined ? {} : { portable }),
      },
      marks: [['boot', 1]],
    },
  };
}

async function reply<R>(
  message: Envelope<string, unknown>,
  timeout: number | undefined,
  {
    requests,
    requestTimeouts,
    captureUnavailable,
    captureResponse,
    restoreResponse,
  }: {
    requests: Envelope<string, unknown>[];
    requestTimeouts: (number | undefined)[];
    captureUnavailable: boolean;
    captureResponse: unknown;
    restoreResponse: unknown;
  },
): Promise<R> {
  requests.push(message);
  requestTimeouts.push(timeout);
  const live = liveEditReply(message, captureResponse);
  if (live) return live as R;
  if (message.t === 'capture.still' && captureUnavailable) throw new Error('capture unavailable');
  if (message.t === 'capture.still' && captureResponse !== undefined)
    return { ...(captureResponse as object), replyTo: message.id } as R;
  if (message.t === 'save.capture')
    return (
      captureResponse === undefined
        ? {
            v: 1,
            id: 'snapshot-1',
            replyTo: message.id,
            t: 'save.captured',
            payload: { save: { saveSchemaVersion: 2, data: { room: 4 } } },
          }
        : { ...(captureResponse as object), replyTo: message.id }
    ) as R;
  if (message.t === 'lifecycle.suspend')
    return (captureResponse ?? {
      v: 1,
      id: 'suspend-1',
      t: 'lifecycle.suspend.ack',
      payload: {},
      replyTo: message.id,
    }) as R;
  if (message.t === 'report.capture')
    return {
      v: 1,
      id: 'capture-1',
      replyTo: message.id,
      t: 'report.captured',
      payload: { screenshot: 'data:image/webp;base64,UklGRg==' },
    } as R;
  if (message.t === 'editor.scene.load')
    return {
      v: 1,
      id: 'scene-loaded',
      t: 'editor.scene.loaded',
      payload: { ok: true },
      replyTo: message.id,
    } as R;
  return (
    message.t === 'capture.still'
      ? {
          v: 1,
          id: 'capture-1',
          replyTo: message.id,
          t: 'capture.frame',
          payload: { image: 'data:image/webp;base64,YWJj', capturedAt: 1_000 },
        }
      : message.t === 'save.restore'
        ? restoreResponse === undefined
          ? { v: 1, id: 'restored-1', replyTo: message.id, t: 'save.restored', payload: { save: message.payload } }
          : { ...(restoreResponse as object), replyTo: message.id }
        : message.t === 'editor.project'
          ? {
              v: 1,
              id: 'projected-1',
              replyTo: message.id,
              t: 'editor.projected',
              payload: { position: [2, 0, -1], outline },
            }
          : message.t === 'editor.pick'
            ? {
                v: 1,
                id: 'picked-1',
                replyTo: message.id,
                t: 'editor.picked',
                payload: { targets: [{ kind: 'entity', id: 'tree' }] },
              }
            : {
                v: 1,
                id: 'result-1',
                replyTo: message.id,
                t: 'test.result',
                payload: { ok: true, value: { rendered: true } },
              }
  ) as R;
}

type BridgeHarness = {
  bridge: HostBridge;
  close: Mock;
  inbound: (value: unknown) => void;
  validator: TransportOptions['validate'];
  sentHello: TransportOptions['hello'];
  sent: Envelope<string, unknown>[];
  requests: Envelope<string, unknown>[];
  requestTimeouts: (number | undefined)[];
  stats: BridgeStats;
};

export function harness(
  role: () => 'owner' | 'editor' | 'player' | 'watcher',
  options: Partial<
    Pick<
      HostBridgeOptions,
      | 'authenticatedBoot'
      | 'monitorIntervalMs'
      | 'now'
      | 'onFatal'
      | 'onSceneStartupProgress'
      | 'onTextEntry'
      | 'ownedData'
      | 'readyTimeoutMs'
    >
  > = {},
  captureUnavailable = false,
  captureResponse?: unknown,
  restoreResponse?: unknown,
): BridgeHarness {
  let inbound!: TransportOptions['onMessage'];
  let validator!: TransportOptions['validate'];
  let sentHello!: TransportOptions['hello'];
  const sent: Envelope<string, unknown>[] = [];
  const requests: Envelope<string, unknown>[] = [];
  const requestTimeouts: (number | undefined)[] = [];
  const stats: BridgeStats = { dropped: { tooLarge: 0, rateLimited: 0, invalid: 0 }, sent: 0, received: 0 };
  const close = vi.fn();
  const transport: Bridge = {
    ready: Promise.resolve(),
    send: (message) => {
      sent.push(message);
      stats.sent += 1;
    },
    request: <R>(message: Envelope<string, unknown>, timeout?: number) =>
      reply<R>(message, timeout, { requests, requestTimeouts, captureUnavailable, captureResponse, restoreResponse }),
    close,
    stats: () => stats,
  };
  const bridge = new HostBridge({
    iframe: document.createElement('iframe'),
    origin: 'https://games.test',
    hello,
    role,
    monitorIntervalMs: 0,
    ...options,
    transportFactory: (_iframe, options) => {
      inbound = options.onMessage;
      validator = options.validate;
      sentHello = options.hello;
      return transport;
    },
  });
  return {
    bridge,
    close,
    inbound: (value: unknown) => inbound(value as Envelope<string, unknown>),
    validator,
    sentHello,
    sent,
    requests,
    requestTimeouts,
    stats,
  };
}
