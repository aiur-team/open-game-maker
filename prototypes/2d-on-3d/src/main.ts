import { createAssetLoader, pickTier } from '@gm/sdk/assets';
import { defaultInputMapping } from '@gm/sdk/camera';
import { boot, fitIntegerPixels, type BuildKind } from '@gm/sdk/core';
import { createRenderer } from '@gm/sdk/three';

import { connectPhaserLifecycle, game, getGameContext, cameraView } from '../../../templates/game-2d/src/game.js';
import { startMusic } from '../../../templates/game-2d/src/music.js';
import { installStandaloneHost } from '../../../templates/game-2d/src/standalone.js';
import { createLevelView } from './level-view.js';
import { manifest } from './manifest.js';
import { createSideCamera, PICTURE } from './side-camera.js';

/*
 * The level, rules, jump, controls and editor answers are the 2D starter's own files, unchanged. This folder replaces
 * only what Phaser did: drawing (level-view.ts), the camera (side-camera.ts) and this start.
 */
declare const __GM_BUILD__: BuildKind;
const query = new URLSearchParams(location.search);
const build: BuildKind = query.get('build') === 'published' ? 'published' : __GM_BUILD__;
/**
 * Everything stands on whole level pixels, so the game draws the small picture and the browser enlarges it, which is four
 * times less to draw on a phone. `?fine` draws at the size of the screen instead, which a turned camera needs.
 */
const isFine = query.has('fine') || query.has('turn');
/** To show a later camera change: the same level, lit, seen from this many degrees to the side. */
const turn = Number(query.get('turn') ?? 0);

async function start() {
  installStandaloneHost(build);
  const runtime = await boot(
    { ...game, manifest },
    {
      hostOrigin: window.parent === window ? location.origin : undefined,
      build,
      headless: build === 'test',
    },
  );
  runtime.hooks.ready = false;
  const loader = createAssetLoader({
    manifestUrl: new URL('assets/manifest.json', location.href).toString(),
    planUrl: new URL('assets/cache-plan.json', location.href).toString(),
    tier: pickTier(),
    send: runtime.send,
    channel: runtime.build,
  });
  await loader.prepare();
  const context = getGameContext();
  context.updateMusic = startMusic(runtime.host, loader, () => context.design.globals['sound.music']);
  context.editing = () => runtime.mode === 'edit';
  runtime.onStep((dt, frames) => context.advance(dt, frames));

  const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
  const renderer = createRenderer(canvas, { tier: pickTier(), antialias: false });
  const view = createLevelView(turn !== 0);
  const side = createSideCamera(() => context.design.globals['level.width']);
  const redraw = () => view.setLevel(context);
  redraw();

  context.view = {
    screenToWorld: (nx, ny) => [side.left() + nx * PICTURE.width, ny * PICTURE.height],
    worldToScreen: ([x, y]) => {
      const at = { x: (x - side.left()) / PICTURE.width, y: y / PICTURE.height };
      return at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1 ? at : null;
    },
  };

  let followed = '';
  const draw = () => {
    view.sync(context);
    const seen = cameraView(context);
    /* `free` keeps the picture where it is: the SDK's EditorCamera knows only views from above. */
    if (seen?.mode === 'follow') {
      if (seen.key === followed) side.follow(seen.position()[0]);
      else side.jumpTo(seen.position()[0]);
    }
    followed = seen?.key ?? '';
    if (turn) {
      const angle = (turn * Math.PI) / 180;
      const middle = side.left() + PICTURE.width / 2;
      side.camera.position.set(middle + Math.sin(angle) * 1000, 120, Math.cos(angle) * 1000);
      side.camera.lookAt(middle, -PICTURE.height / 2, 0);
    }
    renderer.renderer.render(view.scene, side.camera);
  };
  const fitted = fitIntegerPixels(canvas, PICTURE, (scale) => {
    if (scale < 1) return;
    const detail = isFine ? scale : 1;
    renderer.resize(PICTURE.width * detail, PICTURE.height * detail, 1);
    renderer.renderer.render(view.scene, side.camera);
  });
  canvas.setAttribute('data-gm-play-area', '');
  canvas.setAttribute('data-gm-play-area-aspect', String(PICTURE.width / PICTURE.height));

  runtime.attachInput({
    canvas,
    mapping: defaultInputMapping(manifest.view, { keyboard: manifest.controlBindings }),
  });
  connectPhaserLifecycle({
    pause: () => undefined,
    resume: () => undefined,
    restartScene: redraw,
    dispose() {
      fitted.dispose();
      view.dispose();
      renderer.dispose();
    },
  });
  runtime.setRenderInfoProvider(renderer.info);
  runtime.onFrame(draw);
  await renderer.compile(view.scene, side.camera);
  draw();
  runtime.hooks.ready = true;
}

void start();
