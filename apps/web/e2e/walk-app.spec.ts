import { spawnSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

import { throwawayCertificate } from '../tools/read-only-gate.mjs';
import { walkApp } from '../tools/walk-app.mjs';
import { launchArgs } from './support/gpu';

test.skip(({ isMobile }) => isMobile, 'The walk launches its own browser');

const SESSION = 'a-session-nobody-may-see';
/** A page that sends something in every way a browser has, and again while it is being left. Its reads all go wrong. */
const page = (udpPort: number) => `<!doctype html><title>app</title><body><script>
  const post = (how, more) => fetch('/write/' + how, { method: 'POST', body: 'x', ...more }).catch(() => {});
  for (const method of ['PUT', 'PATCH', 'DELETE']) post(method, { method });
  post('POST');
  navigator.sendBeacon('/write/beacon', 'x');
  new Worker('/worker.js');
  new SharedWorker('/shared-worker.js');
  new WebSocket(location.origin.replace('https', 'wss') + '/write/socket').onopen = (event) => event.target.send('x');
  const call = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udpPort}' }] });
  call.createDataChannel('x');
  call.createOffer().then((offer) => call.setLocalDescription(offer));
  document.body.innerHTML = '<iframe name="inner"></iframe><form method="post" action="/write/form" target="inner"></form>';
  document.forms[0].submit();
  addEventListener('pagehide', () => {
    navigator.sendBeacon('/write/beacon-on-leaving', 'x');
    post('fetch-on-leaving', { keepalive: true });
  });
  for (const path of ['games?t=a-pass', 'never-answered', 'not-passed-on']) fetch('/api/v1/' + path).catch(() => {});
  import('/assets/gone.js').catch(() => {});
  new Image().src = '/brand/missing.webp';
  if (self === top) document.body.append(Object.assign(document.createElement('iframe'), { src: '/town/index.html' }));
  setTimeout(() => { throw new Error('no games at https://api.example.test/games') });
</script></body>`;

async function site(answer: RequestListener) {
  const arrived: string[] = [];
  const server = createServer(throwawayCertificate(), (request, response) => {
    arrived.push(`${request.method} ${request.url}`);
    answer(request, response);
  });
  server.on('upgrade', (request, socket) => {
    arrived.push(`socket ${request.url}`);
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { arrived, server, origin: `https://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const answers =
  (udpPort: number): RequestListener =>
  (request, response) => {
    const path = (request.url ?? '').split('?')[0]!;
    const json = (status: number, body: object) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (path.endsWith('worker.js'))
      return void response
        .writeHead(200, { 'content-type': 'text/javascript' })
        .end(`fetch('/write${path.slice(0, -3)}', { method: 'POST', body: 'x' })`);
    if (path === '/api/v1/me') return void json(200, { capability: 'creator', platformRole: 'admin' });
    if (path === '/api/v1/games/resolve/my-game') return void json(200, { game: { id: 'g_1', slug: 'my-game' } });
    if (path === '/api/v1/games') return void json(404, { error: 'not_found' });
    if (path === '/api/v1/never-answered') return;
    const html = path === '/town/index.html' ? '<h2>Unexpected Application Error!</h2>' : page(udpPort);
    response.writeHead(path === '/assets/gone.js' ? 404 : 200, { 'content-type': 'text/html' }).end(html);
  };

// eslint-disable-next-line no-empty-pattern -- Playwright requires fixture dependencies to be destructured.
test('a walk sends nothing but GET and HEAD, and lists what it kept back and what went wrong', async ({}, testInfo) => {
  const calls = createSocket('udp4');
  await new Promise<void>((resolve) => calls.bind(0, '127.0.0.1', resolve));
  const { arrived, server, origin } = await site(answers(calls.address().port));
  calls.on('message', () => arrived.push('a packet of a call'));
  const said: string[] = [];
  const out = testInfo.outputPath('walk');
  try {
    const faults = await walkApp({
      origin,
      cookie: { name: '__Secure-session', value: SESSION },
      game: 'my-game',
      out,
      waitMs: 200,
      args: launchArgs(),
      gate: { rejectUnauthorized: false },
      say: (line: string) => said.push(line),
    });
    expect(arrived.filter((line) => !/^(?:GET|HEAD) /u.test(line))).toEqual([]);
    expect(arrived.filter((line) => line === 'GET /g/g_1?mode=edit')).toHaveLength(1);
    for (const path of ['/settings/display', '/settings/tools/ui', '/g/g_1/assets/scope'])
      expect(arrived).toContain(`GET ${path}`);
    const kept = ['POST', 'beacon', 'worker', 'shared-worker', 'form', 'beacon-on-leaving', 'fetch-on-leaving'];
    for (const what of [...kept.map((how) => `POST /write/${how}`), 'PUT /write/PUT', 'socket /write/socket'])
      expect(said).toContainEqual(expect.stringMatching(new RegExp(`^ +\\d+x ${what}$`, 'u')));

    const wrong = [
      '404 not_found GET /api/v1/games?t=…',
      'no answer GET /api/v1/never-answered',
      '200 a web page instead of a file or data GET /api/v1/not-passed-on',
      '200 a web page instead of a file or data GET /brand/missing.webp',
      '404 a web page instead of a file or data GET /assets/gone.js',
      'the page says: no games at …/games',
      'an error screen at /town/index.html',
    ].map((fault) => `       ${fault}`);
    const editor = said.findIndex((line) => line.startsWith('FAIL editor'));
    expect(said.slice(editor + 1, editor + 1 + wrong.length).sort()).toEqual(wrong.sort());
    expect(faults).toBe(said.filter((line) => wrong.includes(line)).length);

    expect(said).toContain('signed in: creator, admin');
    const saved = [...said, readFileSync(join(out, 'walk.json'), 'utf8')].join('\n');
    for (const secret of [SESSION, 'a-pass']) expect(saved).not.toContain(secret);
  } finally {
    calls.close();
    server.closeAllConnections();
    server.close();
  }
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires fixture dependencies to be destructured.
test('an app that does not answer ends the walk without showing the session', async ({}, testInfo) => {
  const session = testInfo.outputPath('session.env');
  writeFileSync(session, `OGM_QA_SESSION_COOKIE_NAME=__Secure-session\nOGM_QA_SESSION_COOKIE=${SESSION}\n`);
  const tool = fileURLToPath(new URL('../tools/walk-app.mjs', import.meta.url));
  const usage = [tool, 'https://127.0.0.1:1', '--out', testInfo.outputPath('walk'), '--session', session];
  const { status, stdout, stderr } = spawnSync(process.execPath, usage, { encoding: 'utf8' });
  expect(stderr).toMatch(/^walk-app: .*socket hang up/u);
  expect(`${stdout}${stderr}`).not.toContain(SESSION);
  expect(status).toBe(1);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires fixture dependencies to be destructured.
test('a walk whose browser is missing ends', async ({}, testInfo) => {
  const tool = fileURLToPath(new URL('../tools/walk-app.mjs', import.meta.url));
  const { status, stderr } = spawnSync(
    process.execPath,
    [tool, 'https://127.0.0.1:1', '--out', testInfo.outputPath('walk')],
    // eslint-disable-next-line no-restricted-properties -- the script finds openssl on the caller's PATH.
    { encoding: 'utf8', timeout: 20_000, env: { PATH: process.env.PATH, PLAYWRIGHT_BROWSERS_PATH: '/nonexistent' } },
  );
  expect(stderr).toMatch(/^walk-app: .*Executable doesn't exist/u);
  expect(status).toBe(1);
});
