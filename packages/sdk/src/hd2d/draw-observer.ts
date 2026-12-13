import type { Hd2dTarget } from './create.js';

function visibleCanvas(canvas: HTMLCanvasElement | undefined): boolean {
  if (!canvas?.isConnected) return false;
  const rect = canvas.getBoundingClientRect();
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    rect.right <= 0 ||
    rect.bottom <= 0 ||
    rect.left >= innerWidth ||
    rect.top >= innerHeight
  )
    return false;
  for (let node: Element | null = canvas; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) === 0) return false;
  }
  return true;
}

/** Observe this scene's completed canvas draw, including any nested render passes. */
export function observeHd2dDraw(target: Hd2dTarget, callback: () => void): () => void {
  if ('three' in target) {
    const { renderer } = target.three;
    let scene: typeof target.three.scene | undefined = target.three.scene;
    let camera: typeof target.three.camera | undefined = target.three.camera;
    let onDraw: (() => void) | undefined = callback;
    if (typeof renderer.render !== 'function' || typeof renderer.getRenderTarget !== 'function') return () => {};
    const original = renderer.render;
    let active = true;
    let depth = 0;
    const wrapped: typeof renderer.render = (renderScene, renderCamera) => {
      const match =
        active &&
        depth === 0 &&
        renderScene === scene &&
        renderCamera === camera &&
        renderer.getRenderTarget() === null;
      depth += 1;
      try {
        original.call(renderer, renderScene, renderCamera);
        if (match && active && visibleCanvas(renderer.domElement)) onDraw?.();
      } finally {
        depth -= 1;
      }
    };
    renderer.render = wrapped;
    return () => {
      active = false;
      scene = undefined;
      camera = undefined;
      onDraw = undefined;
      if (renderer.render === wrapped) renderer.render = original;
    };
  }

  const scene = target.phaser.scene;
  const sceneEvents = scene.sys?.events;
  const gameEvents = scene.game?.events;
  if (!sceneEvents || !gameEvents) return () => {};
  let rendered = false;
  const onScene = () => {
    rendered = true;
  };
  const onGame = () => {
    if (!rendered) return;
    rendered = false;
    if (visibleCanvas(scene.game.canvas)) callback();
  };
  sceneEvents.on('render', onScene);
  gameEvents.on('postrender', onGame);
  return () => {
    sceneEvents.off('render', onScene);
    gameEvents.off('postrender', onGame);
  };
}
