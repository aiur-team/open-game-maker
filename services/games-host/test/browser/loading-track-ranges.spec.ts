import { serve, type ServerType } from '@hono/node-server';
import { expect, test } from '@playwright/test';
import { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { handle, type Bucket, type Edge } from '../../../games-cdn/src/index.js';
import { markComplete } from '../../src/layout.js';
import { createApp } from '../../src/server.js';
import { startTestServer, type TestServer } from './helpers/parent-server.js';

/*
 * #4416: the app reads a loading track in parts, and takes the whole length from the first part's Content-Range. The app
 * runs on another origin than the games Worker and games-host, where a browser hides Content-Range unless the answer
 * exposes it, and the app then downloads the whole track. Only a real browser on two origins shows that.
 */
const SECRET = 'a-test-secret-of-at-least-32-bytes!!';
const TRACK = Buffer.alloc(300_000, 7);
const CARD = `${createHash('sha256').update(TRACK).digest('hex')}.mp3`;
const HEAD = 'bytes=0-131071';

function cardPass(): string {
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({ g: 'card', v: CARD, u: '', exp: now + 600 })).toString('base64url');
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
}

let reads = 0;
/** R2 over one file: a `bytes=a-b` part, as R2 cuts it. */
const bucket: Bucket = {
  async get(key, options) {
    if (key !== CARD) return null;
    reads += 1;
    const asked = /^bytes=(\d+)-(\d*)$/u.exec(options?.range?.get('range') ?? '');
    const offset = asked ? Number(asked[1]) : 0;
    const end = asked?.[2] ? Math.min(Number(asked[2]), TRACK.length - 1) : TRACK.length - 1;
    return {
      body: new Blob([TRACK.subarray(offset, end + 1)]).stream(),
      size: TRACK.length,
      ...(asked ? { range: { offset, length: end - offset + 1 } } : {}),
      httpMetadata: { contentType: 'audio/mpeg' },
      text: async () => '',
    };
  },
  head: async (key) => (key === CARD ? { size: TRACK.length } : null),
};

/** The edge keeps the whole answer, and cuts a part out of it, as Cloudflare's cache does. */
const work: Promise<unknown>[] = [];
function edgeCache(): Edge {
  const kept = new Map<string, { headers: Headers; bytes: Buffer }>();
  return {
    cache: {
      match: async (request) => {
        const entry = kept.get((request as Request).url);
        if (!entry) return undefined;
        const asked = /^bytes=(\d+)-(\d+)$/u.exec((request as Request).headers.get('range') ?? '');
        if (!asked) return new Response(new Uint8Array(entry.bytes), { headers: entry.headers });
        const [offset, end] = [Number(asked[1]), Math.min(Number(asked[2]), entry.bytes.length - 1)];
        const headers = new Headers(entry.headers);
        headers.set('Content-Range', `bytes ${offset}-${end}/${entry.bytes.length}`);
        headers.set('Content-Length', String(end - offset + 1));
        return new Response(new Uint8Array(entry.bytes.subarray(offset, end + 1)), { status: 206, headers });
      },
      put: async (address, answer) => {
        kept.set(String(address), { headers: answer.headers, bytes: Buffer.from(await answer.arrayBuffer()) });
      },
    },
    waitUntil: (task) => void work.push(task),
  };
}

async function listen(fetch: (request: Request) => Response | Promise<Response>): Promise<[ServerType, string]> {
  const server = serve({ fetch, hostname: '127.0.0.1', port: 0 });
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('server did not bind a TCP port');
  return [server, `http://127.0.0.1:${address.port}`];
}

test.describe('a loading track read in parts from another origin (#4416)', () => {
  let root: string;
  let worker: [ServerType, string];
  let host: [ServerType, string];
  let app: TestServer;

  test.beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ogm-loading-track-'));
    const build = join(root, 'demo', 'b1');
    await mkdir(join(build, 'media'), { recursive: true });
    await writeFile(join(build, 'index.html'), '<h1>demo</h1>');
    await writeFile(join(build, 'media', 'loading-music.mp3'), TRACK);
    await markComplete(build);
    const edge = edgeCache();
    const env = { BUCKET: bucket, PLAY_TOKEN_SECRET: SECRET, APP_ORIGINS: '' };
    worker = await listen((request) => handle(request, env, undefined, edge));
    const games = createApp({
      root,
      appOrigin: 'http://127.0.0.1',
      version: '0123456789abcdef0123456789abcdef01234567',
      uptimeSec: () => 1,
      workerScript: join(root, 'missing.js'),
      authorize: async () => true,
    });
    host = await listen((request) => games.fetch(request));
    app = await startTestServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><title>app</title>');
    });
  });

  test.afterAll(async () => {
    await app?.close();
    for (const [server] of [worker, host]) if (server) await new Promise((done) => server.close(done));
    await rm(root, { recursive: true, force: true });
  });

  test('reads the whole length from the first part, from the Worker and its edge, and from games-host', async ({
    page,
  }) => {
    await page.goto(app.origin);
    const urls = [
      `${worker[1]}/card/${CARD}?t=${cardPass()}`, // from R2
      `${worker[1]}/card/${CARD}?t=${cardPass()}`, // from the edge
      `${host[1]}/g/demo/b1/media/loading-music.mp3`,
    ];
    for (const [index, url] of urls.entries()) {
      expect(new URL(url).origin).not.toBe(app.origin);
      await Promise.all(work); // the edge has kept the whole track before the second read
      const before = reads;
      // As apps/web/src/lib/sound/music.ts reads the first part of a loading track.
      const read = await page.evaluate(
        async ([address, range]) => {
          const answer = await fetch(address!, { headers: { Range: range! } });
          return {
            status: answer.status,
            place: answer.headers.get('content-range'),
            bytes: (await answer.arrayBuffer()).byteLength,
          };
        },
        [url, HEAD],
      );
      expect(read).toEqual({ status: 206, place: `bytes 0-131071/${TRACK.length}`, bytes: 131_072 });
      if (index === 1) expect(reads).toBe(before);
    }
  });
});
