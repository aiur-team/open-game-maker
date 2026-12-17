import { describe, expect, it } from 'vitest';

import { transformJsLoopModules } from './transform.js';

const path = 'engine.ts';
const transform = (source: string, profile: Parameters<typeof transformJsLoopModules>[1][number]) =>
  transformJsLoopModules(new Map([[path, source]]), [profile]).get(path);

describe('JS-loop checked transforms', () => {
  it('replaces scoped sites and leaves lexically bound and wall-clock references intact', () => {
    const result = transform(
      `
      import { cancelAnimationFrame } from './vendor';
      function unrelated(requestAnimationFrame: () => void, performance: { now(): number }) {
        requestAnimationFrame(); return performance.now();
      }
      function withLocalWindow(window: { setTimeout(handler: () => void): number }) { window.setTimeout(onTick); }
      function draw() { drawCanvas(); }
      const ctx = new AudioContext();
      tone.connect(ctx.destination);
      addEventListener('keydown', listen);
      removeEventListener('keyup', listen);
      const first = performance.now() + Date.now();
      const pads = navigator.getGamepads();
      const rate = window.localStorage.getItem('rate');
      if (state.nativePause) pauseGame();
      requestAnimationFrame(() => { window.setTimeout(() => draw(), 0); });
      void ctx.resume();
      cancelAnimationFrame(1);
    `,
      {
        path,
        expect: {
          now: 1,
          requestAnimationFrame: 1,
          setTimeout: 1,
          addKeyListener: 1,
          removeKeyListener: 1,
          getGamepads: 1,
          audioContext: 1,
          audioDestination: 1,
          audioResume: 1,
          storage: 1,
          afterDraw: 1,
          nativePause: 1,
        },
        audioReceivers: ['ctx'],
        draw: 'draw',
        nativePause: 'state.nativePause',
      },
    );
    expect(result).toContain('__ogmJsLoopV1.clock.now() + Date.now()');
    expect(result).toContain('__ogmJsLoopV1.clock.requestAnimationFrame');
    expect(result).toContain('__ogmJsLoopV1.afterDraw(() => draw())');
    expect(result).toContain('__ogmJsLoopV1.audio.destination(ctx)');
    expect(result).toContain('if (false)');
    expect(result).toContain('return performance.now()');
    expect(result).toContain('window.setTimeout(onTick)');
    expect(result).toContain('cancelAnimationFrame(1)');
  });

  it.each([
    ['const next = requestAnimationFrame;', 'indirect clock or gamepad'],
    ['window["setTimeout"](draw, 0);', 'computed access to setTimeout'],
    ['document.addEventListener("keydown", key);', 'keyboard listeners must use'],
    ['navigator.serviceWorker.register("sw.js");', 'service workers are unsupported'],
  ])('rejects unsupported references in declared modules', (source, reason) => {
    expect(() => transform(source, { path, expect: {} })).toThrow(reason);
  });

  it.each([
    ['ctx?.resume();', 'audioResume'],
    ['ctx?.destination;', 'audioDestination'],
  ] as const)('rejects optional audio chains in %s', (source, operation) => {
    expect(() => transform(source, { path, audioReceivers: ['ctx'], expect: { [operation]: 1 } })).toThrow(
      `optional ${operation} is unsupported`,
    );
  });
});

describe('JS-loop checked transforms', () => {
  it('keeps profiling clocks native and checks the explicit worker, alias and PWA sites', () => {
    const result = transform(
      `
      class Pwa { register() { navigator.serviceWorker.register('/sw.js'); } }
      class Chunks { update() { const t0 = performance.now(); use(t0); } }
      const AC = window.AudioContext;
      const ctx = new AC();
      const w = new Worker(new URL('./terrain.ts', import.meta.url), { type: 'module' });
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      game.draw(); game.drawPost();
      if (away) game.pause();
      if (touchPause()) game.pause();
    `,
      {
        path,
        disabledMethods: ['Pwa.register'],
        wallClockMethods: ['Chunks.update'],
        audioConstructors: ['AC'],
        workers: { './terrain.ts': 'terrain' },
        draw: ['game.draw', 'game.drawPost'],
        nativePause: ['if (away) game.pause();', 'touchPause()'],
        expect: {
          disabledMethod: 1,
          wallNow: 1,
          audioContext: 1,
          worker: 1,
          getGamepads: 2,
          afterDraw: 2,
          nativePause: 2,
        },
      },
    );
    expect(result).toContain('__ogmJsLoopV1.worker("terrain")');
    expect(result).toContain('const t0 = performance.now()');
    expect(result).toContain('__ogmJsLoopV1.audio.context()');
    expect(result).not.toContain('/sw.js');
    expect(result).not.toContain('if (away)');
    expect(result).toContain('if (false)');
    expect(result?.match(/\.afterDraw/g)).toHaveLength(2);
    expect(() => transform(`new Worker(new URL('/remote.js', import.meta.url));`, { path, expect: {} })).toThrow(
      'exact declared relative entry',
    );
    expect(() =>
      transform(`new Worker(new URL('./terrain.ts', import.meta.url), options);`, {
        path,
        expect: { worker: 1 },
        workers: { './terrain.ts': 'terrain' },
      }),
    ).toThrow('literal options');
  });

  it('names changed and unlisted sites', () => {
    expect(() => transform('requestAnimationFrame(draw);', { path, expect: { requestAnimationFrame: 2 } })).toThrow(
      'JS-loop transform engine.ts: requestAnimationFrame expected 2 sites, found 1',
    );
    expect(() => transform('localStorage.clear();', { path, expect: {} })).toThrow('storage expected 0 sites, found 1');
  });
});
