import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { gmBuildArtifacts } from '@gm/sdk/vite';
import { defineConfig } from 'vite';

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  plugins: [
    gmBuildArtifacts({
      manifest: JSON.parse(readFileSync(path('./gm.manifest.json'), 'utf8')),
      designDir: path('./design/'),
      assetsLockFile: path('./assets.lock.json'),
      creditsFile: path('./CREDITS.md'),
    }),
  ],
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
});
