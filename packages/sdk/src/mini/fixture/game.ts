import type { installMiniRealm } from '../shim.js';

function refusal(run: () => unknown): string {
  try {
    run();
    return '';
  } catch (error) {
    return String(error);
  }
}

async function imageRefusal(realm: ReturnType<typeof installMiniRealm>, path: string): Promise<string> {
  try {
    (await realm.loadImage(path)).close();
    return '';
  } catch (error) {
    return String(error);
  }
}

const documentCreation = refusal(() => document.createElement('div'));

export async function runFixture(realm: ReturnType<typeof installMiniRealm>) {
  const { canvas } = realm;
  const context = canvas.getContext('2d');
  const image = await realm.loadImage('sprite.png');
  const timestamp = await new Promise<number>((resolve) => requestAnimationFrame(resolve));

  context.drawImage(image, 2, 2);
  context.drawImage(image, 8, 8, 2, 2, 65, 4, 4, 4);
  context.fillStyle = '#d14b24';
  context.fillRect(24, 2, 4, 4);

  realm.registerBitmapFont(
    {
      family: 'ogm-pixel-8',
      size: 8,
      lineHeight: 10,
      ascent: 7,
      atlas: 'sprite.png',
      glyphs: { A: [0, 0, 2, 3, 0, 0, 3] },
    },
    image,
  );
  context.font = '8px ogm-pixel-8';
  context.textBaseline = 'top';
  context.fillStyle = '#136df9';
  context.fillText('A', 32, 2);

  const listener = () => {};
  document.addEventListener('visibilitychange', listener);
  document.removeEventListener('visibilitychange', listener);

  const closedImage = await realm.loadImage('sprite.png');
  closedImage.close();

  return {
    image,
    clockWorks: Number.isFinite(timestamp) && Number.isFinite(performance.now()),
    bridge: {
      referrer: document.referrer,
      visibilityState: document.visibilityState,
      hidden: document.hidden,
      timeOrigin: performance.timeOrigin,
    },
    refused: {
      documentCreation,
      textNode: refusal(() => new Text('browser DOM node')),
      option: refusal(() => new Option('browser form element')),
      filterRead: refusal(() => Reflect.get(context, 'filter')),
      filterWrite: refusal(() => Reflect.set(context, 'filter', 'blur(2px)')),
      css: refusal(() => CSS.supports('display', 'grid')),
      wasm: refusal(() => WebAssembly.validate(new Uint8Array())),
      webgl: refusal(() => Reflect.apply(canvas.getContext, canvas, ['webgl2'])),
      localStorage: refusal(() => Reflect.get(window, 'localStorage')),
      beacon: refusal(() => Reflect.get(navigator, 'sendBeacon')),
      translate: refusal(() => context.translate(0.5, 0)),
      scale: refusal(() => context.scale(1, 0.5)),
      closedSprite: refusal(() => context.drawImage(closedImage, 0, 0)),
      invalidPng: await imageRefusal(realm, 'not-a-png.png'),
      oversizedPng: await imageRefusal(realm, 'oversized.png'),
      parentPath: await imageRefusal(realm, '../sprite.png'),
      absolutePath: await imageRefusal(realm, '/mini/sprite.png'),
    },
  };
}
