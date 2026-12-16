import { envelope, gameManifestSchema, gameToHostSchema, type Envelope } from '@ogm/contracts';
import { openHostBridge } from '@ogm/iframe-bridge';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bootExternalGame } from '../external/index.js';
import { bridgeWindows } from '../external/boot-integration-fixture.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import { openRCT2V1Adapter, type OpenRCT2V1Port } from './adapter.js';
import { createOpenRCT2ExternalAdapter } from './external.js';
import { createOpenRCT2WorkerPort } from './worker-port.js';
import { connectOpenRCT2Worker } from './worker-protocol.js';

const incoming = z.union([
  envelope('hello', z.looseObject({ protocol: z.number().int().min(1), manifest: gameManifestSchema })),
  gameToHostSchema,
]);

function workerFixture(native: OpenRCT2V1Port) {
  const channel = new MessageChannel();
  const canvasChannel = new MessageChannel();
  let transferredCanvas: MessagePort | undefined;
  const disconnect = connectOpenRCT2Worker(channel.port1, (canvas) => {
    transferredCanvas = canvas as unknown as MessagePort;
    return native;
  });
  const terminate = vi.fn(() => channel.port2.close());
  const worker = {
    get onmessage() {
      return channel.port2.onmessage;
    },
    set onmessage(value) {
      channel.port2.onmessage = value;
    },
    get onmessageerror() {
      return channel.port2.onmessageerror;
    },
    set onmessageerror(value) {
      channel.port2.onmessageerror = value;
    },
    onerror: null,
    postMessage: (message: unknown, transfer?: Transferable[]) => channel.port2.postMessage(message, transfer ?? []),
    terminate,
  } as unknown as Worker;
  return {
    worker,
    terminate,
    canvas: canvasChannel.port1 as unknown as OffscreenCanvas,
    close() {
      disconnect();
      channel.port1.close();
      channel.port2.close();
      canvasChannel.port2.close();
      transferredCanvas?.close();
    },
  };
}

it('connects the host bridge to the OpenRCT2 worker and suppresses saves', async () => {
  const { hostDom, gameDom, hostWindow, gameWindow } = bridgeWindows();
  const native = {
    start: vi.fn<OpenRCT2V1Port['start']>().mockResolvedValue(undefined),
    setPaused: vi.fn(),
    setVolume: vi.fn(),
    dispatchInput: vi.fn(),
    dispose: vi.fn(),
  };
  const worker = workerFixture(native);
  const config = {
    sourceRevision: 'a'.repeat(40),
    files: [{ path: 'Data/g1.dat', blob: new Blob(['synthetic']) }],
    port: createOpenRCT2WorkerPort({
      createWorker: () => worker.worker,
      canvas: worker.canvas,
    }),
  };
  const manifest = openRCT2V1Adapter.configureManifest(createCounterGame().module.manifest, config);
  const messages: Envelope<string, unknown>[] = [];
  vi.stubGlobal('window', hostWindow);
  const host = openHostBridge({ contentWindow: gameWindow } as unknown as HTMLIFrameElement, {
    gameOrigin: 'https://games.test',
    validate: (raw) => {
      const parsed = incoming.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },
    onMessage: (message) => messages.push(message),
    hello: {
      v: 1,
      id: 'host-hello',
      t: 'hello',
      payload: { protocol: 1, capabilities: ['host.pause'], mode: 'edit', build: 'test', playerIndex: 0 },
    },
  });
  vi.stubGlobal('window', gameWindow);
  vi.stubGlobal('Event', gameWindow.Event);
  vi.stubGlobal('CustomEvent', gameWindow.CustomEvent);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    getExtension: () => null,
  } as unknown as CanvasRenderingContext2D);
  let runtime: Awaited<ReturnType<typeof bootExternalGame>> | undefined;
  try {
    runtime = await bootExternalGame({
      manifest,
      build: 'test',
      hostOrigin: 'https://app.test',
      adapter: createOpenRCT2ExternalAdapter(config, manifest),
    });
    await host.ready;
    await vi.waitFor(() => expect(native.start).toHaveBeenCalledOnce());
    expect(manifest.saves).toBe(false);
    expect(messages.some(({ t }) => t === 'load.frame')).toBe(false);
    native.start.mock.calls[0]![0].firstFrame();
    await vi.waitFor(() => expect(messages.filter(({ t }) => t === 'load.frame')).toHaveLength(1));

    host.send({
      v: 1,
      id: 'input',
      t: 'input.frame',
      payload: { playerIndex: 0, tick: 0, source: 'gamepad', actions: { go: true } },
    });
    await host.request({ v: 1, id: 'step', t: 'test.advanceTime', payload: { ms: 20 } });
    await vi.waitFor(() =>
      expect(native.dispatchInput).toHaveBeenCalledWith(expect.objectContaining({ actions: { go: true } })),
    );
    host.send({ v: 1, id: 'pause', t: 'lifecycle.pause', payload: {} });
    await vi.waitFor(() => expect(native.setPaused).toHaveBeenLastCalledWith(true));
    host.send({ v: 1, id: 'resume', t: 'lifecycle.resume', payload: {} });
    await vi.waitFor(() => expect(native.setPaused).toHaveBeenLastCalledWith(false));
    runtime.dispose();
    runtime = undefined;
    await vi.waitFor(() => expect(native.dispose).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(worker.terminate).toHaveBeenCalledOnce());
  } finally {
    runtime?.dispose();
    host.close();
    worker.close();
    hostDom.window.close();
    gameDom.window.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
  expect(native.dispose).toHaveBeenCalledOnce();
});
