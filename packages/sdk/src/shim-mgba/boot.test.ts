// @vitest-environment jsdom
import type { ActionFrame, GameManifest, HostApi } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { boot } from '../core/boot.js';
import { bootMgba } from './boot.js';

vi.mock('../core/boot.js', () => ({ boot: vi.fn(), OWN_ENGINE: { headless: true, ownLoop: true } }));
vi.mock('./standalone.js', () => ({ installStandaloneHost: vi.fn() }));
const { firstFrames } = vi.hoisted(() => ({ firstFrames: [] as Array<() => void> }));
vi.mock('../shim-core/web/first-frame.js', () => ({
  observeFirstFrame: (onFrame: () => void) => {
    firstFrames.push(onFrame);
    return () => {};
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([false, true])('starts and restores with a playback callback (throws: %s)', async (throws) => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="game"></div>';
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('performance', {
    mark() {},
    measure: () => ({ duration: 1 }),
    getEntriesByType: () => [],
    clearMarks() {},
    clearMeasures() {},
  });
  const viewport = { w: 800, h: 600, dpr: 1, safe: { top: 0, right: 0, bottom: 0, left: 0 } };
  const host = {
    capabilities: new Set<string>(),
    settings: { onChange: () => () => {} },
    viewport: { current: () => viewport, onChange: () => () => {} },
  } as unknown as HostApi;
  const runtime = { host, attachInput() {}, onStep() {}, hooks: { ready: false }, send: vi.fn() };
  let game: { restore(save: { saveSchemaVersion: number; data: string }): void; dispose(): void } | undefined;
  vi.mocked(boot).mockImplementation(async (module) => {
    game = (await module.mount(host, module.designSchema.parse(undefined))) as typeof game;
    return runtime as unknown as Awaited<ReturnType<typeof boot>>;
  });
  const changes: string[] = [];
  const manager = {
    FS: { analyzePath: () => ({ exists: true }), readFile: () => null, writeFile() {} },
    getSaveFilePath: () => 'probe.srm',
    saveSaveFiles() {},
    loadSaveFiles: () => changes.push('load'),
    restart: () => changes.push('restart'),
    setFastForwardRatio: (rate: number) => changes.push(`ratio ${rate}`),
    toggleFastForward: (active: number) => changes.push(`fast-forward ${active}`),
  };
  const ejs = window as unknown as Window & {
    EJS_emulator: {
      started: boolean;
      fileName: string;
      setVolume(): void;
      pause(): void;
      play(): void;
      gameManager: typeof manager;
    };
    EJS_beforeStart(): Promise<void>;
    EJS_onGameStart(): void;
  };
  ejs.EJS_emulator = {
    started: false,
    fileName: 'probe.gba',
    setVolume() {},
    pause() {},
    play() {},
    gameManager: manager,
  };
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

  try {
    await bootMgba({
      build: 'test',
      manifest: { inputs: { actions: {} } } as GameManifest,
      restoreWaitMs: 0,
      onPlaybackStarted: (controls) => {
        if (throws) throw new Error('Could not set speed');
        controls.setFastForwardRatio(2);
        controls.toggleFastForward(1);
      },
    });
    await ejs.EJS_beforeStart();
    expect(changes).toEqual([]);
    vi.advanceTimersByTime(35_000);
    const bootProgress = ['load.progress', { phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 }];
    expect(runtime.send.mock.calls.filter(([type]) => type === 'load.progress')).toEqual(
      Array.from({ length: 4 }, () => bootProgress),
    );
    ejs.EJS_emulator.started = true;
    firstFrames.pop()!();
    ejs.EJS_onGameStart();
    expect(runtime.hooks.ready).toBe(true);
    expect(runtime.send).toHaveBeenCalledWith('load.done', expect.anything());
    const reports = runtime.send.mock.calls.length;
    vi.advanceTimersByTime(30_000);
    expect(runtime.send).toHaveBeenCalledTimes(reports);
    expect(changes).toEqual(throws ? [] : ['ratio 2', 'fast-forward 1']);

    game!.restore({ saveSchemaVersion: 1, data: btoa('\x07') });
    expect(changes).toEqual(
      throws ? ['load', 'restart'] : ['ratio 2', 'fast-forward 1', 'load', 'restart', 'ratio 2', 'fast-forward 1'],
    );
    expect(warn).toHaveBeenCalledTimes(throws ? 2 : 0);
  } finally {
    game?.dispose();
    warn.mockRestore();
  }
});

it('releases the START pulse after menu resume even with no new input frames', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="game"></div>';
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('performance', { mark() {}, clearMarks() {}, clearMeasures() {}, getEntriesByType: () => [] });
  const simulateInput = vi.fn();
  const requestPause = vi.fn();
  vi.stubGlobal('EJS_emulator', { gameManager: { simulateInput } });
  const viewport = { w: 800, h: 600, dpr: 1, safe: { top: 0, right: 0, bottom: 0, left: 0 } };
  let step!: (_dt: number, frames: ActionFrame[]) => void;
  const runtime = {
    host: {
      capabilities: new Set(['host.menuResume', 'host.pause']),
      requestPause,
      viewport: { current: () => viewport, onChange: () => () => {} },
    },
    attachInput() {},
    onStep(callback: typeof step) {
      step = callback;
    },
    hooks: { ready: false },
    send: vi.fn(),
  };
  vi.mocked(boot).mockResolvedValue(runtime as unknown as Awaited<ReturnType<typeof boot>>);

  try {
    await bootMgba({ build: 'test', manifest: { inputs: { actions: {} } } as GameManifest });
    const start: ActionFrame = { playerIndex: 0, tick: 1, source: 'gamepad', actions: { start: true } };
    step(1 / 60, [start]);
    step(1 / 60, [start]);
    expect(requestPause).toHaveBeenCalledOnce();
    expect(simulateInput).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('gm-menu-resume'));
    expect(simulateInput).toHaveBeenCalledExactlyOnceWith(0, 3, 1);
    for (let i = 0; i < 6; i++) step(1 / 60, []);
    expect(simulateInput.mock.calls).toEqual([
      [0, 3, 1],
      [0, 3, 0],
    ]);
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    firstFrames.pop();
  }
});

// Kevin 2026-12-17: Esc is the OGM menu key. Where no OGM menu exists (review frames, standalone), Esc is START.
it.each([
  ['an OGM menu', ['host.menuResume', 'host.pause'], { Enter: 'a' }, false],
  ['no OGM menu', [], { Escape: 'start', Enter: 'a' }, true],
])('maps the keyboard for a host with %s', async (_name, capabilities, keyboard, escapeAsAction) => {
  document.body.innerHTML = '<div id="game"><canvas class="ejs_canvas"></canvas></div>';
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('performance', { mark() {}, clearMarks() {}, clearMeasures() {}, getEntriesByType: () => [] });
  vi.stubGlobal('EJS_emulator', { gameManager: { simulateInput: vi.fn() }, setVolume() {} });
  const viewport = { w: 800, h: 600, dpr: 1, safe: { top: 0, right: 0, bottom: 0, left: 0 } };
  const attachInput = vi.fn();
  const runtime = {
    host: { capabilities: new Set(capabilities), viewport: { current: () => viewport, onChange: () => () => {} } },
    attachInput,
    onStep() {},
    hooks: { ready: false },
    send: vi.fn(),
  };
  vi.mocked(boot).mockResolvedValue(runtime as unknown as Awaited<ReturnType<typeof boot>>);
  try {
    const manifest = { inputs: { actions: {} }, controlBindings: { Enter: 'a' } } as unknown as GameManifest;
    await bootMgba({ build: 'test', manifest });
    (window as unknown as { EJS_onGameStart(): void }).EJS_onGameStart();
    expect(attachInput).toHaveBeenLastCalledWith(
      expect.objectContaining({ escapeAsAction, mapping: expect.objectContaining({ keyboard }) }),
    );
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    firstFrames.pop();
  }
});
