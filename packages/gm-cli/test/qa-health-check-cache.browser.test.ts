import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/health-check.js';
import * as frameControl from '../src/qa-frame-control.js';

const SHELL = `/*${'x'.repeat(400_000)}*/`;
let server: Server;
let root: string;
let saveWrites = 0;
let shellLost = false;

const FRAME = `<style>canvas{display:block;width:200px;height:100px}</style><canvas width="200" height="100"></canvas>
<button onclick="this.remove()">Play</button><script>
const ctx = document.querySelector('canvas').getContext('2d');
ctx.fillStyle = 'red'; ctx.fillRect(0, 0, 100, 100); ctx.fillStyle = 'blue'; ctx.fillRect(100, 0, 100, 100);
window.__ogmHealth = { inputRevision: 0 };
document.body.addEventListener('pointerdown', () => { window.__ogmHealth.inputRevision++; });</script>`;
const APP = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<script src="/assets/shell-Abc123xy.js"></script><div data-game-id="g1"><button id="tile">Game</button></div><script>
if (document.cookie.includes('seen') || localStorage.seen) console.error('a returning player');
document.cookie = 'seen=1; max-age=86400'; localStorage.seen = '1';
const add = (html) => document.body.insertAdjacentHTML('beforeend', html);
document.querySelector('#tile').onclick = () => {
  add('<div class="games-spotlight"><button class="games-play">Play game</button></div>');
  document.querySelector('.games-play').onclick = () => {
    history.pushState({}, '', '/g/g1');
    for (const t of ['ready', 'load.done', 'load.frame']) window.__playTrace.push({ ms: 1, dir: 'in', t, n: 1 });
    add('<div class="game-frame"><iframe sandbox="allow-scripts" src="/g/g1/b1/index.html"></iframe></div><button id="menu" aria-label="Menu">Menu</button>');
    document.querySelector('#menu').onclick = () => {
      fetch('/api/v1/games/g1/saves/auto', { method: 'PUT' }).catch(() => {});
      add('<div role="dialog" aria-label="Paused">Menu</div>');
    };
  };
};</script>`;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'health-cache-'));
  server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://app.invalid').pathname;
    if (path.startsWith('/api/v1/games/g1/saves') && req.method !== 'GET') saveWrites += 1;
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('cache-control', 'no-store');
    if (path === '/assets/shell-Abc123xy.js') {
      if (shellLost) return res.writeHead(404).end();
      res.setHeader('content-type', 'text/javascript');
      res.setHeader('cache-control', 'public, max-age=31536000, immutable');
      res.setHeader('etag', 'W/"shell"');
      return req.headers['if-none-match'] === 'W/"shell"' ? res.writeHead(304).end() : res.end(SHELL);
    }
    res.setHeader(
      'content-type',
      path.startsWith('/api/') || path.endsWith('.json') ? 'application/json' : 'text/html',
    );
    if (path === '/healthz') return res.end(JSON.stringify({ ok: true, service: 'api', uptimeSec: 3_600 }));
    if (path === '/api/v1/me')
      return res.end(JSON.stringify({ user: { id: 'owner' }, capability: 'creator', platformRole: 'none' }));
    if (path === '/api/v1/games/g1') return res.end(JSON.stringify({ ownerId: 'owner' }));
    if (path === '/g/g1/b1/manifest.json') return res.end(JSON.stringify({ playArea: { tap: 'Play' } }));
    return res.end(path === '/g/g1/b1/index.html' ? FRAME : APP);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  mkdirSync(join(root, 'env'));
  writeFileSync(join(root, 'env', 'api.env'), `OGM_APP_ORIGIN=${origin}\nOGM_GAMES_ORIGIN=${origin}\n`);
  writeFileSync(
    join(root, 'env', 'qa-health-owner.env'),
    'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n',
    { mode: 0o600 },
  );
});
beforeEach(() => {
  vi.spyOn(frameControl, 'measureBlankFrameRate').mockResolvedValue(60);
  vi.spyOn(frameControl, 'measureRenderedFrameRate').mockResolvedValue(60);
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  rmSync(root, { recursive: true, force: true });
});

async function check(out: string, env: Record<string, string>) {
  const ctx = {
    cwd: root,
    home: join(root, 'home'),
    config: { verifySoftwareGl: true, verifyQueue: false, runtimeDir: root },
    env: { OGM_ENV_DIR: join(root, 'env'), ...env },
    out: () => {},
    err: () => {},
  } as unknown as GmContext;
  const code = await command.run(ctx, ['g1', 'b1'], { role: 'owner', device: 'android', out });
  const report = JSON.parse(readFileSync(join(root, out, 'health-check.json'), 'utf8')) as {
    failures: string[];
    transfer: { bytes: number; cache: string };
  };
  return { code, ...report };
}

it('downloads less than half on a second run, with the same verdict and a new player each time (#3033)', async () => {
  const env = { OGM_QA_BROWSER_CACHE: '1' };
  const first = await check('first', env);
  const second = await check('second', env);
  expect(first).toMatchObject({ code: 0, failures: [], transfer: { cache: 'cold' } });
  expect(second).toMatchObject({ code: 0, failures: [], transfer: { cache: 'warm' } });
  expect(first.transfer.bytes).toBeGreaterThan(SHELL.length);
  expect(second.transfer.bytes).toBeLessThan(first.transfer.bytes / 2);
  expect(saveWrites).toBe(0);

  // A deploy that lost the file fails, although the kept cache still holds it.
  shellLost = true;
  try {
    const broken = await check('broken', env);
    expect(broken.code).toBe(1);
    expect(broken.failures.join('\n')).toContain('404');
  } finally {
    shellLost = false;
  }
}, 120_000);

it('starts empty and keeps nothing unless the host asks', async () => {
  const home = join(root, 'home', '.cache', 'ogm', 'qa-browser');
  rmSync(home, { recursive: true, force: true });
  const report = await check('fresh', {});
  expect(report).toMatchObject({ code: 0, failures: [], transfer: { cache: 'off' } });
  expect(report.transfer.bytes).toBeGreaterThan(SHELL.length);
  expect(() => readdirSync(home)).toThrow();
}, 60_000);
