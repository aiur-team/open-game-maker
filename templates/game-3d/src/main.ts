import { boot, RuntimeImpl } from '@gm/sdk/core';
import { createAssetLoader, pickTier } from '@gm/sdk/assets';
import { createRig, EditorCamera, RigSet, viewThree, type ThreeCameraRig } from '@gm/sdk/camera';
import { createRenderer, editorRings, type RendererHandle } from '@gm/sdk/three';
import { SDK_PROTOCOL } from '@ogm/contracts/bridge';
import { OrthographicCamera, type Camera } from 'three';

import { createGame, type GameSave, type LevelDesign } from './game.js';
import { carriedBy, startMusic } from './music.js';
import { frameAll } from './place-view.js';
import { createPlayCamera } from './play-camera.js';
import { DEFAULT_PLAN, reach } from './plan.js';
import { createScene, type SceneHandle } from './scene.js';
import { attachScenery } from './scenery.js';
import { drawWalkers } from './walkers.js';

/* The games host's offline cache worker. It registers from the bundle: the host's CSP refuses inline scripts. */
try {
  navigator.serviceWorker?.register('/game-cache.js', { scope: '/g/' }).catch(() => undefined);
} catch {
  /* no service worker support */
}

declare const __GM_BUILD__: 'draft' | 'test' | 'published';

function installStandaloneHost(): () => void {
  if (window.parent !== window) return () => undefined;
  let port: MessagePort | undefined;
  const onHello = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin || typeof event.data !== 'string') return;
    let message: { t?: string; payload?: { manifest?: unknown } };
    try {
      message = JSON.parse(event.data) as typeof message;
    } catch {
      return;
    }
    if (message.t !== 'hello' || !message.payload?.manifest) return;
    window.removeEventListener('message', onHello);
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = () => undefined;
    port.start();
    window.postMessage(
      JSON.stringify({
        v: 1,
        id: 'template-host-hello',
        t: 'hello',
        payload: { protocol: SDK_PROTOCOL, capabilities: [], mode: 'test', build: __GM_BUILD__, playerIndex: 0 },
      }),
      window.location.origin,
      [channel.port2],
    );
  };
  window.addEventListener('message', onHello);
  return () => {
    window.removeEventListener('message', onHello);
    port?.close();
  };
}

async function start() {
  document.documentElement.dataset.bootStage = 'handshake';
  const closeStandaloneHost = installStandaloneHost();
  let runtime: RuntimeImpl<LevelDesign, GameSave> | undefined;
  let rendererHandle: RendererHandle | undefined;
  let sceneHandle: SceneHandle | undefined;
  let cameraRigs: RigSet | undefined;
  let editorCamera: EditorCamera | undefined;
  let stopViewport: (() => void) | undefined;
  let stopPlayers: (() => void) | undefined;
  let stopScenery: (() => void) | undefined;
  let onWindowResize: (() => void) | undefined;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    closeStandaloneHost();
    for (const stop of [stopViewport, stopPlayers, stopScenery]) stop?.();
    if (onWindowResize) window.removeEventListener('resize', onWindowResize);
    cameraRigs?.dispose();
    editorCamera?.dispose();
    sceneHandle?.dispose();
    rendererHandle?.dispose();
  };

  try {
    const controller = createGame();
    const tier = pickTier();
    runtime = (await boot(controller.module, {
      build: __GM_BUILD__,
      headless: true,
      hostOrigin: window.parent === window ? window.location.origin : undefined,
    })) as RuntimeImpl<LevelDesign, GameSave>;
    runtime.hooks.ready = false;
    const loader = createAssetLoader({
      manifestUrl: new URL('assets/manifest.json', location.href).toString(),
      planUrl: new URL('assets/cache-plan.json', location.href).toString(),
      tier,
      send: runtime.send,
      channel: runtime.build,
    });
    await loader.prepare();
    controller.setSceneryAssetValidator(carriedBy(loader));
    const updateMusic = startMusic(runtime.host, loader, () => controller.design().globals['sound.music']);
    const isSceneryImage = (id: string) => {
      try {
        return /\.(?:png|jpe?g|webp)(?:\?|$)/i.test(loader.resolve(id).url);
      } catch {
        return false;
      }
    };
    controller.setSceneryImageValidator(isSceneryImage);
    document.documentElement.dataset.bootStage = 'runtime';

    const canvas = document.querySelector<HTMLCanvasElement>('#game');
    if (!canvas) throw new Error('game canvas is missing');
    rendererHandle = createRenderer(canvas, {
      tier,
      preserveDrawingBuffer: __GM_BUILD__ === 'test',
      onContextLost: () => {
        runtime?.clock.pause();
        runtime?.instance.pause();
      },
    });
    sceneHandle = createScene(DEFAULT_PLAN);
    let plan = DEFAULT_PLAN;
    const playCamera = createPlayCamera(plan);
    const frameEditorCamera = () => editorCamera && frameAll(editorCamera.camera as OrthographicCamera, canvas, plan);
    const offPlace = controller.onPlace((next, drawing) => {
      plan = next;
      playCamera.setPlan(plan);
      sceneHandle?.setPlan(plan, drawing);
      if (!drawing) frameEditorCamera(); // The picture stands still while the creator changes it.
    });
    loader.attachRenderer(rendererHandle.renderer);
    const syncWalkers = drawWalkers(sceneHandle.scene);
    const scenery = attachScenery(sceneHandle.scene, loader, 2 * reach(plan));
    const offDesign = controller.onDesignChange((design) => {
      updateMusic();
      void scenery.update(design).catch((error: unknown) => console.error('scenery update failed', error));
    });
    stopScenery = () => {
      offDesign();
      offPlace();
      scenery.dispose();
    };
    await scenery.update(controller.design());
    cameraRigs = new RigSet(
      () =>
        createRig(
          controller.module.manifest.view,
          '3d',
          { three: { scene: sceneHandle!.scene, viewport: () => ({ width: canvas.width, height: canvas.height }) } },
          { manifestInputs: { keyboard: controller.module.manifest.controlBindings } },
        ),
      undefined,
      runtime.localPlayerIndex,
    );
    let appliedCamera = '';
    /* Edit mode obeys bridge `editor.camera` (follow tracks the target, free pans/zooms); play comes close to the place. */
    const viewCamera = (): Camera => {
      const command = runtime?.mode === 'edit' ? (controller.camera() ?? { mode: 'free' as const }) : undefined;
      if (!command) {
        editorCamera?.dispose();
        editorCamera = undefined;
        appliedCamera = '';
        return playCamera.frame((cameraRigs!.active as ThreeCameraRig).camera);
      }
      if (!editorCamera) {
        const camera = frameAll(new OrthographicCamera(-1, 1, 1, -1, 0.1, 200), canvas, plan);
        editorCamera = new EditorCamera({ camera, canvas, view: 'iso' });
      }
      const { mode, target } = command;
      const key = `${mode}:${target ?? ''}`;
      if (key !== appliedCamera) {
        if (mode === 'follow') {
          const camera = editorCamera.camera as OrthographicCamera;
          camera.zoom = 1;
          camera.updateProjectionMatrix();
        }
        editorCamera.follow(mode === 'follow' ? { position: () => controller.followPosition(target) } : undefined);
        appliedCamera = key;
      }
      editorCamera.update();
      return editorCamera.camera;
    };
    const attachedPlayers = new Set<number>();
    const attachPlayers = () => {
      for (const player of Object.values(controller.state().players)) {
        if (attachedPlayers.has(player.playerIndex)) continue;
        const id = player.id;
        const position = () => controller.position(id) ?? [0, 0, 0];
        const rig = cameraRigs!.attach(player.playerIndex, { position }) as ThreeCameraRig;
        playCamera.attach(rig.camera, position);
        attachedPlayers.add(player.playerIndex);
      }
    };
    attachPlayers();
    sceneHandle.setCamera(viewCamera());
    runtime.attachInput({
      canvas,
      mapping: cameraRigs.active.inputMapping,
      mapFrame: (frame) => (cameraRigs?.for(frame.playerIndex) as ThreeCameraRig | undefined)?.mapInput(frame) ?? frame,
    });
    runtime.onStep((dt, frames) => {
      attachPlayers();
      cameraRigs?.update(dt, frames);
      if (cameraRigs) sceneHandle?.setCamera(viewCamera());
    });
    stopPlayers = runtime.onNet((type, payload) => {
      if (type !== 'net.players') return;
      const local = (payload as { local?: unknown }).local;
      if (typeof local === 'number') cameraRigs?.setLocalPlayerIndex(local);
    });
    controller.attachScene({
      pick: (x, y) => [...sceneHandle!.pick(x, y), ...(scenery.isPainted() ? scenery.pick(x, y) : [])],
      screenToWorld: (x, y, selected, prefab) =>
        scenery.isPainted() &&
        (prefab
          ? prefab.startsWith('scenery:') && isSceneryImage(prefab.slice('scenery:'.length))
          : !selected || scenery.screen(selected))
          ? scenery.project(x, y)
          : sceneHandle!.screenToWorld(x, y),
      worldToScreen: (id) => scenery.screen(id) ?? sceneHandle!.worldToScreen(id),
      setView: (view) => viewThree(viewCamera() as OrthographicCamera, view),
      drawRings: editorRings({ scene: sceneHandle.scene, camera: () => sceneHandle!.camera }).drawRings,
    });
    controller.attachSteps(runtime);
    runtime.setRenderInfoProvider(rendererHandle.info);

    const resize = (width: number, height: number, dpr: number) => {
      rendererHandle?.resize(width, height, dpr);
      sceneHandle?.resize(width, height);
      playCamera.resize(width, height, runtime!.host.viewport.current().safe);
      scenery.resize(width, height);
      frameEditorCamera();
    };
    const viewport = runtime.host.viewport.current();
    resize(viewport.w || window.innerWidth, viewport.h || window.innerHeight, viewport.dpr || window.devicePixelRatio);
    stopViewport = runtime.host.viewport.onChange((next) => resize(next.w, next.h, next.dpr));
    onWindowResize = () => resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
    window.addEventListener('resize', onWindowResize);

    runtime.onFrame(() => {
      sceneHandle?.setCamera(viewCamera());
      sceneHandle?.sync(controller.state());
      syncWalkers(controller.walkers());
      if (sceneHandle) scenery.draw(sceneHandle.camera.position.x, sceneHandle.camera.position.z);
      if (rendererHandle && sceneHandle) rendererHandle.renderer.render(sceneHandle.scene, sceneHandle.camera);
    });
    sceneHandle.sync(controller.state());
    const { dt, tick } = runtime.clock;
    const still = { tick, source: 'keyboard' as const, actions: {} };
    cameraRigs.update(
      dt,
      [...attachedPlayers].map((playerIndex) => ({ playerIndex, ...still })),
    );
    document.documentElement.dataset.bootStage = 'compile';
    await rendererHandle.compile(sceneHandle.scene, sceneHandle.camera);
    runtime.render();
    runtime.hooks.ready = true;
    document.documentElement.dataset.bootStage = 'ready';
    if (__GM_BUILD__ !== 'test') runtime.startLiveLoop();
    runtime.addCleanup(cleanup);
  } catch (error) {
    try {
      runtime?.dispose();
    } catch {
      // Preserve the startup error; resource cleanup below remains best effort.
    }
    cleanup();
    throw error;
  }
}

void start().catch((error: unknown) => {
  document.documentElement.dataset.bootStage = `error:${String(error)}`;
  throw error;
});
