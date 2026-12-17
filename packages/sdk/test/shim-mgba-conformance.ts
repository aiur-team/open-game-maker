import type { ActionFrame, PlayerSettings, SaveData, Viewport } from '@ogm/contracts';

import { rejectInvalidInput } from '../../gm-verify/fixtures/shims/stage.js';
import type {
  ShimConformanceFixture,
  ShimConformanceSession,
  ShimObservation,
  ShimSaveSample,
} from '../../gm-verify/src/shims/conformance.js';
import { makeMemfs } from '../src/external/storage/test-fixture.js';
import type { ShimHostV1 } from '../src/shim-core/contract.js';
import { bootMgbaV1, type MgbaV1Config } from '../src/shim-mgba/prebuilt.js';
import { createMgbaSavePort } from '../src/shim-mgba/save.js';
import { createSramStore } from '../src/shim-mgba/sram.js';

const sample: ShimSaveSample = { format: 1, bytes: [1, 2, 3, 4], slot: 'sram' };
const savePath = '/data/saves/mGBA/game.srm';
const viewport: Viewport = {
  w: 320,
  h: 240,
  dpr: 1,
  orientation: 'landscape',
  safe: { top: 0, bottom: 0, left: 0, right: 0 },
};
const config: MgbaV1Config = {
  romPath: '/game.gba',
  prebuilt: {
    version: 1,
    sourceRevision: '1'.repeat(40),
    artifactSha256: '2'.repeat(64),
    mount: 'runtime',
    stage: { sourceDir: 'compiled', publicDir: 'public' },
    canvasId: 'game',
    viewport: { width: 240, height: 160 },
    audio: 'openal',
    input: {},
    runtime: {
      kind: 'prebuilt',
      glue: 'mgba.js',
      wasm: 'mgba.wasm',
      factoryGlobal: 'EJS_Runtime',
      patches: [],
      pause: 'pauseMainLoop',
      saveRoot: '/data/saves/mGBA',
      payloads: [{ path: '/game.gba', file: 'game.gba' }],
    },
  },
};

class FakeGain {
  gain = { value: 0 };
  connect() {}
  disconnect() {}
}

class FakeAudio extends EventTarget {
  state: AudioContextState = 'suspended';
  master = new FakeGain();
  destination = {};
  createGain() {
    return this.master;
  }
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  async close() {
    this.state = 'closed';
  }
}

class FakeGl {
  FRAMEBUFFER_BINDING = 1;
  RGBA = 2;
  UNSIGNED_BYTE = 3;
  drawingBufferWidth = 240;
  drawingBufferHeight = 160;
  constructor(readonly canvas: HTMLCanvasElement) {}
  getParameter() {
    return null;
  }
  readPixels(x: number, _y: number, _w: number, _h: number, _format: number, _type: number, pixel: Uint8Array) {
    pixel.set([x > 100 ? 50 : 0, 0, 0, 255]);
  }
  drawArrays(_mode: number, _first: number, _count: number) {}
}

function installPage() {
  const names = ['AudioContext', 'WebGLRenderingContext', '__ogmAudioOutput'] as const;
  const previous = names.map((name) => Object.getOwnPropertyDescriptor(window, name));
  const computed = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle');
  Object.defineProperty(window, 'AudioContext', { configurable: true, writable: true, value: FakeAudio });
  Object.defineProperty(window, 'WebGLRenderingContext', { configurable: true, writable: true, value: FakeGl });
  Object.defineProperty(window, '__ogmAudioOutput', { configurable: true, writable: true, value: true });
  Object.defineProperty(globalThis, 'getComputedStyle', {
    configurable: true,
    writable: true,
    value: () => ({ visibility: 'visible', opacity: '1' }),
  });
  const canvas = document.createElement('canvas');
  canvas.id = 'game';
  canvas.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    width: 240,
    height: 160,
    top: 0,
    right: 240,
    bottom: 160,
    left: 0,
    toJSON() {},
  });
  document.body.append(canvas);
  return {
    gl: new FakeGl(canvas),
    close() {
      canvas.remove();
      names.forEach((name, index) => {
        const original = previous[index];
        if (original) Object.defineProperty(window, name, original);
        else Reflect.deleteProperty(window, name);
      });
      if (computed) Object.defineProperty(globalThis, 'getComputedStyle', computed);
      else Reflect.deleteProperty(globalThis, 'getComputedStyle');
    },
  };
}

function observation(): ShimObservation {
  return {
    bridgeReady: true,
    startupHold: true,
    progress: 0,
    renderedFrames: 0,
    completions: 0,
    order: [],
    inputDowns: 0,
    inputUps: 0,
    nativeInputs: 0,
    held: false,
    hostPauses: 0,
    nativePauses: 0,
    gameTicks: 0,
    audioTicks: 0,
    gain: 0,
    registrations: 0,
  };
}

function nativePeer(observed: ShimObservation, order: ShimObservation['order'][number][]) {
  const fs = makeMemfs();
  const write = fs.writeFile.bind(fs);
  fs.writeFile = (path, data) => {
    write(path, data);
    if (path === savePath) order.push('restore');
  };
  let paused = false;
  let audio: FakeAudio | undefined;
  const module = {
    FS: fs,
    addRunDependency() {},
    removeRunDependency() {},
    pauseMainLoop() {
      paused = true;
    },
    resumeMainLoop() {
      paused = false;
    },
    ogmResetFrameTime() {},
    ogmDispose() {},
    _simulate_input(_player: number, button: number, value: number) {
      if (button !== 8) return;
      if (value) observed.inputDowns++;
      else observed.inputUps++;
      observed.held = value !== 0;
    },
    _cmd_savefiles() {},
    _refresh_save_files() {},
    _system_restart() {},
    cwrap: () => () => savePath,
    callMain() {
      if (order.includes('restore')) fs.readFile(savePath);
      order.push('engine-read');
      audio = new (window.AudioContext as unknown as typeof FakeAudio)();
      return 0;
    },
  };
  return {
    paused: () => paused,
    audio: () => audio,
    async loadClassic() {
      Reflect.set(
        globalThis,
        'EJS_Runtime',
        async (options: { preRun: ((value: typeof module) => void)[]; onRuntimeInitialized(): void }) => {
          options.preRun.forEach((preRun) => preRun(module));
          options.onRuntimeInitialized();
          return module;
        },
      );
    },
  };
}

function hostFixture(observed: ShimObservation, order: ShimObservation['order'][number][]) {
  let resolve!: (save: SaveData<string | null> | undefined) => void;
  const pending = new Promise<SaveData<string | null> | undefined>((done) => (resolve = done));
  const register = () => {
    observed.registrations++;
    return () => {
      observed.registrations--;
    };
  };
  const host: ShimHostV1<string | null> = {
    capabilities: new Set(),
    viewport: { current: () => viewport, onChange: register },
    settings: { onChange: register },
    onInput: register,
    startupRestore: { kind: 'pending', wait: () => pending },
    loadProgress: () => {
      observed.progress++;
    },
    ready: () => {
      observed.completions++;
      order.push('complete');
    },
  };
  return { host, resolve };
}

function encoded(save: ShimSaveSample) {
  return { saveSchemaVersion: save.format, data: btoa(String.fromCharCode(...save.bytes)) };
}

function openMgbaFixture(): ShimConformanceSession {
  const page = installPage();
  const observed = observation();
  const order: ShimObservation['order'][number][] = [];
  const host = hostFixture(observed, order);
  const native = nativePeer(observed, order);
  const sram = createSramStore();
  const save = createMgbaSavePort(sram);
  let restored: ShimSaveSample | undefined;
  let closed = false;
  const runtime = bootMgbaV1(config, host.host, {
    loadClassic: native.loadClassic,
    fetchFile: async () => new Response(Uint8Array.of(7, 8)),
    sram,
    save,
  });
  const dispatch = (actions: ActionFrame['actions'], cancelPending = false) =>
    runtime.dispatchInput({ tick: 0, source: 'gamepad', playerIndex: 0, actions, cancelPending });
  const close = () => {
    if (closed) return;
    closed = true;
    runtime.dispose();
    page.close();
  };
  return {
    observe: () => ({ ...observed, gain: native.audio()?.master.gain.value ?? 0, order: [...order] }),
    releaseStartup() {
      observed.startupHold = false;
      host.resolve(restored ? encoded(restored) : undefined);
    },
    async advance(opportunities) {
      if (closed) return;
      await runtime.startup;
      if (native.paused()) return;
      observed.gameTicks += opportunities;
      if (native.audio()?.state === 'running') observed.audioTicks += opportunities;
      if (opportunities > 0 && !observed.renderedFrames) {
        observed.renderedFrames++;
        order.push('render');
        for (let i = 0; i < 8; i++) page.gl.drawArrays(0, 0, 3);
        await Promise.resolve();
      }
    },
    press: (held) => dispatch({ a: held }),
    pause() {
      observed.hostPauses++;
      runtime.setPaused(true);
    },
    resume: () => runtime.setPaused(false),
    blur: () => dispatch({}, true),
    setVolume(volume, mute) {
      runtime.setVolume({ volume, mute, textScale: 1, reduceMotion: false } satisfies PlayerSettings);
    },
    dispose: close,
    close,
    save: {
      restore(next) {
        if (observed.startupHold && next.format === 1 && next.slot === sample.slot) {
          restored = next;
          return true;
        }
        if (next.slot !== sample.slot) return false;
        try {
          save.restore(encoded(next));
          return true;
        } catch {
          return false;
        }
      },
      capture() {
        const save = runtime.captureSave() as SaveData<string | null>;
        return {
          format: save.saveSchemaVersion,
          bytes: save.data ? Array.from(atob(save.data), (char) => char.charCodeAt(0)) : [],
          slot: sample.slot,
        };
      },
      async reopen(next) {
        close();
        const fresh = openMgbaFixture();
        try {
          if (!(await fresh.save!.restore(next))) throw new Error('Fresh mGBA restore rejected');
          await fresh.releaseStartup();
          await fresh.advance(1);
          return await fresh.save!.capture();
        } finally {
          await fresh.close();
        }
      },
    },
    stage: { rejectInvalidInput: () => rejectInvalidInput('mgba') },
  };
}

export const mgbaV1Conformance: ShimConformanceFixture = {
  name: 'mGBA V1 synthetic',
  saved: sample,
  stages: true,
  open: openMgbaFixture,
};
