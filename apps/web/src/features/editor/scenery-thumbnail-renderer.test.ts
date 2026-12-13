import { afterEach, expect, it, vi } from 'vitest';

const loadModel = vi.hoisted(() => vi.fn());
const graphics = vi.hoisted(() => ({ lost: false }));
vi.mock('three', async (original) => {
  const actual = await original<typeof import('three')>();
  return {
    ...actual,
    WebGLRenderer: class {
      domElement = { toDataURL: () => 'data:image/png;base64,YQ==' };
      getContext() {
        return { isContextLost: () => graphics.lost };
      }
      setSize() {}
      render() {}
      dispose() {}
      forceContextLoss() {}
    },
  };
});
vi.mock('three/addons/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    constructor(private manager: import('three').LoadingManager) {}
    setMeshoptDecoder() {
      return this;
    }
    loadAsync(url: string) {
      return loadModel(url, this.manager);
    }
  },
}));

import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { renderSceneModel, renderSceneryThumbnail } from './scenery-thumbnail-renderer';

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  graphics.lost = false;
});

it('retries model previews after the graphics context is lost', async () => {
  loadModel.mockImplementation(async () => {
    const group = new Group();
    group.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    return { scene: group };
  });
  graphics.lost = true;
  await expect(renderSceneModel('/lost.glb', 0, () => true)).rejects.toThrow('context lost');
  graphics.lost = false;
  await expect(renderSceneModel('/recovered.glb', 0, () => true)).resolves.toMatchObject({
    image: 'data:image/png;base64,YQ==',
  });
});

it('does not block a map preview behind an unrelated stalled palette load', async () => {
  vi.useFakeTimers();
  loadModel.mockImplementation((url: string) => {
    if (url === '/stalled-palette.glb') return new Promise(() => {});
    const group = new Group();
    group.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    return Promise.resolve({ scene: group });
  });
  void renderSceneryThumbnail('/stalled-palette.glb').catch(() => {});
  const map = renderSceneModel('/healthy-map.glb', 0, () => true);
  await vi.advanceTimersByTimeAsync(0);
  expect(loadModel).toHaveBeenCalledWith('/healthy-map.glb', expect.anything());
  await expect(map).resolves.toMatchObject({ image: 'data:image/png;base64,YQ==' });
  await vi.advanceTimersByTimeAsync(15_000);
});

it('skips queued palette models after all their viewers leave', async () => {
  vi.useFakeTimers();
  loadModel.mockImplementation((url: string) => {
    if (url === '/busy-palette.glb') return new Promise(() => {});
    const group = new Group();
    group.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    return Promise.resolve({ scene: group });
  });
  void renderSceneryThumbnail('/busy-palette.glb').catch(() => {});
  let visible = true;
  const hidden = renderSceneryThumbnail('/offscreen.glb', 0, () => visible).catch(() => undefined);
  const next = renderSceneryThumbnail('/next-visible.glb');
  visible = false;
  await vi.advanceTimersByTimeAsync(15_000);
  await hidden;
  await expect(next).resolves.toBe('data:image/png;base64,YQ==');
  expect(loadModel).not.toHaveBeenCalledWith('/offscreen.glb', expect.anything());
  const left = renderSceneryThumbnail('/shared-visible.glb', 0, () => false);
  const stayed = renderSceneryThumbnail('/shared-visible.glb', 0, () => true);
  await expect(Promise.all([left, stayed])).resolves.toEqual([
    'data:image/png;base64,YQ==',
    'data:image/png;base64,YQ==',
  ]);
});

it('keeps pending palette requests shared when many thumbnails are queued', async () => {
  let release!: (model: unknown) => void;
  loadModel.mockImplementation((url: string) => {
    if (url === '/queue-blocker.glb') return new Promise((resolve) => (release = resolve));
    const group = new Group();
    group.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    return Promise.resolve({ scene: group });
  });
  const blocker = renderSceneryThumbnail('/queue-blocker.glb');
  await Promise.resolve();
  const shared = renderSceneryThumbnail('/pending-shared.glb');
  const pending = Array.from({ length: 201 }, (_, index) => renderSceneryThumbnail(`/pending-${index}.glb`));
  const again = renderSceneryThumbnail('/pending-shared.glb');
  const group = new Group();
  group.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
  release({ scene: group });
  await Promise.all([blocker, shared, again, ...pending]);
  expect(loadModel.mock.calls.filter(([url]) => url === '/pending-shared.glb')).toHaveLength(1);
});

it('aborts an active map preview when its scene closes', async () => {
  vi.useFakeTimers();
  loadModel.mockImplementation((url: string) => {
    if (url === '/closed-map.glb') return new Promise(() => {});
    const group = new Group();
    group.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    return Promise.resolve({ scene: group });
  });
  const controller = new AbortController();
  const first = renderSceneModel('/closed-map.glb', 0, () => true, controller.signal).catch(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
  controller.abort();
  const next = renderSceneModel('/next-map.glb', 0, () => true);
  await vi.advanceTimersByTimeAsync(0);
  await first;
  await expect(next).resolves.toMatchObject({ image: 'data:image/png;base64,YQ==' });
});

it('keeps a visible palette thumbnail alive when the same model leaves the map', async () => {
  vi.useFakeTimers();
  const loads = new Map<string, { promise: Promise<unknown>; finish: (model: unknown) => void }>();
  loadModel.mockImplementation((url: string, manager: import('three').LoadingManager) => {
    // Three shares FileLoader requests by their resolved URL, including across loading managers.
    const key = manager.resolveURL(url);
    expect(new URL(key, 'https://example.test').pathname).toBe('/shared.glb');
    expect(new URL(key, 'https://example.test').search).toBe('');
    const existing = loads.get(key);
    if (existing) return existing.promise;
    let finish!: (model: unknown) => void;
    const promise = new Promise((resolve, reject) => {
      finish = resolve;
      manager.abortController.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    loads.set(key, { promise, finish });
    return promise;
  });
  const controller = new AbortController();
  const map = renderSceneModel('/shared.glb', 0, () => true, controller.signal).catch(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
  const palette = renderSceneryThumbnail('/shared.glb').catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(0);
  controller.abort();
  await map;
  for (const { finish } of loads.values()) {
    const group = new Group();
    group.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    finish({ scene: group });
  }
  await expect(palette).resolves.toBe('data:image/png;base64,YQ==');
});

it('releases the shared preview queue when a model load stalls', async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  let finish!: (result: unknown) => void;
  loadModel.mockImplementation((_url: string, manager: import('three').LoadingManager) => {
    signal = manager.abortController.signal;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const firstFailure = vi.fn();
  const nextFailure = vi.fn();
  void renderSceneModel('/stalled.glb', 0, () => true).catch(firstFailure);
  void renderSceneModel('/closed.glb', 0, () => false).catch(nextFailure);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(firstFailure).toHaveBeenCalledOnce();
  expect(nextFailure).toHaveBeenCalledOnce();
  expect(loadModel).toHaveBeenCalledTimes(1);
  expect(signal?.aborted).toBe(true);
  const disposeGeometry = vi.fn();
  const disposeMaterial = vi.fn();
  finish({
    scene: {
      traverse: (visit: (object: unknown) => void) =>
        visit({
          isMesh: true,
          geometry: { dispose: disposeGeometry },
          material: { dispose: disposeMaterial },
        }),
    },
  });
  await Promise.resolve();
  expect(disposeGeometry).toHaveBeenCalledOnce();
  expect(disposeMaterial).toHaveBeenCalledOnce();
});
