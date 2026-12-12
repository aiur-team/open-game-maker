import { installMiniRealm } from '../index.js';

type SpriteContext = { drawImage(image: ImageBitmap, x: number, y: number): void };
type FixtureResult = Awaited<ReturnType<typeof import('./game.js').runFixture>>;

const gameWindow = window;
const now = performance.now.bind(performance);
const canvas = document.querySelector('canvas')!;
const raw = canvas.getContext('2d', { willReadFrequently: true })!;
function refusedInstall(bundleUrl?: URL): string {
  try {
    installMiniRealm(canvas, { bundleUrl });
    return '';
  } catch (error) {
    return String(error);
  }
}

const invalidBundle = refusedInstall(new URL('sprite.png', import.meta.url));
const createBenchmarkContext = () => {
  const surface = document.createElement('canvas');
  surface.width = canvas.width;
  surface.height = canvas.height;
  const context = surface.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingEnabled = false;
  return context;
};
const native = createBenchmarkContext();
const realm = installMiniRealm(canvas, { bundleUrl: new URL('.', import.meta.url) });
const wrapped = realm.canvas.getContext('2d');
const secondInstall = refusedInstall();
const { runFixture } = await import('./game.js');
const { image, clockWorks, bridge, refused } = await runFixture(realm);

function pixel(x: number, y: number) {
  return [...raw.getImageData(x, y, 1, 1).data];
}

const spritesPerFrame = 500;
const framesPerSample = 60;
const sampleCount = 11;

function sample(context: SpriteContext, backing: CanvasRenderingContext2D): number {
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

function benchmark() {
  for (let warmup = 0; warmup < 3; warmup++) {
    sample(native, native);
    sample(wrapped, raw);
  }
  const timings = Array.from({ length: sampleCount }, (_, index) => {
    if (index % 2 === 0) {
      return { nativeMs: sample(native, native), shimMs: sample(wrapped, raw) };
    }
    const shimMs = sample(wrapped, raw);
    return { nativeMs: sample(native, native), shimMs };
  });
  const overhead = timings.map(({ shimMs, nativeMs }) => (shimMs / nativeMs - 1) * 100).sort((a, b) => a - b);
  return { timings, medianOverheadPercent: overhead[Math.floor(sampleCount / 2)] };
}

declare global {
  interface Window {
    __miniFixture: {
      clockWorks: boolean;
      bridge: FixtureResult['bridge'];
      refused: FixtureResult['refused'] & { invalidBundle: string; secondInstall: string };
      pixels: Record<string, number[]>;
      benchmark: () => ReturnType<typeof benchmark>;
    };
  }
}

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
  benchmark,
};
