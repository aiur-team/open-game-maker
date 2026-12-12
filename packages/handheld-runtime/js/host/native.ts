import type { DeviceFs, DevicePlatform } from '@gm/device-sync/device';
import type { GameWorker } from '@ogm/contracts/game';
import type { MiniCanvas, MiniRealm } from '../../../sdk/src/mini/shim.js';
import type { StandardPad } from '../../../host/src/input-profile.js';
import { createNativeWorker } from './worker.js';

type Font = MiniRealm['registerBitmapFont'];
type Image = MiniRealm['loadImage'];
type OverlayCommand = { x: number; y: number; w: number; h: number; rgba: number };

interface NativeBindings {
  entry: string;
  version: string;
  logical: { w: number; h: number };
  tick: number;
  replayRecord?: unknown;
  worker: GameWorker;
  canvas: MiniCanvas;
  loadImage: Image;
  registerBitmapFont: Font;
  fs: Omit<DeviceFs, 'appendText'> & { append(path: string, value: string): void };
  sys: {
    env(name: string): string | null;
    nowMs(): number;
    lid(): number | null;
    exit(status: number): void;
    random(count: number): Uint8Array;
    clockSynced(): boolean;
  };
  input: { drain(): Int32Array; setPadMask(mask: number): void };
  core?: {
    setTargetFps(fps: number): void;
    workUnits(): number;
    peakHeapBytes(): number;
    paintOverlay(rectangles: readonly OverlayCommand[]): void;
  };
  onUnhandledRejection?(callback: (error: unknown) => void): void;
  onBeforeExit?(callback: () => void): void;
}

/** Capture native authorities before game code starts. The game receives only its Mini drawing facade. */
export function captureNative() {
  const realm = globalThis as typeof globalThis & { ogm?: NativeBindings };
  const bindings = realm.ogm;
  if (!bindings || !Reflect.deleteProperty(realm, 'ogm')) throw new Error('Mini Player requires ogmrt bindings');
  const native: NativeBindings = bindings;
  const worker: GameWorker = Object.freeze(createNativeWorker(native));
  const fetchAsset = realm.fetch.bind(realm);
  const schedule = realm.setTimeout.bind(realm);
  const scheduleFrame = realm.requestAnimationFrame.bind(realm);
  const clock = realm.performance.now.bind(realm.performance);
  const gamepads = realm.navigator.getGamepads.bind(realm.navigator) as () => readonly (StandardPad | null)[];

  function graphics(onDraw: () => void) {
    const context = native.canvas.getContext('2d');
    const draw = new Map<PropertyKey, (...args: unknown[]) => unknown>();
    for (const name of ['drawImage', 'fillRect', 'fillText'] as const) {
      draw.set(name, (...args: unknown[]) => {
        const result = Reflect.apply(context[name], context, args);
        onDraw();
        return result;
      });
    }
    const observed = new Proxy({} as typeof context, {
      get: (_target, key) => draw.get(key) ?? Reflect.get(context, key, context),
      set: (_target, key, value) => Reflect.set(context, key, value, context),
    });
    const canvas = new Proxy({} as MiniCanvas, {
      get: (_target, key) =>
        key === 'getContext'
          ? (kind: '2d') => {
              if (kind !== '2d') return native.canvas.getContext(kind);
              return observed;
            }
          : Reflect.get(native.canvas, key, native.canvas),
    });
    return Object.freeze({
      canvas,
      loadImage: (path: Parameters<Image>[0]) => native.loadImage(path),
      registerBitmapFont: (definition: Parameters<Font>[0], atlas: Parameters<Font>[1]) =>
        native.registerBitmapFont(definition, atlas),
    });
  }

  const platform = (root: string): DevicePlatform => ({
    root,
    now: () => new Date(native.sys.nowMs()),
    clockTrusted: () => native.sys.clockSynced(),
    random: (count) => native.sys.random(count),
    fs: {
      readText: (path) => native.fs.readText(path),
      writeAtomic: (path, value, options) => native.fs.writeAtomic(path, value, options),
      appendText: (path, value) => native.fs.append(path, value),
      list: (path) => native.fs.list(path),
      mkdirp: (path) => native.fs.mkdirp(path),
      rename: (from, to) => native.fs.rename(from, to),
      remove: (path) => native.fs.remove(path),
    },
  });

  return {
    native,
    platform,
    fetchAsset,
    schedule,
    scheduleFrame,
    clock,
    gamepads,
    graphics,
    worker,
  };
}

export type Native = ReturnType<typeof captureNative>;
export type { OverlayCommand };
