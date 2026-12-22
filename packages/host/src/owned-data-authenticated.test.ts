import { Blob as NodeBlob } from 'node:buffer';
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads';
import { OWNED_DATA_REQUEST } from '@ogm/contracts/owned-data';
import { afterEach, expect, it, vi } from 'vitest';

import * as assetFrame from './asset-frame.js';
import type { Opening } from './asset-opening.js';
import { createGameFrame, type GameFrame, type GameFrameOptions } from './frame.js';

const frames: GameFrame[] = [];
const pin = `sha256-${'a'.repeat(43)}=`;

afterEach(() => {
  for (const frame of frames.splice(0)) frame.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('allows the authenticated bootstrap to finish within the host startup deadline', async () => {
  vi.useFakeTimers();
  let progress: ((opening: Opening) => void) | undefined;
  vi.spyOn(assetFrame, 'bindAssetFrame').mockImplementation((_iframe, _game, _build, options) => {
    progress = options?.onProgress;
    return {
      proof: 'b'.repeat(32),
      ready: Promise.resolve(true),
      connected: Promise.resolve(true),
      arm: vi.fn(),
      dispose: vi.fn(),
    };
  });
  const container = document.createElement('div');
  document.body.append(container);
  const getFiles = vi.fn(async () => []);
  const onFatal = vi.fn();
  const frame = createGameFrame({
    container,
    appOrigin: 'https://app.example.test',
    gamesOrigin: 'https://games.example.test',
    gameId: 'game',
    buildId: 'build',
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    capabilities: [],
    role: () => 'player',
    authenticatedAssets: true,
    onFatal,
    ownedData: {
      approval: { gameId: 'game', buildId: 'build', packId: 'rct2', adapterIntegrity: pin },
      isCurrent: () => true,
      getFiles,
    },
  });
  frames.push(frame);
  await Promise.resolve();
  const match = /const config = (\{[^;]+\});/u.exec(frame.iframe.srcdoc);
  const { challenge } = JSON.parse(match![1]!) as { challenge: string };
  for (let elapsed = 0; elapsed < 140_000; elapsed += 20_000) {
    vi.advanceTimersByTime(20_000);
    progress?.({ runtime: true, loaded: 0, total: 0 });
  }
  vi.advanceTimersByTime(11_000);
  expect(onFatal).not.toHaveBeenCalled();
  const channel = new NodeMessageChannel();
  window.dispatchEvent(
    new MessageEvent('message', {
      origin: 'null',
      source: frame.iframe.contentWindow,
      data: { type: OWNED_DATA_REQUEST, challenge },
      ports: [channel.port1 as unknown as MessagePort],
    }),
  );
  expect(getFiles).toHaveBeenCalledOnce();
  await Promise.resolve();
  channel.port2.close();
});

it('aborts a stalled private data read when the receiving adapter times out', async () => {
  vi.useFakeTimers();
  vi.spyOn(assetFrame, 'bindAssetFrame').mockReturnValue({
    proof: 'b'.repeat(32),
    ready: Promise.resolve(true),
    connected: Promise.resolve(true),
    arm: vi.fn(),
    dispose: vi.fn(),
  });
  const container = document.createElement('div');
  document.body.append(container);
  const onError = vi.fn();
  let readSignal: AbortSignal | undefined;
  const frame = createGameFrame({
    container,
    appOrigin: 'https://app.example.test',
    gamesOrigin: 'https://games.example.test',
    gameId: 'game',
    buildId: 'build',
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    capabilities: [],
    role: () => 'player',
    authenticatedAssets: true,
    onError,
    ownedData: {
      approval: { gameId: 'game', buildId: 'build', packId: 'rct2', adapterIntegrity: pin },
      isCurrent: () => true,
      getFiles: (_packId, signal) => {
        readSignal = signal;
        return new Promise(() => undefined);
      },
    },
  });
  frames.push(frame);
  await Promise.resolve();
  const match = /const config = (\{[^;]+\});/u.exec(frame.iframe.srcdoc);
  const { challenge } = JSON.parse(match![1]!) as { challenge: string };
  const channel = new NodeMessageChannel();
  window.dispatchEvent(
    new MessageEvent('message', {
      origin: 'null',
      source: frame.iframe.contentWindow,
      data: { type: OWNED_DATA_REQUEST, challenge },
      ports: [channel.port1 as unknown as MessagePort],
    }),
  );
  expect(readSignal?.aborted).toBe(false);
  vi.advanceTimersByTime(30_000);
  expect(readSignal?.aborted).toBe(true);
  expect(onError).toHaveBeenCalledWith({ code: 'owned-data-frame', message: 'The game could not start.' });
  expect(frame.iframe.isConnected).toBe(false);
  channel.port2.close();
});

it('binds a private pack to the authenticated frame and rechecks the session before delivery', async () => {
  const navigate = vi.spyOn(assetFrame, 'bindAssetFrame').mockReturnValue({
    proof: 'b'.repeat(32),
    ready: Promise.resolve(true),
    connected: Promise.resolve(true),
    arm: vi.fn(),
    dispose: vi.fn(),
  });
  let resolveFiles!: (files: { path: string; blob: Blob }[]) => void;
  const getFiles = vi.fn(() => new Promise<{ path: string; blob: Blob }[]>((resolve) => (resolveFiles = resolve)));
  let current = true;
  const onError = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const options: GameFrameOptions = {
    container,
    appOrigin: 'https://app.example.test',
    gamesOrigin: 'https://games.example.test',
    gameId: 'game',
    buildId: 'build',
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    capabilities: [],
    role: () => 'player',
    authenticatedAssets: true,
    onError,
    ownedData: {
      approval: { gameId: 'game', buildId: 'build', packId: 'rct2', adapterIntegrity: pin },
      isCurrent: () => current,
      getFiles,
    },
  };
  const frame = createGameFrame(options);
  frames.push(frame);
  for (const overrides of [
    { gameId: 'other' },
    { buildId: 'other' },
    { preview: true },
    { live: true },
    { snapshotId: 'snapshot' },
    { mode: 'edit' as const },
    { build: 'draft' as const },
    { draftGrant: 'a'.repeat(43) },
    { authenticatedAssets: 'true' as unknown as boolean },
    { wasmThreads: true },
    { params: { scenario: 'demo' } },
  ]) {
    expect(() => createGameFrame({ ...options, ...overrides })).toThrow('owned-data-build');
  }
  expect(navigate).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(frame.iframe.srcdoc).toContain('const config = '));
  const match = /const config = (\{[^;]+\});/u.exec(frame.iframe.srcdoc);
  const navigation = JSON.parse(match![1]!) as { challenge: string; adapterIntegrity: string };
  expect(navigation).toMatchObject({ challenge: expect.stringMatching(/^[a-f0-9]{32}$/u), adapterIntegrity: pin });
  expect(frame.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');

  const channel = new NodeMessageChannel();
  const reply = vi.fn();
  channel.port2.on('message', reply);
  window.dispatchEvent(
    new MessageEvent('message', {
      origin: 'null',
      source: frame.iframe.contentWindow,
      data: { type: OWNED_DATA_REQUEST, challenge: navigation.challenge },
      ports: [channel.port1 as unknown as MessagePort],
    }),
  );
  expect(getFiles).toHaveBeenCalledOnce();
  current = false;
  resolveFiles([{ path: 'Data/g1.dat', blob: new NodeBlob(['synthetic']) as Blob }]);
  await vi.waitFor(() =>
    expect(onError).toHaveBeenCalledWith({ code: 'owned-data-frame', message: 'The game could not start.' }),
  );
  expect(reply).not.toHaveBeenCalled();
  expect(frame.iframe.isConnected).toBe(false);
  channel.port2.close();
});
