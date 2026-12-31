import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import react from '@vitejs/plugin-react';
import { crossOriginIsolationHeaders, requestsIsolatedGameShell } from '@ogm/contracts';
import { defineConfig, type Connect, type Plugin } from 'vite';

import { screensBundle } from './vite.screens-bundle';

// The local dev server keeps its same-origin proxy.
// eslint-disable-next-line no-restricted-properties
const apiPort = process.env.OGM_API_PORT ?? '8787';
const apiTarget = `http://127.0.0.1:${apiPort}`;

// The frozen prototype remains the source of its showcase renderer. Vite
// bundles it for the app while the images stay at their public app paths.
function showcaseScenes(): Plugin {
  const id = '\0virtual:showcase-scenes';
  return {
    name: 'ogm-showcase-scenes',
    resolveId: (source) => (source === 'virtual:showcase-scenes' ? id : undefined),
    async load(source) {
      if (source !== id) return undefined;
      const scenes = await readFile(resolve(import.meta.dirname, '../../prototypes/studio-v0/scenes.js'), 'utf8');
      if (!scenes.includes('im.src = src;')) throw new Error('prototype scene asset URL pattern was not found');
      return scenes.replace('im.src = src;', "im.src = '/proto/' + src;");
    },
  };
}

// tools/town.sh stages the title town's bake files at public/town-bake/<content hash>/ (#3003), so they are served
// immutable; the app's poster URL names that hash. Without a staged town (CI) the old path stays.
function townBake(): string {
  try {
    return (
      readdirSync(resolve(import.meta.dirname, 'public/town-bake')).find((name) => /^[0-9a-f]{12}$/u.test(name)) ?? ''
    );
  } catch {
    return '';
  }
}
const TOWN_BAKE = townBake();

// index.html's first-paint poster names the same hashed folder as the bundle; the old path falls through to the SPA
// once the town is staged (#3306). deploy.sh checks every index.html reference with tools/check-index-refs.mjs.
export function townBakePoster(hash: string): Plugin {
  return {
    name: 'ogm-town-bake-poster',
    transformIndexHtml: (html) =>
      hash ? html.replaceAll('/town/models/bake/poster-', `/town-bake/${hash}/poster-`) : html,
  };
}

// public/theme-init.js asks the API on the page's own address before any script runs (#4977). A build whose API is at
// another address (VITE_API_ORIGIN) says so on the page, and then nothing is asked ahead.
export function apiElsewhere(): Plugin {
  let elsewhere = false;
  return {
    name: 'ogm-api-elsewhere',
    configResolved({ define, env }) {
      const defined: unknown = define?.['import.meta.env.VITE_API_ORIGIN'];
      const origin: unknown = typeof defined === 'string' ? JSON.parse(defined) : env.VITE_API_ORIGIN;
      elsewhere = typeof origin === 'string' && origin.trim() !== '';
    },
    transformIndexHtml: (html) => (elsewhere ? html.replace('<html ', '<html data-ogm-api-elsewhere ') : html),
  };
}

// The title town decompresses its own .gz files (models.bin.gz); Vite's static server would add Content-Encoding: gzip
// and the browser would decompress them first. Serve them as plain bytes, as Netlify does.
function rawTownGzip(): Plugin {
  const serve =
    (root: string): Connect.NextHandleFunction =>
    (req, res, next) => {
      const path = decodeURIComponent((req.url ?? '').split('?')[0]!);
      const file = resolve(root, `.${path}`);
      if (!/^\/town(-bake)?\//u.test(path) || !path.endsWith('.gz') || !file.startsWith(root + sep)) return next();
      readFile(file).then(
        (body) => {
          res.setHeader('Content-Type', 'application/gzip');
          res.end(body);
        },
        () => next(),
      );
    };
  return {
    name: 'ogm-raw-town-gzip',
    configureServer: (server) => void server.middlewares.use(serve(server.config.publicDir)),
    configurePreviewServer: (server) =>
      void server.middlewares.use(serve(resolve(server.config.root, server.config.build.outDir))),
  };
}

// Serve a separate copy of the static entry so the public site can opt in through path-based _headers.
function threadedStaticEntry(): Plugin {
  return {
    name: 'ogm-threaded-static-entry',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const index = bundle['index.html'];
        if (index?.type !== 'asset') throw new Error('missing built app shell');
        this.emitFile({ type: 'asset', fileName: '_threaded/index.html', source: index.source });
      },
    },
  };
}

function isolatedGameShell(): Plugin {
  const serve: Connect.NextHandleFunction = (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (
      /^\/_threaded(?:\/(?:index\.html)?)?$/u.test(url.pathname) ||
      requestsIsolatedGameShell(url.pathname, url.searchParams)
    ) {
      Object.entries(crossOriginIsolationHeaders).forEach(([name, value]) => res.setHeader(name, value));
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  };
  return {
    name: 'ogm-isolated-game-shell',
    configureServer: (server) => void server.middlewares.use(serve),
    configurePreviewServer: (server) => void server.middlewares.use(serve),
  };
}

export default defineConfig({
  plugins: [
    react(),
    townBakePoster(TOWN_BAKE),
    apiElsewhere(),
    rawTownGzip(),
    showcaseScenes(),
    screensBundle(resolve(import.meta.dirname, 'src/app/router.tsx')),
    isolatedGameShell(),
    threadedStaticEntry(),
  ],
  define: { __TOWN_BAKE__: JSON.stringify(TOWN_BAKE) },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': apiTarget,
      '/blobs/sha256/': apiTarget,
      '/auth': apiTarget,
    },
  },
  build: {
    // Maps stay in dist/ for local debugging; deploy.sh leaves them out of the payload (#3003).
    sourcemap: 'hidden',
    target: 'es2022',
    // A font inlined into the stylesheet would be downloaded by every visit, also where no screen shows it (#4015).
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'e2e/**/*.test.ts'],
    setupFiles: './src/test/setup.ts',
  },
});
