import { afterEach, describe, expect, it, vi } from 'vitest';

import { HostBridge } from './bridge.js';
import { createGameFrame, HostError } from './frame.js';
import * as assetNavigate from './asset-navigate.js';
import * as audioOutput from './audio-output.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('createGameFrame', () => {
  it.each([true, false])('scopes the iframe isolation opt-in to threaded launches (%s)', (wasmThreads) => {
    const frame = createGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'b1',
      draftGrant: 'secret',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      params: { wasmThreads: '1' },
      wasmThreads,
      role: () => 'owner',
    });
    try {
      expect(frame.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');
      expect(frame.iframe.getAttribute('allow')?.includes('cross-origin-isolated *')).toBe(wasmThreads);
      expect(new URL(frame.iframe.src).searchParams.get('wasmThreads')).toBe(wasmThreads ? '1' : null);
    } finally {
      frame.dispose();
    }
  });

  it('removes the game frame on an unsupported runtime failure', () => {
    const container = document.createElement('div');
    const onError = vi.fn();
    const onFatal = vi.fn();
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'published',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'player',
      onError,
      onFatal,
    });
    expect(container.querySelector('iframe')).not.toBeNull();
    (frame.bridge as unknown as { receive(message: unknown): void }).receive({
      v: 1,
      id: 'optional-command',
      t: 'error',
      payload: { code: 'unsupported', message: 'camera mode' },
    });
    expect(onError).toHaveBeenCalledWith({ code: 'unsupported', message: 'camera mode' });
    expect(onFatal).not.toHaveBeenCalled();
    expect(container.querySelector('iframe')).not.toBeNull();
    (frame.bridge as unknown as { receive(message: unknown): void }).receive({
      v: 1,
      id: 'unsupported-runtime',
      t: 'error',
      payload: { code: 'runtime-unsupported', message: 'threads' },
    });
    expect(onError).toHaveBeenCalledWith({ code: 'runtime-unsupported', message: 'threads' });
    expect(onFatal).toHaveBeenCalledOnce();
    expect(onFatal).toHaveBeenCalledWith({ code: 'runtime-unsupported', message: 'threads' });
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('dismisses a startup text prompt when the game fails to boot', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const onError = vi.fn();
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'published',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'player',
      onError,
    });
    const bridge = frame.bridge as unknown as {
      receive(message: unknown): void;
      transport: { send(message: unknown): void };
    };
    vi.spyOn(bridge.transport, 'send').mockImplementation(() => undefined);
    try {
      bridge.receive({ v: 1, id: 'name', t: 'host.textEntry.open', payload: { kind: 'name', maxLength: 16 } });
      expect(container.querySelector('dialog[open]')).not.toBeNull();
      const failure = { code: 'boot_failed', message: 'could not mount' };
      bridge.receive({ v: 1, id: 'boot-error', t: 'error', payload: failure });
      expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
      expect(container.querySelector('dialog')).toBeNull();
      expect(container.querySelector('iframe')).toBeNull();
    } finally {
      frame.dispose();
    }
  });

  it('binds authenticated navigation before appending and never puts draft grants in its URL', async () => {
    let connected!: (value: boolean) => void;
    const promise = new Promise<boolean>((resolve) => (connected = resolve));
    const stop = vi.fn();
    const navigate = vi.spyOn(assetNavigate, 'navigateAssetFrame').mockImplementation((frame) => {
      expect(frame.isConnected).toBe(false);
      expect(frame.hasAttribute('src')).toBe(false);
      return { connected: promise, dispose: stop };
    });
    const container = document.createElement('div');
    document.body.append(container);
    const onError = vi.fn();
    const progress = vi.spyOn(HostBridge.prototype, 'noteAuthenticatedBootProgress');
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      draftGrant: 'secret-grant',
      authenticatedAssets: true,
      params: { scenario: 'slow', draftGrant: 'secret-grant', DraFtGrAnt: 'other-secret' },
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
      onError,
    });
    expect(frame.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');
    expect(frame.iframe.hasAttribute('src')).toBe(false);
    const config = navigate.mock.calls[0]![1];
    expect(config.params?.get('scenario')).toBe('slow');
    expect(config.params?.get('frameObserver')).toBe('2');
    expect(config.params?.toString()).not.toMatch(/draftgrant|secret/iu);
    config.onProgress?.();
    expect(progress).toHaveBeenCalledOnce();
    frame.iframe.dispatchEvent(new Event('load'));
    frame.iframe.dispatchEvent(new Event('load'));
    connected(true);
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    frame.iframe.dispatchEvent(new Event('load'));
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'frame-navigation' }));
    expect(stop).toHaveBeenCalledOnce();
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('reports bootstrap failure and disposes the authenticated navigation', async () => {
    let connected!: (value: boolean) => void;
    const stop = vi.fn();
    vi.spyOn(assetNavigate, 'navigateAssetFrame').mockReturnValue({
      connected: new Promise<boolean>((resolve) => (connected = resolve)),
      dispose: stop,
    });
    const onError = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      authenticatedAssets: true,
      build: 'published',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'player',
      onError,
    });
    connected(false);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'frame-bootstrap' })));
    expect(stop).toHaveBeenCalledOnce();
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('acknowledges only its own opaque frame once after reconnecting host audio', () => {
    vi.spyOn(assetNavigate, 'navigateAssetFrame').mockReturnValue({
      connected: new Promise<boolean>(() => undefined),
      dispose: vi.fn(),
    });
    const reconnect = vi.fn();
    vi.spyOn(audioOutput, 'hostAudioOutput').mockReturnValue({ reconnect, stop: vi.fn(), release: vi.fn() });
    const callbacks = vi.spyOn(HostBridge.prototype, 'on');
    const onLoad = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      authenticatedAssets: true,
      build: 'published',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'player',
      onLoad,
      audioOutput: { context: {} as AudioContext, destination: {} as AudioNode },
    });
    const post = vi.spyOn(frame.iframe.contentWindow!, 'postMessage');
    const data = { type: 'ogm.asset.classics-ready', challenge: 'a'.repeat(32) };
    const emit = (source: MessageEventSource | null, origin: string, payload: unknown = data) => {
      window.dispatchEvent(new MessageEvent('message', { data: payload, origin, source }));
    };
    emit(window, 'null');
    emit(frame.iframe.contentWindow, 'https://games.test');
    emit(frame.iframe.contentWindow, 'null', { ...data, challenge: 'invalid' });
    expect(reconnect).not.toHaveBeenCalled();
    emit(frame.iframe.contentWindow, 'null');
    emit(frame.iframe.contentWindow, 'null');
    expect(reconnect).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith({ type: 'ogm.asset.classics-ack', challenge: data.challenge }, '*');
    const onReady = callbacks.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
    onReady({ manifest: { inputs: { actions: {} } }, marks: [] });
    emit(frame.iframe.contentWindow, 'https://games.test', { type: 'ogm.frame.ready.v2' });
    expect(onLoad).not.toHaveBeenCalled();
    emit(frame.iframe.contentWindow, 'null', { type: 'ogm.frame.ready.v2' });
    expect(onLoad).toHaveBeenCalledWith({ t: 'load.frame', payload: {} });
    frame.dispose();
  });

  it.each([
    [{ preview: true }, 'missing preview ticket'],
    [{ live: true }, 'missing live ticket'],
  ] as const)('rejects an unsupported authenticated frame: %s', (extra, expected) => {
    const container = document.createElement('div');
    expect(() =>
      createGameFrame({
        container,
        gamesOrigin: 'https://games.test',
        appOrigin: 'https://app.test',
        gameId: 'g',
        buildId: 'b',
        authenticatedAssets: true,
        build: 'draft',
        mode: 'play',
        playerIndex: 0,
        capabilities: [],
        role: () => 'owner',
        ...extra,
      }),
    ).toThrow(expected);
    expect(container.childElementCount).toBe(0);
  });

  it('passes the immutable preview context to authenticated navigation', () => {
    const navigate = vi.spyOn(assetNavigate, 'navigateAssetFrame').mockReturnValue({
      connected: new Promise<boolean>(() => undefined),
      dispose: vi.fn(),
    });
    const frame = createGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'preview-12345678-1234-1234-1234-123456789abc',
      preview: true,
      previewTicket: '123',
      authenticatedAssets: true,
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
    });
    expect(navigate).toHaveBeenCalledWith(frame.iframe, expect.objectContaining({ previewTicket: '123' }));
    expect(frame.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');
    frame.dispose();
  });

  it('records the SDK applied tick instead of host elapsed time', async () => {
    let now = 1_000_000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const on = vi.spyOn(HostBridge.prototype, 'on');
    const request = vi.spyOn(HostBridge.prototype, 'request').mockResolvedValue({
      tick: 60,
      state: { score: 0 },
      rngState: { seed: 7, state: 11 },
    } as never);
    const container = document.createElement('div');
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'published',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'player',
      replay: { seed: 7 },
    });
    try {
      const ready = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
      ready({ manifest: { deterministic: true, inputs: { actions: { jump: 'button' } } }, marks: [] });
      await vi.waitFor(() => expect(request).toHaveBeenCalledWith('test.renderGameToText', {}));
      await Promise.resolve();
      (frame.bridge as unknown as { receive(message: unknown): void }).receive({
        v: 1,
        id: 'load-frame',
        t: 'load.frame',
        payload: {},
      });
      (container.querySelector('[aria-hidden]') as HTMLElement).hidden = false;

      const receive = (message: unknown) =>
        (frame.bridge as unknown as { receive(message: unknown): void }).receive(message);
      now += 120_000;
      const pointer = new MouseEvent('pointerdown', { bubbles: true });
      Object.defineProperty(pointer, 'pointerId', { value: 1 });
      container.querySelector('[data-action="jump"]')!.dispatchEvent(pointer);
      const capture = frame.captureReplay();
      let captureFinished = false;
      void capture.then(() => {
        captureFinished = true;
      });
      await Promise.resolve();
      expect(captureFinished).toBe(false);
      receive({
        v: 1,
        id: 'replay-input',
        t: 'replay.input',
        payload: {
          tick: 720,
          frame: { playerIndex: 0, tick: 720, source: 'touch', actions: { jump: true } },
          applied: true,
        },
      });
      const replay = await capture;

      expect(replay?.inputs[0]).toMatchObject({
        tick: 720,
        frame: { tick: 720, actions: { jump: true } },
      });
    } finally {
      frame.dispose();
      nowSpy.mockRestore();
      on.mockRestore();
      request.mockRestore();
    }
  });

  it('passes the opted-in replay seed to the game and exposes capture', async () => {
    const frame = createGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
      replay: { seed: 42 },
    });
    expect(new URL(frame.iframe.src).searchParams.get('seed')).toBe('42');
    expect(new URL(frame.iframe.src).searchParams.get('replay')).toBe('1');
    expect(frame.captureReplay).toBeTypeOf('function');
    expect((await frame.captureReplay())?.meta.replayable).toBe(false);
    frame.dispose();
  });

  it('marks the replay non-replayable even if an attempted scene load is not acknowledged', async () => {
    const on = vi.spyOn(HostBridge.prototype, 'on');
    const request = vi.spyOn(HostBridge.prototype, 'request').mockResolvedValue({ tick: 60, state: {} } as never);
    const load = vi.spyOn(HostBridge.prototype, 'loadScene').mockRejectedValue(new Error('scene load timed out'));
    const frame = createGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'https://games.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'draft',
      mode: 'edit',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
      replay: { seed: 42 },
    });
    try {
      const ready = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
      ready({ manifest: { deterministic: true, inputs: { actions: {} } }, marks: [] });
      expect((await frame.captureReplay())?.meta.replayable).toBe(true);

      await expect(
        frame.loadScene({
          rev: 1,
          doc: {
            schemaVersion: 1,
            game: 'g1',
            scene: 'room',
            packAdapter: 'models-3d',
            layers: {},
            objects: {},
            hd2d: {},
          },
        }),
      ).rejects.toThrow('scene load timed out');
      expect((await frame.captureReplay())?.meta.replayable).toBe(false);
    } finally {
      frame.dispose();
      load.mockRestore();
      request.mockRestore();
      on.mockRestore();
    }
  });

  it.each([true, false])('stops recording keyframes after text entry (during mount: %s)', async (duringMount) => {
    const on = vi.spyOn(HostBridge.prototype, 'on');
    const request = vi.spyOn(HostBridge.prototype, 'request').mockResolvedValue({ tick: 0, state: {} } as never);
    const container = document.createElement('div');
    document.body.append(container);
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'published',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'player',
      replay: { seed: 7 },
    });
    const bridge = frame.bridge as unknown as {
      receive(message: unknown): void;
      transport: { send(message: unknown): void };
    };
    vi.spyOn(bridge.transport, 'send').mockImplementation(() => undefined);
    try {
      const ready = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
      const announceReady = () => ready({ manifest: { deterministic: true, inputs: { actions: {} } }, marks: [] });
      if (!duringMount) {
        announceReady();
        expect((await frame.captureReplay())?.meta.replayable).toBe(true);
      }
      request.mockClear();
      request.mockResolvedValue({ tick: 1, state: { name: 'PRIVATE NAME' } } as never);
      bridge.receive({ v: 1, id: 'name', t: 'host.textEntry.open', payload: { kind: 'name', maxLength: 16 } });
      container.querySelector<HTMLButtonElement>('button[aria-label="Done"]')!.click();
      if (duringMount) announceReady();
      const replay = await frame.captureReplay();
      expect(replay?.meta.replayable).toBe(false);
      expect(replay?.keyframes).toHaveLength(duringMount ? 0 : 2);
      expect(request).not.toHaveBeenCalled();
      expect(JSON.stringify(replay)).not.toContain('PRIVATE NAME');
    } finally {
      frame.dispose();
    }
  });

  it.each(['before', 'after'])(
    'marks a recording non-replayable when an arena changes game state %s ready',
    async (when) => {
      const request = vi
        .spyOn(HostBridge.prototype, 'request')
        .mockResolvedValue({ tick: 1, state: { score: 0 } } as never);
      const frame = createGameFrame({
        container: document.createElement('div'),
        gamesOrigin: 'https://games.test',
        appOrigin: 'https://app.test',
        gameId: 'g1',
        buildId: 'b1',
        build: 'draft',
        mode: 'edit',
        playerIndex: 0,
        capabilities: [],
        role: () => 'owner',
        replay: { seed: 42 },
      });
      const bridge = frame.bridge as unknown as { receive(message: unknown): void; transport: { send: () => void } };
      const send = vi.spyOn(bridge.transport, 'send').mockImplementation(() => undefined);
      try {
        let trackedId: string | undefined;
        if (when === 'before') {
          trackedId = frame.sendTracked('editor.arena', { phase: 'edit', layout: [] });
          expect(trackedId).toEqual(expect.any(String));
          expect(send).not.toHaveBeenCalled();
        }
        bridge.receive({
          v: 1,
          id: 'ready-1',
          t: 'ready',
          payload: {
            protocol: 1,
            manifest: {
              id: 'host-test',
              sdk: '^1.0.0',
              title: 'Host Test',
              deterministic: true,
              inputs: { actions: {} },
              presentation: { orientation: 'landscape', minLogical: { w: 640, h: 360 }, fit: 'responsive' },
              view: 'iso',
              dimension: '3d',
              capabilities: [],
              palette: { categories: [], items: [] },
              tools: [],
              gizmos: {},
              saves: false,
              overrides: { aliases: {}, retired: [] },
            },
            marks: [],
          },
        });
        if (when === 'after') {
          expect((await frame.captureReplay())?.meta.replayable).toBe(true);
          frame.send('editor.arena', { phase: 'edit', layout: [] });
        }
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({ t: 'editor.arena', ...(trackedId ? { id: trackedId } : {}) }),
        );
        expect((await frame.captureReplay())?.meta.replayable).toBe(false);
      } finally {
        frame.dispose();
        request.mockRestore();
        send.mockRestore();
      }
    },
  );

  it('keeps a live build in an opaque frame pinned to its generation', () => {
    const frame = createGameFrame({
      container: document.createElement('div'),
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'pv-123',
      live: true,
      liveVersion: 'generation',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
    });
    expect(new URL(frame.iframe.src).pathname).toBe('/l/g1/pv-123/generation/index.html');
    expect(frame.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');
    frame.dispose();
  });
  it('places a draft grant in a scoped URL outside the game cache worker', () => {
    const container = document.createElement('div');
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      gameId: 'g1',
      buildId: 'b1',
      draftGrant: 'secret',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
    });
    expect(new URL(frame.iframe.src).pathname).toBe('/d/g1/b1/secret/index.html');
    expect(frame.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');
    frame.dispose();
  });
  it('keeps preview frames outside the published-build service worker scope', () => {
    const container = document.createElement('div');
    const onError = vi.fn();
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'pv-123',
      preview: true,
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
      onError,
    });
    expect(new URL(frame.iframe.src).pathname).toBe('/p/g1/pv-123/index.html');
    expect(frame.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');
    frame.iframe.dispatchEvent(new Event('load'));
    frame.iframe.dispatchEvent(new Event('load'));
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'frame-navigation' }));
    expect(container.querySelector('iframe')).toBeNull();
    frame.dispose();
  });
  it('sets the exact iframe attributes and games-origin URL', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'game one',
      buildId: 'build/one',
      build: 'draft' as const,
      mode: 'play' as const,
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
    });

    expect(frame.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-pointer-lock');
    /* A game's Copy link button (Blobs' room link) is rejected by Chromium without clipboard-write. */
    expect(frame.iframe.getAttribute('allow')).toBe("autoplay *; clipboard-write *; fullscreen 'none'; gamepad *");
    expect(frame.iframe.getAttribute('referrerpolicy')).toBe('origin');
    expect(frame.iframe.src).toBe(
      'https://games.test/g/game%20one/build%2Fone/index.html?build=draft&protocol=1&frameObserver=2',
    );
    frame.dispose();
  });

  // A review deck's playable slice (#608) boots the game in a scenario; the host still owns build and protocol.
  it('adds scenario parameters to the game URL without letting them replace the host’s own', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'draft' as const,
      params: { scenario: 'sandbox', speed: 'slow', build: 'published' },
      mode: 'play' as const,
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
    });

    const url = new URL(frame.iframe.src);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      scenario: 'sandbox',
      speed: 'slow',
      build: 'draft',
      protocol: '1',
      frameObserver: '2',
    });
    frame.dispose();
  });

  // #1668: the frame mirrors its audio to the host only when asked. Anywhere the host keeps no audio output (Android,
  // desktop, ?hostAudio=0) the game must keep playing its own sound, even if a scenario names the flag.
  it('asks the frame for its audio only when the host plays it', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const options = {
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'draft' as const,
      params: { audioOutput: 'host' },
      mode: 'play' as const,
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner' as const,
    };
    const own = createGameFrame(options);
    expect(new URL(own.iframe.src).searchParams.has('audioOutput')).toBe(false);
    own.dispose();
    const context = { currentTime: 0, state: 'running', addEventListener() {}, removeEventListener() {} };
    const hosted = createGameFrame({
      ...options,
      params: {},
      audioOutput: { context: context as unknown as AudioContext, destination: {} as AudioNode },
    });
    expect(new URL(hosted.iframe.src).searchParams.get('audioOutput')).toBe('host');
    hosted.dispose();
  });

  it('only enables the native entry gate when the host requests it', () => {
    const options = {
      container: document.createElement('div'),
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'draft' as const,
      mode: 'play' as const,
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner' as const,
    };
    const ordinary = createGameFrame({ ...options, params: { entryAudio: 'hold' } });
    expect(new URL(ordinary.iframe.src).searchParams.has('entryAudio')).toBe(false);
    ordinary.dispose();
    const gated = createGameFrame({ ...options, gateEntryAudio: true });
    expect(new URL(gated.iframe.src).searchParams.get('entryAudio')).toBe('hold');
    gated.dispose();
  });

  it('refuses an app-origin games URL without appending an iframe', () => {
    const container = document.createElement('div');
    expect(() =>
      createGameFrame({
        container,
        gamesOrigin: 'https://app.test/games',
        appOrigin: 'https://app.test',
        gameId: 'g',
        buildId: 'b',
        build: 'draft',
        mode: 'play',
        playerIndex: 0,
        capabilities: [],
        role: () => 'owner',
      }),
    ).toThrow(new HostError('same-origin'));
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('refuses a non-web games URL', () => {
    const container = document.createElement('div');
    expect(() =>
      createGameFrame({
        container,
        gamesOrigin: 'data:text/html,game',
        appOrigin: 'https://app.test',
        gameId: 'g',
        buildId: 'b',
        build: 'draft',
        mode: 'play',
        playerIndex: 0,
        capabilities: [],
        role: () => 'owner',
      }),
    ).toThrow(new HostError('invalid-origin'));
    expect(container.childElementCount).toBe(0);
  });

  it('removes the frame on dispose', () => {
    const close = vi.spyOn(HostBridge.prototype, 'close');
    const container = document.createElement('div');
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
    });
    frame.dispose();
    expect(container.childElementCount).toBe(0);
    expect(close).toHaveBeenCalledOnce();
  });

  it('does not change local input mode when the role gate rejects mode.set', () => {
    const container = document.createElement('div');
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'watcher',
    });
    const setPadMode = vi.spyOn(frame.gamepads, 'setMode');
    const setOverlayEnabled = vi.spyOn(frame.overlay, 'setEnabled');

    frame.setMode('edit');

    expect(setPadMode).not.toHaveBeenCalled();
    expect(setOverlayEnabled).not.toHaveBeenCalled();
    frame.dispose();
  });

  it('accepts first-frame signals only from its own games-origin iframe', () => {
    const onLoad = vi.fn();
    const on = vi.spyOn(HostBridge.prototype, 'on');
    const container = document.createElement('div');
    document.body.append(container);
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
      onLoad,
    });
    const onReady = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
    on.mockRestore();
    onReady({ manifest: { inputs: { actions: {} } }, marks: [] });
    const data = { type: 'ogm.frame.ready.v2' };
    window.dispatchEvent(
      new MessageEvent('message', { data, origin: 'https://evil.test', source: frame.iframe.contentWindow }),
    );
    window.dispatchEvent(new MessageEvent('message', { data, origin: 'https://games.test', source: window }));
    expect(onLoad).not.toHaveBeenCalled();
    window.dispatchEvent(
      new MessageEvent('message', { data, origin: 'https://games.test', source: frame.iframe.contentWindow }),
    );
    expect(onLoad).toHaveBeenCalledWith({ t: 'load.frame', payload: {} });
    frame.dispose();
    onLoad.mockClear();
    window.dispatchEvent(
      new MessageEvent('message', { data, origin: 'https://games.test', source: frame.iframe.contentWindow }),
    );
    expect(onLoad).not.toHaveBeenCalled();
  });

  it('ignores observed canvas draws when the SDK promises its own frame signal', () => {
    const legacyLoad = vi.fn();
    const legacyOn = vi.spyOn(HostBridge.prototype, 'on');
    const legacyContainer = document.createElement('div');
    document.body.append(legacyContainer);
    const legacy = createGameFrame({
      container: legacyContainer,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
      onLoad: legacyLoad,
    });
    const legacyReady = legacyOn.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
    legacyOn.mockRestore();
    legacyReady({ manifest: { inputs: { actions: {} } }, marks: [] });
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'ogm.frame.ready.v2' },
        origin: 'https://games.test',
        source: legacy.iframe.contentWindow,
      }),
    );
    expect(legacyLoad).toHaveBeenCalledWith({ t: 'load.frame', payload: {} });
    legacy.dispose();
    const onLoad = vi.fn();
    const on = vi.spyOn(HostBridge.prototype, 'on');
    const container = document.createElement('div');
    document.body.append(container);
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
      onLoad,
    });
    const onReady = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
    on.mockRestore();
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'ogm.frame.ready.v2' },
        origin: 'https://games.test',
        source: frame.iframe.contentWindow,
      }),
    );
    onReady({ manifest: { inputs: { actions: {} } }, marks: [], firstFrameSignal: true });
    expect(onLoad).not.toHaveBeenCalled();
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'ogm.frame.ready.v2' },
        origin: 'https://games.test',
        source: frame.iframe.contentWindow,
      }),
    );
    expect(onLoad).not.toHaveBeenCalled();
    const receive = (frame.bridge as unknown as { receive(message: unknown): void }).receive.bind(frame.bridge);
    receive({ v: 1, id: 'real-frame', t: 'load.frame', payload: {} });
    expect(onLoad).toHaveBeenCalledWith({ t: 'load.frame', payload: {} });
    frame.dispose();
  });

  it('accepts opaque preview readiness only from its own frame', () => {
    const onLoad = vi.fn();
    const on = vi.spyOn(HostBridge.prototype, 'on');
    const container = document.createElement('div');
    document.body.append(container);
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'p',
      preview: true,
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
      onLoad,
    });
    const onReady = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
    on.mockRestore();
    onReady({ manifest: { inputs: { actions: {} } }, marks: [] });
    const data = { type: 'ogm.frame.ready.v2' };
    window.dispatchEvent(new MessageEvent('message', { data, origin: 'null', source: window }));
    expect(onLoad).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent('message', { data, origin: 'null', source: frame.iframe.contentWindow }));
    expect(onLoad).toHaveBeenCalledWith({ t: 'load.frame', payload: {} });
    frame.dispose();
  });

  it('forwards validated load progress and completion messages', () => {
    const container = document.createElement('div');
    const onLoad = vi.fn();
    const options = {
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      build: 'draft' as const,
      mode: 'play' as const,
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner' as const,
      onLoad,
    };
    const frame = createGameFrame(options);
    const receive = (frame.bridge as unknown as { receive(message: unknown): void }).receive.bind(frame.bridge);
    const progress = {
      v: 1,
      id: 'game-load-1',
      t: 'load.progress',
      payload: { phase: 'ready', loaded: 50, total: 100, cachedBytes: 20 },
    };
    const done = {
      v: 1,
      id: 'game-load-2',
      t: 'load.done',
      payload: {
        ms: 400,
        fetchedBytes: 80,
        cachedBytes: 20,
        fetchedFiles: 2,
        cachedFiles: 1,
        persisted: true,
      },
    };

    receive(progress);
    receive(done);
    receive({ v: 1, id: 'game-load-3', t: 'load.frame', payload: {} });

    expect(onLoad).toHaveBeenNthCalledWith(1, { t: 'load.progress', payload: progress.payload });
    expect(onLoad).toHaveBeenNthCalledWith(2, { t: 'load.done', payload: done.payload });
    expect(onLoad).toHaveBeenNthCalledWith(3, { t: 'load.frame', payload: {} });
    frame.dispose();
  });

  /* An uncaught error inside a game is reported, but must not turn into the fatal "Try again" overlay. */
  it('forwards game faults without failing the frame', () => {
    const container = document.createElement('div');
    const onFault = vi.fn();
    const onError = vi.fn();
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      appOrigin: 'https://app.test',
      gameId: 'g',
      buildId: 'b',
      build: 'published',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'player',
      onFault,
      onError,
    });
    const receive = (frame.bridge as unknown as { receive(message: unknown): void }).receive.bind(frame.bridge);
    const fault = { kind: 'error', message: 'TypeError: helm is undefined', stack: 'at tick (helm.js:4:2)' };

    receive({ v: 1, id: 'game-fault-1', t: 'fault', payload: fault });

    expect(onFault).toHaveBeenCalledWith(fault);
    expect(onError).not.toHaveBeenCalled();
    frame.dispose();
  });

  it('selects controls from the manifest and explicit mappings', () => {
    const readyWith = (actions: Record<string, 'stick' | 'button'>, mapping?: 'tap' | 'stick' | 'two-stick') => {
      const on = vi.spyOn(HostBridge.prototype, 'on');
      const frame = createGameFrame({
        container: document.createElement('div'),
        gamesOrigin: 'https://games.test',
        appOrigin: 'https://app.test',
        gameId: 'g',
        buildId: 'b',
        build: 'draft',
        mode: 'play',
        playerIndex: 0,
        capabilities: [],
        role: () => 'owner',
        inputMapping: mapping ? { touch: mapping } : undefined,
      });
      const onReady = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
      on.mockRestore();
      onReady({ manifest: { inputs: { actions } }, marks: [] });
      const layer = frame.iframe.nextElementSibling as HTMLElement;
      const result = {
        sticks: layer.querySelectorAll('[data-stick]').length,
        buttons: layer.querySelectorAll('button').length,
      };
      frame.dispose();
      return result;
    };

    expect(readyWith({ jump: 'button' })).toEqual({ sticks: 0, buttons: 1 });
    expect(readyWith({ move: 'stick', jump: 'button' })).toEqual({ sticks: 1, buttons: 1 });
    expect(readyWith({ move: 'stick', look: 'stick', fire: 'button' })).toEqual({ sticks: 2, buttons: 1 });
    expect(readyWith({ move: 'stick', jump: 'button' }, 'tap')).toEqual({ sticks: 0, buttons: 0 });
  });
});
