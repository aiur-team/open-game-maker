import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { afterAll, expect, it } from 'vitest';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { measurePhonePerformance } from '../../../ops/bin/qa-phone-performance-browser.ts';
import { collectPhoneReport } from '../../../ops/bin/qa-phone-performance-budget.ts';

let server: Server | undefined;
afterAll(() => server?.close());

it('starts under plain Node, as the deploy hook runs it', () => {
  /* Vitest resolves imports that Node refuses, so the other tests here can't see a check that never starts. */
  const script = new URL('../../../ops/bin/qa-phone-performance-browser.ts', import.meta.url).href;
  const args = ['--input-type=module', '-e', `await import(${JSON.stringify(script)})`];
  expect(() => execFileSync(process.execPath, args, { stdio: 'pipe' })).not.toThrow();
}, 60_000);

it('measures a cold and warm shell and game through a real browser bridge', async () => {
  const requests: string[] = [];
  server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url ?? ''}`);
    if (req.url === '/sw.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(
        `self.addEventListener('install', () => fetch('http://127.0.0.1:${address.port}/api/v1/saves/blobs', {method:'POST', mode:'no-cors'}));`,
      );
      return;
    }
    if (req.url === '/asset.js' || req.url === '/frame-asset.js') {
      res.setHeader('content-type', 'text/javascript');
      res.setHeader('cache-control', 'public, max-age=3600');
      res.end(req.url === '/frame-asset.js' ? `/*${'x'.repeat(300_000)}*/` : 'window.assetLoaded = true');
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end(
      req.url === '/all'
        ? '<script src="/asset.js"></script><div data-game-id="blobs"><button>Blobs</button></div>'
        : req.url === '/g/blobs'
          ? `<script src="/asset.js"></script><div class="game-frame"><iframe src="http://localhost:${address.port}/frame"></iframe></div><script>
          const channel = new MessageChannel();
          channel.port1.onmessage = () => {};
          document.querySelector('iframe').onload = () => channel.port2.postMessage({t:'load.frame'});
        </script>`
          : `<script src="/frame-asset.js"></script><canvas width="100" height="100"></canvas><button id="step">Play</button><script>
          fetch('http://127.0.0.1:${address.port}/api/v1/games/blobs/saves', {method:'POST', mode:'no-cors'}).catch(() => {});
          navigator.serviceWorker.register('/sw.js').catch(() => {});
          const names = ['Endless', 'Blobs', 'Ready', 'Playing']; let n = 0;
          document.querySelector('#step').onclick = (event) => { event.target.textContent = names[n++]; };
        </script>`,
    );
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing fixture address');
  const measured = await measurePhonePerformance(`http://127.0.0.1:${address.port}`, 'blobs', {
    name: 'qa',
    value: 'fixture',
  });
  expect(requests.filter((path) => path === 'GET /all')).toHaveLength(2);
  expect(requests.filter((path) => path === 'GET /g/blobs')).toHaveLength(2);
  expect(requests.filter((path) => path === 'GET /asset.js')).toHaveLength(2);
  expect(requests.filter((path) => path === 'GET /frame-asset.js')).toHaveLength(1);
  expect(requests).not.toContain('POST /api/v1/games/blobs/saves');
  expect(requests).not.toContain('POST /api/v1/saves/blobs');
  expect(requests).not.toContain('GET /sw.js');
  expect(measured.blobs?.coldMs).toBeGreaterThan(1200);
  for (const surface of [measured.shell, measured.blobs]) {
    expect(surface.coldMs).toBeGreaterThan(0);
    expect(surface.warmMs).toBeGreaterThan(0);
    expect(surface.frameP95Ms).toBeGreaterThan(0);
  }
  await new Promise<void>((resolve, reject) => server!.close((error) => (error ? reject(error) : resolve())));
}, 120_000);

it('leaves the time before the game frame navigates out of the game load', async () => {
  const shellDelayMs = 5_000;
  server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(
      req.url === '/all'
        ? '<div data-game-id="blobs"><button>Blobs</button></div>'
        : req.url === '/g/blobs'
          ? `<div class="game-frame"></div><script>
          const channel = new MessageChannel(); channel.port1.onmessage = () => {};
          setTimeout(() => {
            const frame = document.createElement('iframe');
            frame.onload = () => channel.port2.postMessage({t:'load.frame'});
            frame.src = '/frame';
            document.querySelector('.game-frame').append(frame);
          }, ${shellDelayMs});
        </script>`
          : `<button id="step">Play</button><script>
          const names = ['Endless', 'Blobs', 'Ready', 'Playing']; let n = 0;
          document.querySelector('#step').onclick = (event) => { event.target.textContent = names[n++]; };
        </script>`,
    );
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing fixture address');
  const measured = await measurePhonePerformance(`http://127.0.0.1:${address.port}`, 'blobs', {
    name: 'qa',
    value: 'fixture',
  });
  expect(measured.blobs?.coldMs).toBeLessThan(shellDelayMs);
  expect(measured.blobs?.warmMs).toBeLessThan(shellDelayMs);
  await new Promise<void>((resolve, reject) => server!.close((error) => (error ? reject(error) : resolve())));
}, 120_000);

it('records the failed game journey and a screenshot in the report', async () => {
  server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(
      req.url === '/all'
        ? '<div data-game-id="blobs"><button>Blobs</button></div>'
        : req.url === '/g/blobs'
          ? `<div class="game-frame"><iframe src="/frame"></iframe></div><script>
          const channel = new MessageChannel(); channel.port1.onmessage = () => {};
          document.querySelector('iframe').onload = () => channel.port2.postMessage({t:'load.frame'});
        </script>`
          : '<button>Play</button>',
    );
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing fixture address');
  const out = mkdtempSync(join(tmpdir(), 'phone-performance-'));
  const report = await collectPhoneReport((record) =>
    measurePhonePerformance(
      `http://127.0.0.1:${address.port}`,
      'blobs',
      { name: 'qa', value: 'fixture-secret' },
      record,
      out,
    ),
  );
  expect(report.incomplete).toBe(true);
  expect(report.measurements.blobs?.error).toMatchObject({
    step: 'journey: tap Endless',
    screenshot: join(out, 'blobs-failure.png'),
  });
  expect(report.measurements.blobs?.error?.message).toContain('Timeout');
  expect(report.measurements.blobs?.error?.message).not.toContain('fixture-secret');
  expect(existsSync(join(out, 'blobs-failure.png'))).toBe(true);
}, 120_000);

it('reaches gameplay on the warm load although the shell paused the reload as away', async () => {
  // The shell records a reload as an away visit and reopens the game under its pause shade.
  server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(
      req.url === '/all'
        ? '<div data-game-id="blobs"><button>Blobs</button></div>'
        : req.url === '/g/blobs'
          ? `<div class="game-frame"><iframe src="/frame"></iframe></div><script>
          const away = 'ogm.away.player.["u_player","blobs"]'; // away-storage.ts names it per player
          addEventListener('pagehide', () => sessionStorage.setItem(away, '{"buildId":""}'));
          if (sessionStorage.getItem(away) !== null) document.body.insertAdjacentHTML('beforeend',
            '<div class="platform-pause-shade" style="position:fixed;inset:0;z-index:9"></div>');
          const channel = new MessageChannel(); channel.port1.onmessage = () => {};
          document.querySelector('iframe').onload = () => channel.port2.postMessage({t:'load.frame'});
        </script>`
          : `<button id="step">Play</button><script>
          const names = ['Endless', 'Blobs', 'Ready', 'Playing']; let n = 0;
          document.querySelector('#step').onclick = (event) => { event.target.textContent = names[n++]; };
        </script>`,
    );
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing fixture address');
  const measured = await measurePhonePerformance(`http://127.0.0.1:${address.port}`, 'blobs', {
    name: 'qa',
    value: 'fixture',
  });
  expect(measured.blobs?.error).toBeUndefined();
  expect(measured.blobs?.frameP95Ms).toBeGreaterThan(0);
}, 120_000);
