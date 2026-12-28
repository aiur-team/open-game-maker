import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  createServer,
  type ClientRequest,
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

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { parseHeaders } from '../../../apps/web/tools/preview-server.mjs';
import { startLocalWorker } from './local-worker.js';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const headersFile = path('../../../apps/web/public/_headers');
const rules = parseHeaders(readFileSync(headersFile, 'utf8')) as {
  pattern: string;
  headers: Record<string, string>;
}[];
const fileFor = (pattern: string) =>
  pattern === '/_threaded' ? pattern : pattern.replace(/\*$/u, 'sample-AbCd1234.bin');

const site = mkdtempSync(join(tmpdir(), 'ogm-app-site-'));
const put = (name: string, text: string) => {
  mkdirSync(dirname(join(site, name)), { recursive: true });
  writeFileSync(join(site, name), text);
};
for (const { pattern } of rules) if (pattern !== '/_threaded') put(fileFor(pattern), pattern);
for (const [name, title] of [
  ['index.html', 'APP'],
  ['_threaded/index.html', 'THREADED'],
  ['town/index.html', 'TOWN'],
  ['proto/index.html', 'PROTO'],
] as const)
  put(name, `<!doctype html><title>${title}</title>`);
put('ogm-build.json', '{"sha":"0000000000000000000000000000000000000001"}\n');
put('town-bake/0123456789ab/models.bin.gz', 'compressed bytes');
const TRACK = '0123456789'.repeat(10);
put('art/music/track.mp3', TRACK);
put('art/sfx/click.mp3', 'click');
put('art/musical.webp', 'picture');
// The deploy puts these two files in the build, with this Worker's own header in the rule for every page
// (apps/web/tools/deploy.sh --worker).
writeFileSync(
  join(site, '_headers'),
  readFileSync(headersFile, 'utf8').replace(/^\/\*\n/mu, (rule) => rule + readFileSync(path('../_headers'), 'utf8')),
);
copyFileSync(path('../_redirects'), join(site, '_redirects'));

type Seen = { method: string; url: string; headers: IncomingHttpHeaders; body: string };
const seen: Seen[] = [];
/** Set by a test that needs to answer by itself. */
let answer: RequestListener | undefined;
let api: Server;
let worker: Awaited<ReturnType<typeof startLocalWorker>>;
let marker: Awaited<ReturnType<typeof startLocalWorker>>;

beforeAll(async () => {
  api = createServer((req, res) => {
    if (answer) return answer(req, res);
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"from":"api"}');
    });
  });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const apiOrigin = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  [worker, marker] = await Promise.all([
    startLocalWorker({ assets: site, apiOrigin }),
    startLocalWorker({ assets: site, apiOrigin, script: path('worker-ran.ts') }),
  ]);
}, 90_000);
afterAll(async () => {
  await Promise.all([worker?.close(), marker?.close()]);
  api?.closeAllConnections();
  api?.close();
  rmSync(site, { force: true, recursive: true });
});
beforeEach(() => {
  seen.length = 0;
  answer = undefined;
});

type Options = { method?: string; headers?: Record<string, string> };
/** node:https sends the path as written; fetch would tidy it first. */
function open(origin: string, target: string, { method = 'GET', headers = {} }: Options = {}) {
  const { hostname, port } = new URL(origin);
  const req: ClientRequest = request({
    hostname,
    port,
    path: target,
    method,
    headers: { host: 'app.example.test', ...headers },
    agent: false,
    rejectUnauthorized: false,
  });
  const response = new Promise<IncomingMessage>((resolve, reject) => req.on('error', reject).on('response', resolve));
  return { req, response };
}
async function send(origin: string, target: string, options?: Options & { body?: string }) {
  const { req, response } = open(origin, target, options);
  req.end(options?.body);
  const res = await response;
  let body = '';
  for await (const chunk of res) body += chunk;
  return { status: res.statusCode!, headers: res.headers, body };
}
const get = (target: string, headers?: Record<string, string>) => send(worker.origin, target, { headers });

describe('static files', () => {
  it.each(rules)('applies the _headers rule for $pattern', async ({ pattern, headers }) => {
    const response = await get(fileFor(pattern));
    expect(response.status).toBe(200);
    for (const [name, value] of Object.entries(headers)) expect(response.headers[name.toLowerCase()]).toBe(value);
  });

  it('tells the browser to use https for a year, on pages and files', async () => {
    for (const target of ['/', '/settings/account', '/sw.js', '/ogm-build.json'])
      expect((await get(target)).headers['strict-transport-security']).toBe('max-age=31536000');
  });

  // The home screen frames /town/index.html, and the app's service worker cannot answer a page with a redirect.
  it.each([
    ['/', 'APP'],
    ['/?ogm-version=1', 'APP'],
    ['/index.html', 'APP'],
    ['/_threaded', 'THREADED'],
    ['/_threaded/', 'THREADED'],
    ['/town/index.html?cam=menu&scene=all&embed', 'TOWN'],
    ['/proto', 'PROTO'],
    ['/proto/', 'PROTO'],
    // Screens of the app, and names no screen has.
    ['/signin', 'APP'],
    ['/g/g_1/play?draft=2', 'APP'],
    ['/all/catalogue/asset/kenney%2F1.1%2Ftile.png', 'APP'],
    ['/a/b/c', 'APP'],
  ])('answers %s with the page itself', async (target, title) => {
    const response = await get(target);
    expect([response.status, response.body]).toEqual([200, `<!doctype html><title>${title}</title>`]);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
  });

  it('has the browser check the app page and the build marker again every time', async () => {
    for (const target of ['/', '/all', '/ogm-build.json']) {
      const { headers } = await get(target);
      expect(headers['cache-control']).toBe('public, max-age=0, must-revalidate');
      const again = await get(target, { 'if-none-match': String(headers.etag) });
      expect([target, again.status]).toEqual([target, 304]);
    }
  });

  it('sends .gz files as they are, because the title town unpacks them itself', async () => {
    const response = await get('/town-bake/0123456789ab/models.bin.gz');
    expect(response.headers['content-encoding']).toBeUndefined();
    expect(response.body).toBe('compressed bytes');
  });

  it('answers a missing file in every immutable folder with a 404 that nobody keeps', async () => {
    const immutable = rules.filter(({ headers }) => headers['Cache-Control']?.includes('immutable'));
    expect(immutable.map(({ pattern }) => pattern)).toEqual(['/town-bake/*', '/assets/*']);
    for (const { pattern } of immutable) {
      const response = await get(pattern.replace('*', 'index-0ldBuild.js'));
      expect([response.status, response.headers['cache-control']]).toEqual([404, 'no-store']);
      expect(response.body).not.toContain('<');
    }
  });

  it('starts the Worker only for the API, sign-in and paths without a file', async () => {
    const started = async (target: string) => (await send(marker.origin, target)).status === 418;
    for (const file of [
      ...rules.map(({ pattern }) => fileFor(pattern)),
      '/',
      '/_threaded/',
      '/ogm-build.json',
      '/art/sfx/click.mp3',
      '/art/musical.webp',
    ])
      expect([file, await started(file)]).toEqual([file, false]);
    for (const other of [
      '/api/v1/me',
      '/auth/get-session',
      '/signin',
      '/assets/index-0ldBuild.js',
      '/art/music/track.mp3',
    ])
      expect([other, await started(other)]).toEqual([other, true]);
  });
});

// The static file host answers a range with the whole file (#4524): the app's music would download whole on a slow line.
describe('app music in byte ranges', () => {
  it('answers a range with the asked bytes, a length and a Content-Range the page can read', async () => {
    const part = await get('/art/music/track.mp3', { range: 'bytes=10-19' });
    expect(part.status).toBe(206);
    expect(part.body).toBe(TRACK.slice(10, 20));
    expect(part.headers['content-range']).toBe('bytes 10-19/100');
    expect(part.headers['content-length']).toBe('10');
    expect(part.headers['accept-ranges']).toBe('bytes');
    expect(part.headers['content-type']).toBe('audio/mpeg');
    expect(part.headers['cache-control']).toBe(
      rules.find(({ pattern }) => pattern === '/art/*')!.headers['Cache-Control'],
    );
    for (const [range, answer] of [
      ['bytes=95-', 'bytes 95-99/100'],
      ['bytes=-5', 'bytes 95-99/100'],
      ['bytes=90-500', 'bytes 90-99/100'],
    ])
      expect((await get('/art/music/track.mp3', { range })).headers['content-range']).toBe(answer);
  });

  it('refuses a range past the end with 416 and the size, an answer nobody keeps', async () => {
    for (const range of ['bytes=100-120', 'bytes=-0']) {
      const refused = await get('/art/music/track.mp3', { range });
      expect([refused.status, refused.headers['content-range'], refused.headers['cache-control']]).toEqual([
        416,
        'bytes */100',
        'no-store',
      ]);
    }
  });

  it('sends the whole file for a part of another version, or an end before its start', async () => {
    for (const headers of [{ range: 'bytes=10-19', 'if-range': '"an-older-version"' }, { range: 'bytes=5-3' }])
      expect((await get('/art/music/track.mp3', headers)).status).toBe(200);
    const {
      headers: { etag },
    } = await get('/art/music/track.mp3');
    if (etag) expect((await get('/art/music/track.mp3', { range: 'bytes=10-19', 'if-range': etag })).status).toBe(206);
  });

  it("answers HEAD with a range with the part's headers and no body, and a missing track with 404", async () => {
    const head = await send(worker.origin, '/art/music/track.mp3', {
      method: 'HEAD',
      headers: { range: 'bytes=10-19' },
    });
    expect([head.status, head.headers['content-range'], head.body]).toEqual([206, 'bytes 10-19/100', '']);
    expect((await get('/art/music/none.mp3')).status).toBe(404);
  });

  // Repeat visits stay free: the browser and the service worker keep the music as long as any other /art/ file.
  it('keeps the /art/ cache policy on every music answer, whole or in part', async () => {
    const policy = rules.find(({ pattern }) => pattern === '/art/*')!.headers['Cache-Control'];
    expect(policy).toMatch(/max-age=\d{5,}/u);
    for (const headers of [{}, { range: 'bytes=0-9' }, { range: 'bytes=-5' }])
      expect((await get('/art/music/track.mp3', headers)).headers['cache-control']).toBe(policy);
  });

  it('sends the whole file without a range, or for a form it does not read', async () => {
    for (const headers of [{}, { range: 'bytes=0-9, 20-29' }]) {
      const whole = await get('/art/music/track.mp3', headers);
      expect([whole.status, whole.body]).toEqual([200, TRACK]);
    }
    expect((await get('/art/music/none.mp3', { range: 'bytes=0-9' })).status).toBe(404);
  });
});

describe('the /api and /auth proxy', () => {
  it('passes method, path, query, headers and body on, and the answer back', async () => {
    const response = await send(worker.origin, '/api/v1/games/a%2Fb?x=1&y=%20', {
      method: 'POST',
      headers: { cookie: 'ogm.session=abc', origin: 'https://app.example.test', 'content-type': 'application/json' },
      body: '{"name":"é"}',
    });
    expect([response.status, response.body]).toEqual([200, '{"from":"api"}']);
    expect(seen).toMatchObject([
      {
        method: 'POST',
        url: '/api/v1/games/a%2Fb?x=1&y=%20',
        body: '{"name":"é"}',
        headers: { cookie: 'ogm.session=abc', origin: 'https://app.example.test', 'content-type': 'application/json' },
      },
    ]);
  });

  // With Cloudflare's default routing a browser that comes back from Google would get the app page, not the API.
  it.each(['/auth/callback/google?state=s&code=c', '/auth/magic-link/verify?token=t'])(
    'sends a page visit to %s to the API',
    async (target) => {
      const headers = { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
      expect((await get(target, headers)).body).toBe('{"from":"api"}');
      expect(seen.map(({ url }) => url)).toEqual([target]);
    },
  );

  it('returns several cookies and a redirect unchanged, without following it', async () => {
    const cookies = [
      '__Secure-ogm.session_token=a.b%2Bc; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Lax',
      'ogm.state=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'ogm.data=x; Path=/',
    ];
    const location = 'https://app.example.test/all?signed=in';
    let requests = 0;
    answer = (_req, res) => {
      requests += 1;
      res.writeHead(302, { location, 'set-cookie': cookies }).end();
    };
    const response = await get('/auth/callback/google?code=c');
    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(location);
    expect(response.headers['set-cookie']).toEqual(cookies);
    expect(requests).toBe(1);
  });

  it('tells the API the real address, host and scheme, whatever the client claims', async () => {
    await get('/api/v1/me');
    await get('/api/v1/me', {
      forwarded: 'for=203.0.113.9;host=evil.example;proto=http',
      'x-forwarded-for': '203.0.113.9',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'gopher',
      'x-forwarded-port': '1',
      'x-real-ip': '203.0.113.9',
      'true-client-ip': '203.0.113.9',
      'x-nf-client-connection-ip': '203.0.113.9',
    });
    const forwarded = seen.map(({ headers }) =>
      Object.fromEntries(Object.entries(headers).filter(([name]) => /^(?:x-|forwarded|true-|host$)/u.test(name))),
    );
    expect(forwarded[1]).toEqual(forwarded[0]);
    expect(forwarded[0]).toEqual({
      host: `127.0.0.1:${(api.address() as AddressInfo).port}`,
      'x-forwarded-host': 'app.example.test',
      'x-forwarded-proto': 'https',
      'x-forwarded-for': '127.0.0.1',
      'x-nf-client-connection-ip': '127.0.0.1',
    });
  });

  it('streams an answer while the API is still writing it', async () => {
    let finish = () => {};
    answer = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write('data: first\n\n');
      finish = () => res.end('data: last\n\n');
    };
    const { req, response } = open(worker.origin, '/api/v1/notifications/stream');
    req.end();
    const chunks = (await response)[Symbol.asyncIterator]();
    expect(String((await chunks.next()).value)).toBe('data: first\n\n');
    finish();
    expect(String((await chunks.next()).value)).toBe('data: last\n\n');
  });

  it('streams an upload while the client is still sending it', async () => {
    const arrived = Promise.withResolvers<string>();
    answer = (req, res) => {
      req.once('data', (chunk) => arrived.resolve(String(chunk)));
      req.on('end', () => res.writeHead(201).end());
    };
    const { req, response } = open(worker.origin, '/api/v1/upload', { method: 'POST' });
    req.write('first part');
    expect(await arrived.promise).toBe('first part');
    req.end('second part');
    expect((await response).resume().statusCode).toBe(201);
  });
});

describe('what the proxy answers by itself', () => {
  it('refuses game and asset bytes, however the path is written', async () => {
    for (const target of [
      '/blobs/sha256/0',
      '/api/v1/artifacts/bytes/g/b/index.html',
      '/api/v1/artifacts/live-bytes/g/b/a.js',
      '/api/v1/artifacts/preview-bytes/g/b/a.js',
      '/api/v1/artifacts/media/0',
      '/api/v1/artifacts/blob/0',
      '/api/v1/artifacts/%62ytes/g/b/a.js',
      '/api/v1/artifacts%2Fbytes/g/b/a.js',
      '/api/v1/x/../artifacts/bytes/g/b/a.js',
      '/api/v1/x/%2e%2e/artifacts/bytes/g/b/a.js',
    ])
      expect([target, (await get(target)).status]).toEqual([target, 404]);
    expect(seen).toEqual([]);
  });

  it('forwards nothing else, and nowhere else', async () => {
    for (const target of [
      '/api/..%2finternal/identity-sync',
      '/api/%2e%2e%2finternal/identity-sync',
      '/api/..%5cinternal',
      '/auth/x%2f..%2f..%2finternal',
      '/api/%E0%A4%A',
    ])
      expect([target, (await get(target)).status]).toEqual([target, 404]);
    for (const target of [
      '/internal/identity-sync',
      '/healthz',
      '/api/../internal/identity-sync',
      '/api\\..\\internal',
      '//evil.example/api/v1/me',
      '/%61pi/v1/me',
      '/apis/v1/me',
      '/authority',
    ])
      expect([target, (await get(target)).body]).toEqual([target, '<!doctype html><title>APP</title>']);
    expect(seen).toEqual([]);
    // A path that looks like an address still goes to the one API origin.
    await get('/api//evil.example/x');
    await get('/api/@evil.example/x');
    expect(seen.map(({ url }) => url)).toEqual(['/api//evil.example/x', '/api/@evil.example/x']);
  });

  it('answers 502 when the API is unreachable', async () => {
    answer = (req) => req.socket.destroy();
    const response = await get('/api/v1/me');
    expect([response.status, response.headers['cache-control']]).toEqual([502, 'no-store']);
  });
});
