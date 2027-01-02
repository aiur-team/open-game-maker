/** Reverse proxies for one local stack that record every request a browser makes and the bytes each answer moved. */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

export type LoggedRequest = {
  at: 'app' | 'api' | 'games';
  method: string;
  path: string;
  status: number;
  bytes: number;
};

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

async function listen(server: Server): Promise<number> {
  await new Promise<void>((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  return (server.address() as AddressInfo).port;
}

/** Headers and body as they went over the wire, close enough for a budget: chunk framing is not counted. */
function forward(input: IncomingMessage, output: ServerResponse, upstream: string, log: (response: Moved) => void) {
  const target = new URL(upstream);
  const sent = request(
    { host: target.hostname, port: target.port, method: input.method, path: input.url, headers: input.headers },
    (response) => {
      let bytes = response.rawHeaders.join('').length + response.rawHeaders.length * 2;
      response.on('data', (chunk: Buffer) => (bytes += chunk.byteLength));
      response.on('close', () => log({ status: response.statusCode ?? 0, bytes }));
      output.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(output);
    },
  );
  output.on('close', () => sent.destroy());
  sent.on('error', () => (output.headersSent ? output.destroy() : output.writeHead(502).end()));
  input.pipe(sent);
}
type Moved = { status: number; bytes: number };

/**
 * `builtGamesOrigin` is the games origin compiled into the app: its scripts are served with this stack's own instead.
 * The app's files get the headers its host gives them: hashed ones are immutable and text is compressed. Its service
 * worker carries a build name, as `tools/deploy.sh` stamps it, and `deploy` puts the next one live.
 */
export async function startRequestLog(appDir: string, builtGamesOrigin: string) {
  const entries: LoggedRequest[] = [];
  const upstream = { api: '', games: '' };
  const root = resolve(appDir);
  const record = (at: LoggedRequest['at'], input: IncomingMessage) => (moved: Moved) =>
    entries.push({ at, method: input.method ?? '', path: input.url ?? '', ...moved });
  const games = createServer((input, output) => forward(input, output, upstream.games, record('games', input)));
  const gamesOrigin = `http://127.0.0.1:${await listen(games)}`;
  const packed = new Map<string, Buffer>();
  let build = 'first';
  const app = createServer((input, output) => {
    const path = new URL(input.url ?? '/', 'http://app.invalid').pathname;
    if (/^\/(?:api|auth|blobs)\//u.test(path)) return forward(input, output, upstream.api, record('api', input));
    const wanted = resolve(root, `.${path}`);
    const found = wanted.startsWith(root + sep) && existsSync(wanted) && statSync(wanted).isFile();
    const file = found ? wanted : join(root, 'index.html');
    const type = TYPES[extname(file)];
    const headers: Record<string, string> = {
      'content-type': type ?? 'application/octet-stream',
      'cache-control': found && path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    };
    const log = record('app', input);
    if (!type) {
      const size = statSync(file).size;
      output.writeHead(200, { ...headers, 'content-length': String(size) });
      createReadStream(file).pipe(output);
      return log({ status: 200, bytes: size });
    }
    let body = packed.get(file);
    if (!body) {
      const text = readFileSync(file, 'utf8').replaceAll(builtGamesOrigin, gamesOrigin);
      body = gzipSync(file === join(root, 'sw.js') ? text.replace('__BUILD__', build) : text);
      packed.set(file, body);
    }
    output.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': String(body.byteLength) });
    output.end(body);
    log({ status: 200, bytes: body.byteLength });
  });
  const appOrigin = `http://127.0.0.1:${await listen(app)}`;
  return {
    appOrigin,
    gamesOrigin,
    upstream,
    /** Puts an update of the app live. */
    deploy(name: string) {
      build = name;
      packed.clear();
    },
    /** Everything recorded since the last call. */
    take: () => entries.splice(0),
    async close() {
      for (const server of [app, games]) {
        server.closeAllConnections();
        await new Promise<void>((done) => server.close(() => done()));
      }
    },
  };
}
