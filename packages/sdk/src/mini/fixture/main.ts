import { installMiniRealm } from '../index.js';

type SpriteContext = { drawImage(image: ImageBitmap, x: number, y: number): void };
type FixtureResult = Awaited<ReturnType<typeof import('./game.js').runFixture>>;

const gameWindow = window;
const now = performance.now.bind(performance);
const canvas = document.querySelector('canvas')!;
const benchmarkMode = new URLSearchParams(location.search).has('benchmark');
// Match the native baseline's detached canvas before either backing store is created.
if (benchmarkMode) canvas.remove();
const raw = canvas.getContext('2d', { willReadFrequently: true })!;
function refusedInstall(bundleUrl?: URL): string {
  try {
    installMiniRealm(canvas, { bundleUrl });
    return '';
  } catch (error) {
    return String(error);
  }
}

const invalidBundle = benchmarkMode ? '' : refusedInstall(new URL('sprite.png', import.meta.url));
const createBenchmarkContext = () => {
  const surface = document.createElement('canvas');
  surface.width = canvas.width;
  surface.height = canvas.height;
  const context = surface.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingEnabled = false;
  return context;
};
const native = benchmarkMode ? createBenchmarkContext() : undefined;
const realm = installMiniRealm(canvas, { bundleUrl: new URL('.', import.meta.url) });

function pixel(x: number, y: number) {
  return [...raw.getImageData(x, y, 1, 1).data];
}

const spritesPerFrame = 500;
// Many short samples: a busy machine only ever adds time, so each side's fastest ones run undisturbed (#3713).
// The page's timer steps in 0.1 ms, about 2% of one sample. Averaging several fastest samples evens that out.
const framesPerSample = 4;
const sampleCount = 400;
const fastestCount = 20;
const warmupCount = 40;

function sample(context: SpriteContext, backing: CanvasRenderingContext2D, image: ImageBitmap): number {
  const started = now();
  for (let frame = 0; frame < framesPerSample; frame++) {
    for (let sprite = 0; sprite < spritesPerFrame; sprite++) {
      context.drawImage(image, (sprite * 13 + frame) % 303, (sprite * 29 + frame) % 223);
    }
    // Flush deferred draw calls equally for both software canvases.
    backing.getImageData(0, 0, 1, 1);
  }
  return now() - started;
}

function benchmark(native: CanvasRenderingContext2D, wrapped: SpriteContext, image: ImageBitmap) {
  if (canvas.isConnected || native.canvas.isConnected) {
    throw new Error('Mini benchmark requires two detached canvases');
  }
  for (let warmup = 0; warmup < warmupCount; warmup++) {
    sample(native, native, image);
    sample(wrapped, raw, image);
  }
  const timings = Array.from({ length: sampleCount }, (_, index) => {
    if (index % 2 === 0) {
      return { nativeMs: sample(native, native, image), shimMs: sample(wrapped, raw, image) };
    }
    const shimMs = sample(wrapped, raw, image);
    return { nativeMs: sample(native, native, image), shimMs };
  });
  const fastest = (values: number[]) =>
    values
      .sort((a, b) => a - b)
      .slice(0, fastestCount)
      .reduce((sum, value) => sum + value, 0) / fastestCount;
  const fastestShimMs = fastest(timings.map(({ shimMs }) => shimMs));
  const fastestNativeMs = fastest(timings.map(({ nativeMs }) => nativeMs));
  return { timings, fastestShimMs, fastestNativeMs, overheadPercent: (fastestShimMs / fastestNativeMs - 1) * 100 };
}

declare global {
  interface Window {
    __miniFixture: {
      clockWorks: boolean;
      bridge: FixtureResult['bridge'];
      refused: FixtureResult['refused'] & { invalidBundle: string; secondInstall: string };
      pixels: Record<string, number[]>;
    };
    __miniBenchmark: () => ReturnType<typeof benchmark>;
  }
}

if (native) {
  // Warm both contexts with only the sprite workload. The functional fixture also draws a tinted atlas.
  const wrapped = realm.canvas.getContext('2d');
  const image = await realm.loadImage('sprite.png');
  gameWindow.__miniBenchmark = () => benchmark(native, wrapped, image);
} else {
  const secondInstall = refusedInstall();
  const { runFixture } = await import('./game.js');
  const { clockWorks, bridge, refused } = await runFixture(realm);
  gameWindow.__miniFixture = {
    clockWorks,
    bridge,
    refused: { ...refused, invalidBundle, secondInstall },
    pixels: {
      sprite: pixel(10, 10),
      croppedSprite: pixel(68, 7),
      rect: pixel(25, 3),
      bitmapGlyph: pixel(32, 2),
      transparentGlyphPixel: pixel(33, 2),
    },
  };
}
