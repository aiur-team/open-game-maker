import { createServer } from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { runVerify } from '../src/run.js';

async function fixture(
  eagerBytes: number,
  pending = false,
  frame: 'bare' | 'host' = 'bare',
  adaptive = false,
  companion = false,
  padding = 0,
  budget?: number,
  omitPlan = false,
) {
  const root = mkdtempSync(join(tmpdir(), 'gm-download-'));
  cpSync(fileURLToPath(new URL('../fixtures/stub-game/', import.meta.url)), root, { recursive: true });
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'assets/eager.bin'), Buffer.alloc(eagerBytes));
  if (adaptive) writeFileSync(join(root, 'assets/lazy.bin'), Buffer.alloc(10_000_000));
  const license = { id: 'fixture', use: 'any' };
  writeFileSync(
    join(root, 'assets/manifest.json'),
    JSON.stringify({
      version: 1,
      tiers: ['mobile'],
      files: {
        'eager.bin': { bytes: eagerBytes, decoders: [] },
        'lazy.bin': { bytes: 10_000_000, decoders: [] },
        ...(companion ? { 'companion.bin': { bytes: 1000, decoders: [] } } : {}),
      },
      assets: {
        eager: { file: { '*': 'eager.bin' }, license },
        lazy: { file: { '*': 'lazy.bin' }, license },
        ...(companion ? { desktop: { file: { desktop: 'companion.bin' }, license } } : {}),
      },
    }),
  );
  if (companion && !omitPlan) {
    const totals = Object.fromEntries(
      ['desktop', 'mobile', 'low'].map((tier) => [
        tier,
        Object.fromEntries(['boot', 'ready', 'stream'].map((phase) => [phase, { bytes: 0, files: 0 }])),
      ]),
    );
    writeFileSync(
      join(root, 'assets/cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: 'fixture',
        buildId: 'fixture',
        built: '2026-01-01T00:00:00.000Z',
        sdkVersion: '1',
        tiers: ['mobile'],
        totals,
        entries: [
          { sha256: 'a'.repeat(64), url: 'companion.bin', bytes: 1000, kind: 'sprite', phase: 'ready', tiers: ['*'] },
        ],
      }),
    );
  }
  const stub = readFileSync(join(root, 'stub.js'), 'utf8');
  writeFileSync(
    join(root, 'stub.js'),
    `Promise.all([fetch('assets/eager.bin').then(r => r.arrayBuffer()), ${adaptive ? "innerWidth > 1000 ? fetch('assets/lazy.bin').then(r => r.arrayBuffer()) : Promise.resolve()" : 'Promise.resolve()'}]).then(() => {\n${pending ? "fetch('assets/pending.bin');" : ''}\n${stub}\n});`,
  );
  const server = createServer((request, response) => {
    const pathname = new URL(request.url!, 'http://localhost').pathname.replace(/^\/g\/[^/]+\/[^/]+\//, '/');
    if (pathname === '/assets/pending.bin') return;
    try {
      const name = pathname === '/' ? 'index.html' : pathname.slice(1);
      if (padding) response.setHeader('x-padding', 'x'.repeat(padding));
      response.setHeader(
        'content-type',
        name.endsWith('.html') ? 'text/html' : name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream',
      );
      response.end(readFileSync(join(root, name)));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing server address');
  try {
    return (
      await runVerify({
        url: `http://127.0.0.1:${address.port}/`,
        outDir: join(root, 'shots'),
        viewport: adaptive ? 'both' : 'phone',
        frame,
        tier: 'mobile',
        ...(budget === undefined ? {} : { budgets: { mobile: { downloadBytes: budget } } }),
        software: true,
        slots: { runtimeDir: root },
        frames: [0],
      })
    ).report;
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it('gates requested bytes and reports unrequested manifest assets as lazy', async () => {
  const report = await fixture(1_000_000);
  expect(report.error).toBeUndefined();
  expect(report.budgets.downloadBytes[0]).toBeGreaterThanOrEqual(1_000_000);
  expect(report.budgets.downloadBytes[2]).toBe('ok');
  expect(report.lazyBytes).toBe(10_000_000);
});

it('fails an already exceeded budget even with a request in flight', async () => {
  const report = await fixture(7_000_000, true);
  expect(report.error).toBeUndefined();
  expect(report.budgets.downloadBytes[2]).toBe('over');
  expect(report.verdict).toBe('fail');
  expect(report.lazyBytes).toBe(10_000_000);
});

it('fails rather than passing an incomplete download measurement', async () => {
  const report = await fixture(1_000_000, true);
  expect(report.error).toBeUndefined();
  expect(report.budgets.downloadBytes[2]).toBe('unknown');
  expect(report.verdict).toBe('fail');
});

it('excludes host shell responses from game download bytes', async () => {
  const bare = await fixture(1_000_000);
  const host = await fixture(1_000_000, false, 'host');
  expect(host.error).toBeUndefined();
  expect(host.budgets.downloadBytes[0]).toBe(bare.budgets.downloadBytes[0]);
  expect(host.lazyBytes).toBe(10_000_000);
});

it('reports lazy bytes for the viewport with the largest download', async () => {
  const report = await fixture(1_000_000, false, 'bare', true);
  expect(report.error).toBeUndefined();
  expect(report.budgets.downloadBytes[2]).toBe('over');
  expect(report.lazyBytes).toBe(0);
});

it('includes unrequested companion files in lazy bytes', async () => {
  const report = await fixture(1_000_000, false, 'bare', false, true);
  expect(report.error).toBeUndefined();
  expect(report.lazyBytes).toBe(10_001_000);
});

it('leaves lazy bytes unknown when companion tier membership is unavailable', async () => {
  const report = await fixture(1_000_000, false, 'bare', false, true, 0, undefined, true);
  expect(report.budgets.downloadBytes[2]).toBe('ok');
  expect(report.lazyBytes).toBeUndefined();
});

it('charges response headers against the download budget', async () => {
  const baseline = await fixture(1_000_000);
  const report = await fixture(
    1_000_000,
    false,
    'bare',
    false,
    false,
    10_000,
    baseline.budgets.downloadBytes[0] + 5_000,
  );
  expect(baseline.budgets.downloadBytes[2]).toBe('ok');
  expect(report.budgets.downloadBytes[2]).toBe('over');
  expect(report.lazyBytes).toBe(10_000_000);
});
