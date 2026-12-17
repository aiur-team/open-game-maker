import { onThreeRender } from './render-events.js';

/**
 * Calls `sample` on frames whose canvas holds a drawn picture. Once a game renders through Three, only its renders
 * count: a game that skips drawing a frame (Goblin Cellar waits on a GPU fence) leaves a cleared WebGL buffer, and a
 * blank sample would cost the bug report its 5 s and 10 s screenshots (#3038).
 */
export function onDrawnFrame(runtime: { onFrame(callback: () => void): () => void }, sample: () => void) {
  let rendersThree = false;
  const stopRuntime = runtime.onFrame(() => {
    if (!rendersThree) sample();
  });
  const stopRenderer = onThreeRender(() => {
    rendersThree = true;
    sample();
  });
  return () => {
    stopRuntime();
    stopRenderer();
  };
}
