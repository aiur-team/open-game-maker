import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type RequestListener,
  type Server,
} from 'node:http';
import { request } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { startLocalWorker } from './local-worker.js';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const headersFile = path('../../../apps/web/public/_headers');

const APP_HTML = [
  '<!doctype html><html lang="en"><head>',
  '<meta charset="UTF-8" />',
  '<meta property="og:url" content="https://weaver.makeopen.games/" />',
  '<meta property="og:title" content="Open Game Maker" />',
  '<meta property="og:image" content="https://weaver.makeopen.games/default.png" />',
  '<meta property="og:video" content="https://weaver.makeopen.games/default.mp4" />',
  '<title>Open Game Maker</title>',
  '<link rel="canonical" href="https://weaver.makeopen.games/" />',
  '</head><body><div id="root"></div></body></html>',
].join('');

const site = mkdtempSync(join(tmpdir(), 'ogm-app-preview-site-'));
mkdirSync(dirname(join(site, 'index.html')), { recursive: true });
writeFileSync(join(site, 'index.html'), APP_HTML);
writeFileSync(
  join(site, '_headers'),
  readFileSync(headersFile, 'utf8').replace(/^\/\*\n/mu, (rule) => rule + readFileSync(path('../_headers'), 'utf8')),
);
copyFileSync(path('../_redirects'), join(site, '_redirects'));

type Seen = { method: string; url: string; headers: IncomingHttpHeaders };
const seen: Seen[] = [];
let answer: RequestListener | undefined;
let api: Server;
let worker: Awaited<ReturnType<typeof startLocalWorker>>;

beforeAll(async () => {
  api = createServer((req, res) => {
    seen.push({ method: req.method!, url: req.url!, headers: req.headers });
    if (answer) return answer(req, res);
    res
      .writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      .end('{"error":"not_found"}');
  });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const apiOrigin = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  worker = await startLocalWorker({ assets: site, apiOrigin });
}, 90_000);

afterAll(async () => {
  await worker?.close();
  api?.closeAllConnections();
  api?.close();
  rmSync(site, { force: true, recursive: true });
});

beforeEach(() => {
  seen.length = 0;
  answer = undefined;
});

async function get(target: string, headers: Record<string, string> = {}) {
  const { hostname, port } = new URL(worker.origin);
  const req = request({
    hostname,
    port,
    path: target,
    method: 'GET',
    headers: { host: 'app.example.test', ...headers },
    agent: false,
    rejectUnauthorized: false,
  });
  const res = await new Promise<IncomingMessage>((resolve, reject) =>
    req.on('error', reject).on('response', resolve).end(),
  );
  let body = '';
  for await (const chunk of res) body += chunk;
  return { status: res.statusCode!, headers: res.headers, body };
}

function stableHeaders(headers: IncomingHttpHeaders): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([name]) => name.toLowerCase() !== 'date')
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

it('rewrites Open Graph tags for public game links without any video tag, leaving other routes untouched', async () => {
  const thumb = 'https://games.example.test/card/aaaa.jpg?t=pass';
  answer = (req, res) => {
    if (req.url === '/api/v1/link-preview/game/g_pub' || req.url === '/api/v1/link-preview/play/sky-run') {
      res
        .writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        .end(JSON.stringify({ kind: 'game', title: 'Sky Run', image: thumb, imageType: 'image/jpeg' }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not_found"}');
  };

  for (const target of ['/g/g_pub', '/g/g_pub/play', '/play/sky-run', '/sky-run/build/12bc34']) {
    const response = await get(target, { cookie: 'ogm.session=secret' });
    expect(response.status).toBe(200);
    expect(response.body).toContain('<title>Sky Run</title>');
    expect(response.body).toContain('<meta property="og:title" content="Sky Run" />');
    expect(response.body).toContain(`<meta property="og:image" content="${thumb}" />`);
    expect(response.body).toContain('<meta property="og:image:width" content="1200" />');
    expect(response.body).toContain('<meta property="og:image:height" content="630" />');
    expect(response.body).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(response.body).not.toContain('og:video');
    expect(response.body).not.toContain('Open Game Maker');
    expect(response.body).not.toContain('rel="canonical"');
  }
  // Visitor cookies are never forwarded to the public preview endpoint.
  expect(seen.every((call) => call.headers.cookie === undefined)).toBe(true);

  // Other addresses keep today's preview and never call the preview API.
  seen.length = 0;
  for (const other of ['/all', '/signin', '/g/g_pub/releases', '/welcome', '/join']) {
    const response = await get(other);
    expect(response.status).toBe(200);
    expect(response.body).toBe(APP_HTML);
  }
  expect(seen).toEqual([]);
});

it('rewrites room links with Join and play invitations on both /welcome and /join', async () => {
  const thumb = 'https://games.example.test/card/bbbb.jpg?t=pass';
  answer = (req, res) => {
    const code = req.headers['x-ogm-preview-code'];
    if (req.url === '/api/v1/link-preview/invite?surface=join' && (code === 'room-tok-1' || code === '12bc34')) {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ kind: 'room', title: 'Arena Clash', image: thumb, imageType: 'image/jpeg' }));
      return;
    }
    if (
      (req.url === '/api/v1/link-preview/invite?surface=welcome' ||
        req.url === '/api/v1/link-preview/invite?surface=join') &&
      code === 'play-tok-1'
    ) {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ kind: 'play', title: 'Secret Island', image: thumb, imageType: 'image/jpeg' }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not_found"}');
  };

  const room = await get('/join/room-tok-1');
  expect(room.status).toBe(200);
  expect(room.headers['cache-control']).toBe('no-store');
  expect(room.body).toContain('<title>Join Arena Clash</title>');
  expect(room.body).toContain('<meta property="og:title" content="Join Arena Clash" />');
  expect(room.body).toContain(`<meta property="og:image" content="${thumb}" />`);
  expect(room.body).not.toContain('room-tok-1');
  expect(room.body).not.toContain('og:video');

  const short = await get('/blobs/join/12bc34');
  expect(short.headers['cache-control']).toBe('no-store');
  expect(short.body).toContain('<title>Join Arena Clash</title>');
  expect(short.body).toContain(`<meta property="og:image" content="${thumb}" />`);
  expect(short.body).not.toContain('12bc34');

  for (const target of ['/welcome?invite=play-tok-1', '/join/play-tok-1']) {
    const invite = await get(target);
    expect(invite.status).toBe(200);
    expect(invite.headers['cache-control']).toBe('no-store');
    expect(invite.body).toContain('<title>Secret Island</title>');
    expect(invite.body).toContain('<meta property="og:title" content="Secret Island" />');
    expect(invite.body).toContain(`<meta property="og:image" content="${thumb}" />`);
    expect(invite.body).not.toContain('play-tok-1');
  }

  // Codes never appear in the upstream API URL.
  expect(
    seen.every(
      (call) => !call.url.includes('room-tok-1') && !call.url.includes('play-tok-1') && !call.url.includes('12bc34'),
    ),
  ).toBe(true);
});

it('keeps code-bearing previews isolated from bare links and matches private-no-code to unknown-id in full', async () => {
  const thumb = 'https://games.example.test/card/cccc.jpg?t=pass';
  answer = (req, res) => {
    if (
      req.url === '/api/v1/link-preview/invite?surface=welcome' &&
      req.headers['x-ogm-preview-code'] === 'priv-code'
    ) {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ kind: 'play', title: 'Hidden Gem', image: thumb, imageType: 'image/jpeg' }));
      return;
    }
    res
      .writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      .end('{"error":"not_found"}');
  };

  // Prime cache via valid invitation for the private game.
  const invited = await get('/welcome?invite=priv-code');
  expect(invited.body).toContain('<meta property="og:title" content="Hidden Gem" />');

  // Bare link to the private game must NOT hit the cached invitation preview and must match an unknown id in full.
  const privateBare = await get('/g/g_private_only');
  const unknownBare = await get('/g/g_never_existed');
  expect(privateBare.status).toBe(200);
  expect(privateBare.body).toBe(APP_HTML);
  expect({
    status: privateBare.status,
    body: privateBare.body,
    headers: stableHeaders(privateBare.headers),
  }).toEqual({
    status: unknownBare.status,
    body: unknownBare.body,
    headers: stableHeaders(unknownBare.headers),
  });
});

it('escapes quotes, angle brackets, and ampersands in the game name', async () => {
  const tricky = `Tom & Jerry's "Best" <Game>`;
  const escaped = 'Tom &amp; Jerry&#39;s &quot;Best&quot; &lt;Game&gt;';
  answer = (req, res) => {
    if (req.url === '/api/v1/link-preview/game/g_escape') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ kind: 'game', title: tricky }));
      return;
    }
    res.writeHead(404).end();
  };

  const response = await get('/g/g_escape');
  expect(response.status).toBe(200);
  expect(response.body).toContain(`<title>${escaped}</title>`);
  expect(response.body).toContain(`<meta property="og:title" content="${escaped}" />`);
  expect(response.body).toContain(`<meta name="twitter:title" content="${escaped}" />`);
  expect(response.body).not.toContain('<Game>');
});

it('caches a preview answer for subsequent requests without calling the API again', async () => {
  answer = (req, res) => {
    if (req.url === '/api/v1/link-preview/game/g_cached') {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ kind: 'game', title: 'Cached Quest' }));
      return;
    }
    res.writeHead(404).end();
  };

  const first = await get('/g/g_cached');
  const second = await get('/g/g_cached');
  expect(first.body).toContain('<title>Cached Quest</title>');
  expect(second.body).toContain('<title>Cached Quest</title>');
  expect(seen.filter((call) => call.url === '/api/v1/link-preview/game/g_cached')).toHaveLength(1);
});

it('falls back to the app page immediately when the API is down and within 1 second when the API is slow', async () => {
  answer = (req) => req.socket.destroy();
  const down = await get('/g/g_down');
  expect([down.status, down.body]).toEqual([200, APP_HTML]);

  const timers: ReturnType<typeof setTimeout>[] = [];
  answer = (_req, res) => {
    timers.push(
      setTimeout(() => {
        if (!res.destroyed) {
          res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify({ kind: 'game', title: 'Too Late' }));
        }
      }, 2_500),
    );
  };
  const started = performance.now();
  const slow = await get('/g/g_slow');
  const elapsed = performance.now() - started;
  for (const timer of timers) clearTimeout(timer);
  expect([slow.status, slow.body]).toEqual([200, APP_HTML]);
  expect(elapsed).toBeLessThan(1_800);
});

it('never lets a person who opens the link wait for the preview', async () => {
  const browser = {
    'sec-fetch-mode': 'navigate',
    'user-agent': 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Safari/604.1',
  };
  expect((await get('/g/public-game', browser)).body).toBe(APP_HTML);
  expect(seen).toEqual([]);
  await get('/g/public-game', {
    ...browser,
    'user-agent': `${browser['user-agent']} facebookexternalhit/1.1 Twitterbot/1.0`,
  });
  expect(seen).toHaveLength(1);
});

it('shows the game behind a short link, and sends its code only in a header', async () => {
  answer = (req, res) => {
    const known = req.url === '/api/v1/link-preview/short' && req.headers['x-ogm-preview-code'] === '12bc34';
    res
      .writeHead(known ? 200 : 404, { 'content-type': 'application/json' })
      .end(JSON.stringify(known ? { kind: 'game', title: 'Sky Run' } : { error: 'not_found' }));
  };
  const response = await get('/s/12bc34');
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toContain('<title>Sky Run</title>');
  expect(response.body).not.toContain('12bc34');
  expect((await get('/s/00bb00')).body).toBe(APP_HTML);
});
