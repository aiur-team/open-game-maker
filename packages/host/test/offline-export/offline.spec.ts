import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

const cli = fileURLToPath(new URL('../../../gm-cli/dist/index.js', import.meta.url));
const game = fileURLToPath(new URL('./game.ts', import.meta.url));
const sample = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2"/></svg>';
const digest = createHash('sha256').update(sample).digest('hex');
const assetPath = `a/${digest}.svg`;
const id = 't3:offline-fixture/sample';
const wasm = Buffer.from([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 3, 2, 1, 0, 7, 9, 1, 5, 118, 97, 108, 117, 101, 0, 0, 10, 6, 1,
  4, 0, 65, 42, 11,
]);
const credit = {
  pack: 'offline-fixture',
  title: 'Synthetic fixture',
  licenseSource: 'Made for this test',
  attribution: 'None required',
  source: { label: 'Generated text sample' },
};
let scratch: string;
let dist: string;
let archive: string;
let output: string;

function runExport(out: string, ...flags: string[]) {
  return spawnSync(process.execPath, [cli, 'export', 'html', '--dist', dist, '--out', out, ...flags], {
    encoding: 'utf8',
  });
}

test.beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'ogm-offline-fixture-'));
  dist = join(scratch, 'dist');
  archive = join(scratch, 'export.zip');
  output = join(scratch, 'export');
  await Promise.all(['assets', 'a'].map((name) => mkdir(join(dist, name), { recursive: true })));
  const entry = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Offline fixture</title><link rel="stylesheet" href="./assets/game.css"></head><body><img id="preview" src="/${assetPath}" alt="Packaged fixture"><div id="paint"></div><p id="asset"></p><p id="local-asset"></p><p id="wasm"></p><p id="module-base"></p><p id="position">0</p><p id="network"></p><script type="module" src="./assets/game.js"></script></body></html>`;
  await build({
    entryPoints: [game],
    outfile: join(dist, 'assets/game.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { FIXTURE_PATH: JSON.stringify(assetPath) },
  });
  const empty = { bytes: 0, files: 0 };
  const tier = { boot: empty, ready: empty, stream: empty };
  await Promise.all([
    writeFile(join(dist, 'index.html'), entry),
    writeFile(join(dist, 'assets/game.css'), `#paint{background-image:url("/${assetPath}");width:2px;height:2px}`),
    writeFile(join(dist, 'assets/value.wasm'), wasm),
    writeFile(
      join(dist, 'manifest.json'),
      JSON.stringify({
        id: 'offline-fixture',
        sdk: '^1.0.0',
        title: 'Offline fixture',
        inputs: { actions: { jump: 'button' } },
        presentation: { orientation: 'any', minLogical: { w: 360, h: 640 }, fit: 'responsive' },
        view: 'side',
        dimension: '2d',
        capabilities: [],
        palette: { categories: [], items: [] },
        tools: [],
        gizmos: {},
        saves: false,
        overrides: { aliases: {}, retired: [] },
      }),
    ),
    writeFile(
      join(dist, 'credits.json'),
      JSON.stringify({ version: 1, packs: [{ ...credit, license: 'CC0-1.0', private: false }] }),
    ),
    writeFile(join(dist, assetPath), sample),
    writeFile(
      join(dist, 'assets.lock.json'),
      JSON.stringify({
        version: 1,
        family: 'pixel-art',
        pov: 'side',
        assets: [
          {
            id,
            path: 'assets/sample.svg',
            added: '2026-12-12',
            sha256: digest,
            license: 'CC0-1.0',
            credit,
            rights: { audience: 'public', redistribution: 'free', uses: ['in-game'], attribution: null },
          },
        ],
      }),
    ),
    writeFile(
      join(dist, 'assets/cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: 'offline-fixture',
        buildId: 'fixture',
        built: '2026-12-12T00:00:00Z',
        sdkVersion: '1.0.0',
        tiers: ['mobile'],
        totals: { desktop: tier, mobile: tier, low: tier },
        entries: [
          {
            sha256: digest,
            url: `/${assetPath}`,
            bytes: Buffer.byteLength(sample),
            kind: 'data',
            phase: 'boot',
            tiers: ['*'],
            ids: [id],
          },
        ],
      }),
    ),
  ]);
  const result = runExport(archive);
  expect(result.status, result.stderr).toBe(0);
  execFileSync('unzip', ['-qq', archive, '-d', output]);
});

test.afterAll(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

for (const source of ['file', 'http']) {
  test(`plays the extracted archive from ${source}`, async ({ page }) => {
    const endpoint = join(output, 'index.html');
    const server = createServer(async (_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(await readFile(endpoint));
    });
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    try {
      let url = pathToFileURL(endpoint).href;
      if (source === 'http') {
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('expected a loopback port');
        url = `http://127.0.0.1:${address.port}/index.html`;
      }
      await page.goto(url);
      const frame = page.frameLocator('iframe[title="Game"]');
      await expect(frame.locator('#asset')).toHaveText(sample);
      await expect(frame.locator('#local-asset')).toHaveText(sample);
      await expect(frame.locator('#wasm')).toHaveText('42');
      await expect(frame.locator('#module-base')).toHaveText('https://ogm-offline.invalid/');
      await expect(frame.locator('#network')).toHaveText('remote blocked');
      await expect
        .poll(() => frame.locator('#preview').evaluate((image) => (image as HTMLImageElement).naturalWidth))
        .toBe(2);
      await expect(frame.locator('#paint')).toHaveCSS('background-image', /^url\("data:image\/svg\+xml/u);
      await expect(page.locator('[role="status"]')).toBeHidden();
      await page.getByRole('button', { name: 'Jump' }).tap();
      await expect(frame.locator('#position')).toHaveText('1');
      expect(requests.filter((request) => /^https?:/u.test(request) && request !== url)).toEqual([]);
    } finally {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}

test('reproduces the archive and embeds credits in the standalone page', async () => {
  const repeated = join(scratch, 'repeat.zip');
  const zip = runExport(repeated);
  expect(zip.status, zip.stderr).toBe(0);
  expect((await readFile(repeated)).equals(await readFile(archive))).toBe(true);
  const standalone = join(scratch, 'play.html');
  const html = runExport(standalone, '--single-file');
  expect(html.status, html.stderr).toBe(0);
  expect(await readFile(standalone, 'utf8')).toContain('id="ogm-offline-credits"');
});

test('rejects static media the artifact has not inventoried', async () => {
  const entry = join(dist, 'index.html');
  const original = await readFile(entry, 'utf8');
  await writeFile(entry, original.replace(`/${assetPath}`, '/missing-media.svg'));
  try {
    const refused = join(scratch, 'missing-media.zip');
    const result = runExport(refused);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Static media is not in the approved offline inventory');
    await expect(readFile(refused)).rejects.toHaveProperty('code', 'ENOENT');
  } finally {
    await writeFile(entry, original);
  }
});

test('reports the denied rights and writes no archive', async () => {
  const lock = join(dist, 'assets.lock.json');
  const original = await readFile(lock, 'utf8');
  const privateLock = JSON.parse(original);
  privateLock.assets[0].rights.audience = 'private';
  await writeFile(lock, JSON.stringify(privateLock));
  try {
    const refused = join(scratch, 'private.zip');
    const result = runExport(refused);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(id);
    expect(result.stderr).toContain('Shareable exports require public-audience rights');
    await expect(readFile(refused)).rejects.toHaveProperty('code', 'ENOENT');
  } finally {
    await writeFile(lock, original);
  }
});

test('refuses authored inline media and unbundled CSS resource loads', async () => {
  const entry = join(dist, 'index.html');
  const original = await readFile(entry, 'utf8');
  const attempts = [
    {
      name: 'inline-media',
      html: original.replace(`/${assetPath}`, `data:image/svg+xml;base64,${Buffer.from(sample).toString('base64')}`),
      reason: 'Inline static media does not identify an approved export asset',
    },
    {
      name: 'inline-css',
      html: original.replace('</head>', `<style>body{background-image:url(/${assetPath})}</style></head>`),
      reason: 'Use a bundled stylesheet for media URLs',
    },
    {
      name: 'inline-style',
      html: original.replace('<body>', `<body style=background-image:url(/${assetPath})>`),
      reason: 'Use a bundled stylesheet for media URLs',
    },
  ];
  try {
    for (const attempt of attempts) {
      await writeFile(entry, attempt.html);
      const refused = join(scratch, `${attempt.name}.zip`);
      const result = runExport(refused);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(attempt.reason);
      await expect(readFile(refused)).rejects.toHaveProperty('code', 'ENOENT');
    }
  } finally {
    await writeFile(entry, original);
  }
});

test('refuses a modified packaged asset before creating an archive', async () => {
  await writeFile(join(dist, assetPath), 'changed');
  const refused = join(scratch, 'refused.zip');
  const result = runExport(refused);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('does not match the cache plan');
  await expect(readFile(refused)).rejects.toHaveProperty('code', 'ENOENT');
});
