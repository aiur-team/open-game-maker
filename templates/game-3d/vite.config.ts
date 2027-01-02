import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { AssetsLockSchema } from '@ogm/contracts/assets';
import { sceneryPalette, type SceneryPaletteItem } from '@gm/sdk/scenery';

import { gmBuildArtifacts, sceneryArtifact } from '@gm/sdk/vite';

import { manifest } from './src/manifest.js';

const lock = AssetsLockSchema.parse(
  JSON.parse(readFileSync(fileURLToPath(new URL('./assets.lock.json', import.meta.url)), 'utf8')),
);
const scenery = sceneryArtifact(
  fileURLToPath(new URL('.', import.meta.url)),
  fileURLToPath(new URL('./assets.lock.json', import.meta.url)),
);
const painted = scenery ? Boolean(JSON.parse(scenery).backdrop) : false;
const items: SceneryPaletteItem[] = lock.assets
  .filter((entry) => /\.(?:glb|gltf)$/i.test(entry.path) || (painted && /\.(?:png|jpe?g|webp)$/i.test(entry.path)))
  .map((entry) => {
    const name = (entry.id.split('/').at(-1) ?? entry.id).split('@')[0]!.replace(/[-_.]+/g, ' ');
    const category = /tree|bush|foliage/i.test(name)
      ? 'trees'
      : /rock|stone/i.test(name)
        ? 'rocks'
        : /water|stream|river/i.test(name)
          ? 'water'
          : 'props';
    return {
      assetId: entry.id,
      name,
      category,
      sha256: entry.sha256,
      ...(/\.(?:png|jpe?g|webp)$/i.test(entry.path) ? { tag: 'painted-sprite' } : {}),
    };
  });
const palette = sceneryPalette(items, lock.assets);
const buildManifest = {
  ...manifest,
  palette,
  gizmos: {
    ...manifest.gizmos,
    ...Object.fromEntries(palette.items.map((item) => [item.prefab, ['translate', 'rotateYaw']])),
  },
} satisfies typeof manifest;

export default defineConfig(({ mode }) => ({
  /* A game is served from a folder of its own, so the page loads its files from beside itself. */
  base: './',
  define: {
    __GM_SCENERY_PALETTE__: JSON.stringify(palette),
    __GM_PAINTED_SCENERY__: JSON.stringify(painted),
    __GM_BUILD__: JSON.stringify(mode === 'published' ? 'published' : mode === 'test' ? 'test' : 'draft'),
  },
  resolve: {
    alias: {
      pixelfx: fileURLToPath(new URL('../../third_party/pixelfx/src', import.meta.url)),
    },
  },
  plugins: [
    gmBuildArtifacts({
      manifest: buildManifest,
      designDir: fileURLToPath(new URL('./design/', import.meta.url)),
      assetsLockFile: fileURLToPath(new URL('./assets.lock.json', import.meta.url)),
      creditsFile: fileURLToPath(new URL('./CREDITS.md', import.meta.url)),
    }),
  ],
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1', port: 23173 },
  build: { target: 'es2022' },
}));
