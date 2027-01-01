import { build } from 'esbuild';
import { copyFileSync, cpSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EFFEKSEER_WASM, effekseerRuntime } from './effekseer-runtime.mjs';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const entryPoints = {
  index: 'src/index.ts',
  achievements: 'src/achievements.ts',
  debug: 'src/test/image-draws.ts',
  analytics: 'src/analytics.ts',
  'assets/index': 'src/assets/index.ts',
  'audio/index': 'src/audio/index.ts',
  'audio/stream': 'src/audio/stream.ts',
  'camera/index': 'src/camera/index.ts',
  'core/index': 'src/core/index.ts',
  'feel/index': 'src/feel/index.ts',
  'external/index': 'src/external/index.ts',
  'fx/index': 'src/fx/index.ts',
  'hd2d/index': 'src/hd2d/index.ts',
  'hd2d/schemas': 'src/hd2d/schemas.ts',
  'input/index': 'src/input/index.ts',
  'iso/index': 'src/iso/index.ts',
  'mini/index': 'src/mini/index.ts',
  'lines/index': 'src/lines/index.ts',
  'motion/index': 'src/motion/index.ts',
  'looks/index': 'src/looks/index.ts',
  'looks/phaser': 'src/looks/phaser.ts',
  'looks/three': 'src/looks/three.ts',
  'menu/index': 'src/menu/index.ts',
  'nav/index': 'src/nav/index.ts',
  'owned-data/index': 'src/owned-data/index.ts',
  'phaser/index': 'src/phaser/index.ts',
  'playtest/index': 'src/playtest/index.ts',
  'proc/index': 'src/proc/index.ts',
  'saves/index': 'src/saves/index.ts',
  'scenery/index': 'src/scenery/index.ts',
  'shim-core/index': 'src/shim-core/index.ts',
  'shim-emscripten/index': 'src/shim-emscripten/index.ts',
  'shim-emscripten/love/runtime': 'src/shim-emscripten/love/runtime.ts',
  'shim-freeciv/index': 'src/shim-freeciv/index.ts',
  'shim-luanti/index': 'src/shim-luanti/index.ts',
  'shim-openrct2/index': 'src/shim-openrct2/index.ts',
  'shim-mgba/index': 'src/shim-mgba/index.ts',
  'shim-jsloop/index': 'src/shim-jsloop/index.ts',
  'test/index': 'src/test/index.ts',
  'three/index': 'src/three/index.ts',
  'vfx/index': 'src/vfx/index.ts',
};

/**
 * `src/index.ts` also hands out whole entries by name (`export * as three`). Bundled, such a name keeps everything of
 * that entry in every game that uses a part of it, Rapier for a game that only wants the renderer. So it stays an import.
 */
const wholeEntries = {
  name: 'whole-entries',
  setup({ onResolve }) {
    const root = resolve(packageRoot, 'src/index.ts');
    const files = new Set(Object.values(entryPoints));
    onResolve({ filter: /^\.\/.+\.js$/ }, ({ importer, path }) =>
      importer === root && files.has(path.replace('./', 'src/').replace(/js$/, 'ts'))
        ? { path, external: true }
        : undefined,
    );
  },
};

await build({
  absWorkingDir: packageRoot,
  entryPoints,
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  sourcemap: true,
  packages: 'external',
  alias: {
    pixelfx: resolve(packageRoot, '../../third_party/pixelfx/src'),
  },
  plugins: [effekseerRuntime, wholeEntries],
  chunkNames: 'chunks/[name]-[hash]',
  logLevel: 'info',
});

await build({
  absWorkingDir: packageRoot,
  entryPoints: { 'shim-jsloop/stage': 'src/shim-jsloop/stage.ts' },
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  packages: 'external',
  sourcemap: true,
  logLevel: 'info',
});

copyFileSync(EFFEKSEER_WASM, resolve(packageRoot, 'dist/vfx/effekseer.wasm'));
// TypeScript emits the Node-only stage. Keep its native sources beside it.
cpSync(resolve(packageRoot, 'src/shim-openrct2/native'), resolve(packageRoot, 'dist/shim-openrct2/native'), {
  recursive: true,
});
cpSync(resolve(packageRoot, 'src/shim-emscripten/native'), resolve(packageRoot, 'dist/shim-emscripten/native'), {
  recursive: true,
});
for (const directory of ['ogm-boot', 'vendor']) {
  cpSync(
    resolve(packageRoot, `src/shim-emscripten/love/${directory}`),
    resolve(packageRoot, `dist/shim-emscripten/love/${directory}`),
    { recursive: true },
  );
}
