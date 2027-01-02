import { fileURLToPath } from 'node:url';

import { gmBuildArtifacts } from '@gm/sdk/vite';
import { defineConfig } from 'vite';

import { manifest } from './src/manifest.js';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ mode }) => ({
  /* A game is served from a folder of its own, so the page loads its files from beside itself. */
  base: './',
  define: {
    __GM_BUILD__: JSON.stringify(mode === 'published' ? 'published' : mode === 'test' ? 'test' : 'draft'),
  },
  plugins: [
    gmBuildArtifacts({
      manifest,
      designDir: at('./design/'),
      assetsLockFile: at('./assets.lock.json'),
      creditsFile: at('./CREDITS.md'),
    }),
  ],
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
}));
