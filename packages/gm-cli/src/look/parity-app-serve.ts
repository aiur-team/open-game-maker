import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { designFile } from './parity-design.js';
import { blobType } from './parity-design-blobs.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const LOCAL_FILES =
  /^\/(?:apps\/web\/design-parity\/(?:fonts|new-game-logo|editor-courtyard)|docs\/design\/ux-canvas\/project\/(?:prod|previews|assets)|prototypes\/ui\/editor-[a-z-]+\/assets|_blob)\/|^\/docs\/design\/ux-canvas\/project\/cellar-ui\.css$/;
/* The castle town is baked on the host and is not in the repository, so the boards' picture of it stands in. */
const TOWN_POSTER = /^\/town\/models\/bake\/poster-(?:portrait|landscape)\.webp$/;
/* So is the paper a game lies on until it draws; the game covers it. */
const PAPER = '/proto/demo/assets/img/paper-bg.png';
const TOWN_PICTURE = '/_blob/e7af61b610195a54addaee9173fe3a3e';

/** Serve the actual built app and only its registered SPA route, plus the local parity fonts and fixture images. */
export async function serveApp(
  root: string,
  dist: string,
  route: string,
): Promise<{ url: string; close(): Promise<void> }> {
  const base = realpathSync(dist);
  const routePath = new URL(route, 'http://127.0.0.1').pathname;
  const server = createServer((request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      let file: string;
      if (LOCAL_FILES.test(pathname)) file = designFile(root, pathname);
      else if (TOWN_POSTER.test(pathname) || pathname === PAPER) file = designFile(root, TOWN_PICTURE);
      else {
        const requested = pathname === routePath || pathname === '/' ? '/index.html' : pathname;
        file = realpathSync(join(base, requested));
        if (file !== base && !file.startsWith(base + sep)) throw new Error('outside app build');
        if (!statSync(file).isFile()) throw new Error('not a file');
      }
      if (file === join(base, 'index.html') && routePath !== '/') {
        // The title-only startup poster is removed by React before this route appears. Omit its preloads and
        // placeholder from the fixture so a non-title screen does not depend on the host-local title-town bake.
        const html = readFileSync(file, 'utf8')
          .replace(/<link\b(?=[^>]*href="\/town\/models\/bake\/poster-(?:portrait|landscape)\.webp")[^>]*>/g, '')
          .replace(/<picture id="initial-title-poster"[\s\S]*?<\/picture>/, '');
        response.writeHead(200, { 'content-type': 'text/html' }).end(html);
        return;
      }
      response.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? blobType(file) });
      pipeline(createReadStream(file), response, () => {});
    } catch {
      response.writeHead(404).end();
    }
  });
  if (!existsSync(join(base, 'index.html'))) throw new Error('app build has no index.html');
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
