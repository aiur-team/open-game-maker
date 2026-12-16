import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { frameBootstrap } from '../../../services/games-host/src/frame-bootstrap.js';

const contractsBrowser = createRequire(import.meta.url).resolve('@ogm/contracts/browser');
const zodBrowser = join(
  dirname(createRequire(new URL('../../sdk/package.json', import.meta.url)).resolve('zod/package.json')),
  'index.js',
);

export async function bundleFixture(entry: string, outfile: string) {
  await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    outfile,
    plugins: [
      {
        name: 'fixture browser contracts',
        setup(api) {
          api.onResolve({ filter: /^@ogm\/contracts$/ }, () => ({ path: contractsBrowser }));
          api.onResolve({ filter: /^zod$/ }, () => ({ path: zodBrowser }));
        },
      },
    ],
  });
}

export async function serveBootstrap(appOrigin: string) {
  const runtime = (
    await build({
      entryPoints: [fileURLToPath(new URL('../../host/src/frame-runtime.ts', import.meta.url))],
      bundle: true,
      write: false,
      format: 'iife',
      globalName: 'OGMFrameRuntime',
      platform: 'browser',
    })
  ).outputFiles[0]!.text;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers))
        if (typeof value === 'string') headers.set(key, value);
      const path = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (path.pathname !== '/frame-bootstrap/game/build/index.html' || request.method !== 'POST') {
        response.writeHead(404).end();
        return;
      }
      const incoming = new Request(`http://127.0.0.1${path.pathname}`, {
        method: 'POST',
        headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      void frameBootstrap(incoming, appOrigin, 'game', 'build', runtime)
        .then(async (result) => {
          result.headers.forEach((value, key) => response.setHeader(key, value));
          response.writeHead(result.status).end(await result.text());
        })
        .catch(() => response.writeHead(500).end());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    url: `${origin}/frame-bootstrap/game/build/index.html`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
