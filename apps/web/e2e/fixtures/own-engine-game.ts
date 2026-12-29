import { bootExternalGame, type ExternalGameContext } from '@gm/sdk/external';

/*
 * A game with an engine of its own: it draws in its own animation frames, on a WebGL canvas that does not keep its
 * picture, and never tells the SDK. As many engines do, it stands still while paused but draws on.
 */
const canvas = document.querySelector('canvas')!;
const gl = canvas.getContext('webgl', { preserveDrawingBuffer: false })!;
const colours = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 1, 0],
] as const;

function draw(): void {
  gl.enable(gl.SCISSOR_TEST);
  colours.forEach(([red, green, blue], index) => {
    gl.scissor((index * canvas.width) / colours.length, 0, canvas.width / colours.length, canvas.height);
    gl.clearColor(red, green, blue, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  });
}

await bootExternalGame({
  build: 'published',
  hostOrigin: new URL(document.referrer).origin,
  manifest: {
    id: 'own-engine',
    sdk: '*',
    title: 'Own engine',
    inputs: { actions: { go: 'button' } },
    presentation: { orientation: 'any', minLogical: { w: 160, h: 90 }, fit: 'responsive' },
    view: 'side',
    dimension: '2d',
    capabilities: [],
    palette: { categories: [], items: [] },
    tools: [],
    gizmos: {},
    grid: { size: 16, units: 'px' },
    saves: false,
    overrides: { aliases: {}, retired: [] },
  },
  adapter: {
    start(context: ExternalGameContext) {
      const frame = () => {
        if (context.signal.aborted) return;
        draw();
        context.firstFrame();
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    pause() {},
    resume() {},
    dispose() {},
    input: { bindings: { go() {} }, disableNativeReaders: () => () => {}, release() {} },
  },
});
