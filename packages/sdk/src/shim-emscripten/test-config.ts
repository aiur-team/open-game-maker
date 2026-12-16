import type { EmscriptenNativeConfigV1 } from './config.js';

export const testConfig: EmscriptenNativeConfigV1 = {
  version: 1,
  sourceRevision: '1'.repeat(40),
  artifactSha256: '2'.repeat(64),
  files: { factory: 'fixture.mjs', wasm: 'fixture.wasm', data: 'fixture.data' },
  mount: 'runtime/sdl',
  stage: { sourceDir: 'compiled', publicDir: 'public' },
  canvasId: 'test-canvas',
  viewport: { width: 320, height: 180 },
  audio: 'sdl3',
  input: {
    jump: { kind: 'key', scancode: 44, keycode: 32 },
    confirm: { kind: 'pad-button', button: 0 },
    aim: { kind: 'pad-stick', xAxis: 0, yAxis: 1 },
    slide: { kind: 'pad-axis', axis: 2 },
  },
};
