import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ActionFrame, PlayerSettings } from '@ogm/contracts';
import { packImportedSave, type SaveData } from '@ogm/contracts/browser';
import {
  type ShimConformanceSession,
  type ShimObservation,
  type ShimSaveSample,
} from '../../gm-verify/src/shims/conformance.js';
import { JSDOM } from 'jsdom';
import { vi } from 'vitest';

import { createExternalStorage } from '../src/external/storage.js';
import { createShimHostV1 } from '../src/shim-core/index.js';
import { launchJsLoop } from '../src/shim-jsloop/runtime.js';
import { jsloopStage } from '../src/shim-jsloop/stage.js';
import { transformJsLoopModules } from '../src/shim-jsloop/transform.js';
import { signalDrift, signalStorage, sourceDir } from '../src/shim-jsloop/fixture/config.js';

type Stats = {
  frames: number;
  keyDown: number;
  keyUp: number;
  nativePauses: number;
  physicalPads: number;
  restored?: Record<string, string | null>;
};
const seed = Object.fromEntries([...signalStorage.keys].sort().map((key) => [key, `prior:${key}`]));
const bytes = await packImportedSave({
  saveSchemaVersion: signalStorage.saveSchemaVersion,
  compatibility: signalStorage.compatibility,
  files: [{ path: 'local-storage.json', bytes: new TextEncoder().encode(JSON.stringify(Object.entries(seed))) }],
});
const sample: ShimSaveSample = { format: signalStorage.saveSchemaVersion, bytes: Array.from(bytes), slot: 'auto' };
type InputStep = Parameters<Parameters<typeof createShimHostV1>[0]['onStep']>[0];
const viewport = {
  w: 390,
  h: 844,
  dpr: 1,
  orientation: 'portrait' as const,
  safe: { top: 0, left: 0, right: 0, bottom: 0 },
};

type FixtureConfig = Awaited<ReturnType<typeof signalDrift>>;

/** Audio tick opportunities observe whether the game-owned graph is running. */
class FixtureAudio {
  state = 'suspended';
  started = false;
  readonly destination = {};
  readonly gains: Array<{ gain: { value: number }; connect(): void; disconnect(): void }> = [];
  createGain() {
    const node = { gain: { value: 0 }, connect() {}, disconnect() {} };
    this.gains.push(node);
    return node;
  }
  createOscillator() {
    return {
      frequency: { value: 0 },
      connect() {},
      start: () => {
        this.started = true;
      },
    };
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

/** The scheduler runs its real callbacks; the driver supplies deterministic time and browser nodes. */
async function open(): Promise<ShimConformanceSession> {
  const { config, pins } = await signalDrift('unused', sourceDir, true);
  const original = await readFile(join(sourceDir, config.game), 'utf8');
  const program = transformJsLoopModules(new Map([[config.game, original]]), config.transforms).get(config.game)!;
  const browser = new JSDOM(await readFile(join(sourceDir, 'index.html'), 'utf8'), {
    url: 'https://frame.fixture/?storage',
    pretendToBeVisual: true,
  });
  return new SignalDriftSession(config, pins, program, browser);
}

class SignalDriftSession implements ShimConformanceSession {
  private readonly page: JSDOM['window'];
  private wallTime = 0;
  private frameId = 0;
  private audioTicks = 0;
  private paused = true;
  private hostPauses = 0;
  private startupHold = true;
  private readonly audio: { context?: FixtureAudio } = {};
  private readonly order: Array<'restore' | 'engine-read' | 'render' | 'complete'> = [];
  private readonly storage = createExternalStorage({
    saveSchemaVersion: signalStorage.saveSchemaVersion,
    compatibility: signalStorage.compatibility,
    localStorage: signalStorage.keys,
  });
  private restored: SaveData<Uint8Array> | undefined;
  private releaseRestore!: (value: SaveData<Uint8Array> | undefined) => void;
  private readonly pending = new Promise<SaveData<Uint8Array> | undefined>((resolve) => {
    this.releaseRestore = resolve;
  });
  private readonly callbacks = new Map<number, FrameRequestCallback>();
  private readonly input = new Set<InputStep>();
  private readonly settings = new Set<(state: PlayerSettings) => void>();
  private readonly viewportListeners = new Set<(value: typeof viewport) => void>();
  private currentSettings = { volume: 0.35, mute: false, textScale: 1, reduceMotion: false };
  private readonly navigator = { getGamepads: () => [{ connected: true }], userActivation: { isActive: false } };
  private frameGlobals!: Record<string, unknown>;
  private progress = 0;
  private completions = 0;
  private readonly shim: ReturnType<typeof createShimHostV1>;
  private readonly game: ReturnType<typeof launchJsLoop>;

  constructor(
    private readonly config: FixtureConfig['config'],
    private readonly pins: FixtureConfig['pins'],
    private readonly program: string,
    private readonly browser: JSDOM,
  ) {
    this.page = browser.window;
    this.setupWindow();
    this.shim = this.createShim();
    this.game = this.createGame();
  }

  private setupWindow(): void {
    const page = this.page;
    const audio = this.audio;
    class FrameAudio extends FixtureAudio {
      constructor() {
        super();
        audio.context = this;
      }
    }
    const draw = {
      fillRect: () => {
        if (!this.order.includes('render')) this.order.push('render');
      },
      clearRect() {},
      beginPath() {},
      arc() {},
      fill() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      stroke() {},
      fillText() {},
    };
    vi.spyOn(page.HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => draw as unknown as CanvasRenderingContext2D,
    );
    Object.defineProperty(page.navigator, 'userActivation', { value: this.navigator.userActivation });
    this.frameGlobals = {
      window: page,
      document: page.document,
      navigator: this.navigator,
      HTMLCanvasElement: page.HTMLCanvasElement,
      Event: page.Event,
      EventTarget: page.EventTarget,
      KeyboardEvent: page.KeyboardEvent,
      AbortController: page.AbortController,
      AudioContext: FrameAudio,
      performance: { now: () => this.wallTime },
    };
    this.installGlobals();
    page.requestAnimationFrame = (callback) => {
      this.callbacks.set(++this.frameId, callback);
      return this.frameId;
    };
    page.cancelAnimationFrame = (id) => {
      this.callbacks.delete(id);
    };
  }

  private installGlobals(): void {
    for (const [name, value] of Object.entries(this.frameGlobals)) vi.stubGlobal(name, value);
  }

  private createShim(): ReturnType<typeof createShimHostV1> {
    return createShimHostV1(
      {
        hooks: { ready: true },
        host: {
          capabilities: new Set(['host.pause']),
          viewport: {
            current: () => viewport,
            onChange: (callback) => {
              this.viewportListeners.add(callback);
              return () => {
                this.viewportListeners.delete(callback);
              };
            },
          },
          settings: {
            onChange: (callback) => {
              this.settings.add(callback);
              callback(this.currentSettings);
              return () => {
                this.settings.delete(callback);
              };
            },
          },
        },
        onStep: (callback) => {
          this.input.add(callback);
          return () => {
            this.input.delete(callback);
          };
        },
        send: (type) => {
          if (type === 'load.progress') this.progress++;
          if (type === 'load.done') {
            this.completions++;
            this.order.push('complete');
          }
        },
      },
      {
        startupRestore: { pending: this.pending, timeoutMs: 5000 },
        loadReport: () => ({
          ms: this.wallTime,
          fetchedBytes: 0,
          cachedBytes: 0,
          fetchedFiles: 0,
          cachedFiles: 0,
          persisted: null,
        }),
      },
    );
  }

  private createGame(): ReturnType<typeof launchJsLoop> {
    return launchJsLoop(this.config.runtime, this.shim, {
      startPaused: true,
      prepareStorage: async () => {
        if (!this.storage.localStorage) throw new Error('Missing scoped game setting storage');
        return { storage: this.storage.localStorage, dispose: this.storage.dispose };
      },
      loadEntry: async () => {
        // Execute the original game's real, checked script in its fixture window.
        const execute = new Function('globalThis', 'navigator', this.program) as (
          scope: unknown,
          device: unknown,
        ) => void;
        execute(this.page, this.navigator);
        const observed = this.stats().restored;
        if (observed && Object.entries(seed).every(([key, value]) => observed[key] === value))
          this.order.push('engine-read');
      },
    });
  }

  private stats(): Stats {
    return (
      (Reflect.get(this.page, '__signalDrift') as Stats | undefined) ?? {
        frames: 0,
        keyDown: 0,
        keyUp: 0,
        nativePauses: 0,
        physicalPads: 0,
        restored: undefined,
      }
    );
  }

  private send(actions: ActionFrame['actions']): void {
    const frame: ActionFrame = { source: 'gamepad', playerIndex: 0, tick: this.frameId, actions };
    for (const callback of this.input) callback(1 / 60, [frame]);
  }

  observe(): ShimObservation {
    const gameStats = this.stats();
    return {
      bridgeReady: Boolean(this.game.loaded) && this.progress > 0,
      startupHold: this.startupHold,
      progress: this.progress,
      completions: this.completions,
      hostPauses: this.hostPauses,
      renderedFrames: gameStats.frames,
      order: [...this.order],
      inputDowns: gameStats.keyDown,
      inputUps: gameStats.keyUp,
      nativeInputs: gameStats.physicalPads,
      held: gameStats.keyDown > gameStats.keyUp,
      nativePauses: gameStats.nativePauses,
      gameTicks: gameStats.frames,
      audioTicks: this.audioTicks,
      gain: this.audio.context?.gains[0]?.gain.value ?? 0,
      registrations: this.input.size + this.settings.size + this.viewportListeners.size + this.callbacks.size,
    };
  }

  async releaseStartup(): Promise<void> {
    this.releaseRestore(this.restored);
    await this.game.loaded;
    this.startupHold = false;
    this.paused = false;
    this.game.setPaused(false);
    this.navigator.userActivation.isActive = true;
    this.send({ launch: true });
    this.navigator.userActivation.isActive = false;
    this.send({});
  }

  advance(opportunities: number): void {
    for (let i = 0; i < opportunities; i++) {
      this.wallTime += 1000 / 60;
      const waiting = [...this.callbacks.values()];
      this.callbacks.clear();
      for (const callback of waiting) callback(this.wallTime);
      if (this.audio.context?.state === 'running' && this.audio.context.started) this.audioTicks++;
    }
  }

  press(held: boolean): void {
    this.send({ left: held });
  }
  pause(source: 'escape' | 'start'): void {
    if (source === 'escape')
      this.page.dispatchEvent(new this.page.KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }));
    if (this.paused) return;
    this.paused = true;
    this.hostPauses++;
    this.game.setPaused(true);
  }
  resume(): void {
    this.paused = false;
    this.game.setPaused(false);
  }
  blur(): void {
    this.page.dispatchEvent(new this.page.Event('blur'));
  }
  setVolume(volume: number, mute: boolean): void {
    this.currentSettings = { ...this.currentSettings, volume, mute };
    for (const callback of this.settings) callback(this.currentSettings);
  }
  dispose(): void {
    this.game.dispose();
    this.shim.dispose();
    this.storage.dispose();
  }
  close(): void {
    this.dispose();
    this.browser.window.close();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }

  readonly save = {
    restore: async (next: ShimSaveSample): Promise<boolean> => {
      if (!this.startupHold || next.slot !== sample.slot) return false;
      const payload = { saveSchemaVersion: next.format, data: Uint8Array.from(next.bytes) };
      try {
        await this.storage.restore(payload);
        this.restored = payload;
        this.order.push('restore');
        return true;
      } catch {
        return false;
      }
    },
    capture: async (): Promise<ShimSaveSample> => {
      const captured = await this.storage.capture();
      return { format: captured.saveSchemaVersion, bytes: Array.from(captured.data), slot: sample.slot };
    },
    reopen: async (next: ShimSaveSample): Promise<ShimSaveSample> => {
      const fresh = await open();
      try {
        if (!(await fresh.save!.restore(next))) throw new Error('Fresh Signal Drift scope rejected the approved save');
        await fresh.releaseStartup();
        await fresh.advance(1);
        if (!(await fresh.observe()).order.includes('engine-read'))
          throw new Error('Fresh engine did not see its selected save');
        return await fresh.save!.capture();
      } finally {
        await fresh.close();
        this.installGlobals();
      }
    },
  };

  readonly stage = {
    rejectInvalidInput: async () => {
      const directory = await mkdtemp(join(tmpdir(), 'signal-drift-conformance-'));
      try {
        const inputs = this.pins.inputs.map((file) =>
          file.path === this.config.game ? { ...file, sha256: '0'.repeat(64) } : file,
        );
        let rejected = false;
        try {
          await jsloopStage.stage({ ...this.config, outputDir: join(directory, 'game') }, { ...this.pins, inputs });
        } catch (error) {
          rejected = error instanceof Error && error.message.includes('digest mismatch');
        }
        return { rejected, outputs: (await readdir(directory)).length };
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}

export const signalDriftConformance = { name: 'Signal Drift own-loop shim', open, saved: sample, stages: true };
