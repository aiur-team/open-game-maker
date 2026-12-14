// @vitest-environment jsdom
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads';
import { assertOwnedDataSaveIsolation, mountOwnedData, receiveOwnedData } from '@gm/sdk/owned-data';
import { OWNED_DATA_REQUEST, type OwnedDataFile } from '@ogm/contracts/owned-data';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGameFrame, type GameFrame, type GameFrameOptions } from './frame.js';
import type { OwnedDataFrameLaunch } from './owned-data.js';

const grant = 'a'.repeat(43);
const adapterIntegrity = `sha256-${'a'.repeat(43)}=`;
const appOrigin = 'https://app.test';
const gamesOrigin = 'https://games.test';
const assetBase = `${gamesOrigin}/d/game/build/${grant}/`;
const fakeFile = () => new NodeFile(['synthetic marker'], 'private filename') as Blob;
const frames: GameFrame[] = [];

function launch(
  overrides: Partial<Omit<GameFrameOptions, 'gamesOrigin' | 'offlineDocument'>> = {},
  offlineDocument?: GameFrameOptions['offlineDocument'],
) {
  const container = document.createElement('div');
  document.body.append(container);
  const getFiles = vi.fn<OwnedDataFrameLaunch['getFiles']>(async () => [{ path: 'Data/ch.dat', blob: fakeFile() }]);
  let current = true;
  const options: GameFrameOptions = {
    container,
    appOrigin,
    ...(offlineDocument ? { offlineDocument } : { gamesOrigin }),
    gameId: 'game',
    buildId: 'build',
    draftGrant: grant,
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    capabilities: [],
    role: () => 'owner',
    ownedData: {
      approval: { gameId: 'game', buildId: 'build', packId: 'rct2', adapterIntegrity },
      isCurrent: () => current,
      getFiles,
    },
    ...overrides,
  };
  const frame = createGameFrame(options);
  frames.push(frame);
  const script = new DOMParser().parseFromString(frame.iframe.srcdoc, 'text/html').querySelector('script')!;
  return { frame, script, getFiles, revoke: () => (current = false) };
}

function readData(frame: GameFrame, script: HTMLScriptElement) {
  const parent = window;
  const childEvents = new EventTarget();
  const sender = frame.iframe.contentWindow;
  const request = vi.fn((data: unknown, target: string, ports: MessagePort[]) => {
    expect(target).toBe(appOrigin);
    parent.dispatchEvent(new MessageEvent('message', { data, ports, origin: 'null', source: sender }));
  });
  vi.stubGlobal('MessageChannel', NodeMessageChannel);
  vi.stubGlobal('Blob', NodeBlob);
  vi.spyOn(document, 'currentScript', 'get').mockReturnValue(script);
  vi.stubGlobal('window', {
    parent: { postMessage: request },
    addEventListener: childEvents.addEventListener.bind(childEvents),
    removeEventListener: childEvents.removeEventListener.bind(childEvents),
  });
  const result = receiveOwnedData(1024);
  vi.stubGlobal('window', parent);
  return { request, result, pagehide: () => childEvents.dispatchEvent(new Event('pagehide')) };
}

function pendingPack() {
  let resolve!: (files: OwnedDataFile[]) => void;
  const promise = new Promise<OwnedDataFile[]>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const frame of frames.splice(0)) frame.dispose();
  document.body.replaceChildren();
});

describe('approved owned-data frames', () => {
  it('pins the single adapter in an opaque document and gives its port a read-only synthetic pack', async () => {
    const { frame, getFiles, script } = launch();
    expect(frame.iframe.hasAttribute('src')).toBe(false);
    expect(frame.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');
    expect(frame.iframe.srcdoc).toContain(`script-src '${adapterIntegrity}' 'wasm-unsafe-eval'`);
    expect(script.src).toBe(`${assetBase}ogm-owned-data-adapter.js`);
    expect(script.getAttribute('integrity')).toBe(adapterIntegrity);
    expect(script.crossOrigin).toBe('anonymous');
    const framePost = vi.spyOn(frame.iframe.contentWindow!, 'postMessage');
    const { request, result } = readData(frame, script);
    const { files, ...metadata } = await result;
    expect(getFiles).toHaveBeenCalledExactlyOnceWith('rct2', expect.any(AbortSignal));
    expect(request).toHaveBeenCalledOnce();
    expect(framePost).not.toHaveBeenCalled();
    expect(script.dataset.ogmOwnedDataChallenge).toBeUndefined();
    expect(metadata).toEqual({ assetBase, hostOrigin: appOrigin });
    expect(files).toEqual([{ path: 'Data/ch.dat', blob: expect.any(NodeBlob) }]);
    expect((files[0]!.blob as File).name).toBeUndefined();
    expect(await frame.captureStill(0)).toBeUndefined();
    expect(await frame.captureReport()).toBeUndefined();

    vi.stubGlobal('document', undefined);
    vi.stubGlobal('FileReaderSync', function FileReaderSync() {});
    const workerFs = {};
    const saveFs = {};
    const mount = vi.fn();
    const fs = {
      mkdir: vi.fn(),
      lookupPath: (path: string) => ({ path, node: { mount: { type: path === '/RCT' ? workerFs : saveFs } } }),
      mount,
      unmount: vi.fn(),
      rmdir: vi.fn(),
    };
    const mountOptions = { workerFs, mount: '/RCT', files, maxBytes: 1024, savePaths: ['/persistent'] };
    const unmount = mountOwnedData(fs, mountOptions);
    assertOwnedDataSaveIsolation(fs, mountOptions);
    expect(mount).toHaveBeenCalledExactlyOnceWith(
      workerFs,
      { blobs: [{ name: 'Data/ch.dat', data: files[0]!.blob }] },
      '/RCT',
    );
    expect(await files[0]!.blob.text()).toBe('synthetic marker');
    unmount();
  });

  it('requires the exact reviewed archived build and a private player grant', () => {
    for (const overrides of [
      { gameId: 'other' },
      { buildId: 'replacement' },
      { authenticatedAssets: true },
      { preview: true },
      { live: true },
      { mode: 'edit' as const },
      { build: 'draft' as const },
      { build: 'test' as const },
      { replay: { seed: 0 } },
      { gateEntryAudio: true },
      { params: { scenario: 'test' } },
      { draftGrant: undefined },
    ])
      expect(() => launch(overrides)).toThrow(expect.objectContaining({ code: 'owned-data-build' }));
  });

  it('rejects a private data grant for an offline document before rendering it', () => {
    const offlineDocument = vi.fn(() => '<html></html>');
    expect(() => launch({}, offlineDocument)).toThrow(expect.objectContaining({ code: 'owned-data-build' }));
    expect(offlineDocument).not.toHaveBeenCalled();
  });

  it('does not expose unstructured events, game faults, or room messages to the play surface', () => {
    const onEvent = vi.fn();
    const onFault = vi.fn();
    const { frame } = launch({ onEvent, onFault });
    const bridge = frame.bridge as unknown as { receive(message: unknown): void };
    const handler = vi.fn();
    const bridgeHandler = vi.fn();
    frame.on('event', handler);
    frame.on('fault', handler);
    frame.on('net.ready', handler);
    frame.bridge.on('event', bridgeHandler);
    frame.bridge.on('fault', bridgeHandler);
    frame.bridge.on('net.ready', bridgeHandler);

    bridge.receive({ v: 1, id: 'event', t: 'event', payload: { kind: 'analytics', payload: 'synthetic detail' } });
    bridge.receive({ v: 1, id: 'fault', t: 'fault', payload: { kind: 'error', message: 'synthetic detail' } });
    bridge.receive({ v: 1, id: 'net', t: 'net.ready', payload: { ready: true } });
    expect(handler).not.toHaveBeenCalled();
    expect(bridgeHandler).not.toHaveBeenCalled();
    expect(onEvent).not.toHaveBeenCalled();
    expect(onFault).not.toHaveBeenCalled();
  });

  it('uses a generic error for the play surface instead of forwarding bridge details', () => {
    const onError = vi.fn();
    const { frame } = launch({ role: () => 'player', onError });
    expect(frame.bridge.send('mode.set', { mode: 'edit' })).toBe(false);
    expect(onError).toHaveBeenCalledWith({
      code: 'owned-data-frame',
      message: 'The game could not communicate with the app.',
    });
  });

  it('replaces game error details across callbacks and subscriptions', () => {
    const onError = vi.fn();
    const { frame } = launch({ onError });
    const bridgeOnError = vi.fn();
    const frameError = vi.fn();
    const bridgeError = vi.fn();
    frame.bridge.onError(bridgeOnError);
    frame.on('error', frameError);
    frame.bridge.on('error', bridgeError);
    (frame.bridge as unknown as { receive(message: unknown): void }).receive({
      v: 1,
      id: 'game-error',
      t: 'error',
      payload: { code: 'synthetic-code', message: 'synthetic error detail' },
    });
    for (const listener of [onError, bridgeOnError, frameError, bridgeError]) {
      expect(listener).toHaveBeenCalledExactlyOnceWith({
        code: 'owned-data-frame',
        message: 'The game could not communicate with the app.',
      });
    }
  });

  it('ignores a same-window request from a replacement document or a different origin or window', () => {
    const { frame, getFiles, script } = launch();
    const challenge = script.dataset.ogmOwnedDataChallenge;
    const candidate = () => ({ type: OWNED_DATA_REQUEST, challenge });
    const source = frame.iframe.contentWindow;
    const ports = new NodeMessageChannel();
    const request = { source, origin: 'null', ports: [ports.port1 as unknown as MessagePort], data: candidate() };
    for (const attempt of [
      { ...request, data: { ...candidate(), challenge: 'replacement-document' } },
      { ...request, origin: gamesOrigin },
      { ...request, source: window },
      { ...request, ports: [] },
    ])
      window.dispatchEvent(new MessageEvent('message', attempt));
    expect(getFiles).not.toHaveBeenCalled();
    ports.port1.close();
    ports.port2.close();
  });

  it('refuses to release a pack if the account or grant changes during a local read', async () => {
    const { frame, getFiles, revoke, script } = launch();
    const pending = pendingPack();
    getFiles.mockReturnValueOnce(pending.promise);
    const { result } = readData(frame, script);
    expect(getFiles).toHaveBeenCalledOnce();
    revoke();
    pending.resolve([{ path: 'Data/ch.dat', blob: fakeFile() }]);
    await expect(result).rejects.toThrow('Player-owned game data is unavailable');
  });

  it('aborts an in-flight pack read if the frame navigates or is disposed', async () => {
    const { frame, getFiles, script } = launch();
    const pending = pendingPack();
    getFiles.mockReturnValueOnce(pending.promise);
    const { pagehide, result } = readData(frame, script);
    const signal = getFiles.mock.calls[0]?.[1];
    frame.iframe.dispatchEvent(new Event('load'));
    frame.iframe.dispatchEvent(new Event('load'));
    expect(signal?.aborted).toBe(true);
    expect(frame.iframe.isConnected).toBe(false);
    pagehide();
    pending.resolve([{ path: 'Data/ch.dat', blob: fakeFile() }]);
    await expect(result).rejects.toThrow('Player-owned game data is unavailable');
  });
});
