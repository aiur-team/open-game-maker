import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

const launch = vi.hoisted(() => vi.fn());
const read = vi.hoisted(() => vi.fn());
vi.mock('../src/qa-artifact-access.js', () => ({ operatorArtifactRead: read }));
vi.mock('@ogm/gm-verify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ogm/gm-verify')>()),
  acquireSlot: async () => ({ release() {} }),
  launch,
}));

import { command } from '../src/commands/qa/games-cache.js';

it('allows the configured games host to load art during the cache measurement', async () => {
  const home = mkdtempSync(join(tmpdir(), 'games-cache-launch-'));
  const env = join(home, '.config/ogm/env');
  mkdirSync(env, { recursive: true });
  writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
  writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
  const newContext = vi.fn().mockRejectedValueOnce(new Error('stop after launch'));
  launch.mockResolvedValueOnce({ newContext, close: vi.fn() });

  await expect(
    command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out() {},
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { game: 'blobs' },
    ),
  ).rejects.toThrow('stop after launch');
  expect(launch).toHaveBeenCalledWith(expect.any(Boolean), false, true, [
    '--disable-features=LocalNetworkAccessChecks',
  ]);
});

it.each([true, false])('measures authenticated frame transfers; current asset available: %s', async (available) => {
  const home = mkdtempSync(join(tmpdir(), 'games-cache-proxy-'));
  const env = join(home, '.config/ogm/env');
  mkdirSync(env, { recursive: true });
  writeFileSync(
    join(env, 'api.env'),
    'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\nOGM_API_PORT=4300\nOGM_INTERNAL_TOKEN=secret\n',
  );
  writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
  const hash = 'a'.repeat(64);
  const assetPath = `/a/${hash}.png`;
  const rewrittenHash = 'c'.repeat(64);
  const privateHash = 'd'.repeat(64);
  read.mockImplementation(async ({ file }: { file: string }) =>
    file === 'assets/cache-plan.json'
      ? Response.json({
          entries: [
            { sourcePath: 'sprites/a b.png', url: assetPath, sha256: hash, bytes: 3 },
            { sourcePath: 'index.html', url: `/a/${'b'.repeat(64)}.html`, sha256: 'b'.repeat(64), bytes: 20 },
            { url: `./a/${rewrittenHash}.png`, sha256: rewrittenHash, bytes: 11 },
            { url: `../a/${privateHash}.png`, sha256: privateHash, bytes: 13 },
          ],
        })
      : new Response(file === 'index.html' ? '<html></html>' : 'png', {
          headers: { 'x-ogm-asset-content-type': file === 'index.html' ? 'text/html' : 'image/png' },
        }),
  );
  const handlers = new Map<string, (event: Record<string, unknown>) => void>();
  let requestId = 0;
  const emitRequest = (url: string, size: number, method = 'GET', status = 200) => {
    const id = String(++requestId);
    handlers.get('Network.requestWillBeSent')!({ requestId: id, timestamp: 1, request: { url, method } });
    handlers.get('Network.responseReceived')!({ requestId: id, timestamp: 2, response: { url, status, headers: {} } });
    handlers.get('Network.loadingFinished')!({ requestId: id, timestamp: 3, encodedDataLength: size });
  };
  const page = {
    evaluate: vi.fn().mockResolvedValue({
      gameId: 'game-id',
      builds: [
        { id: 'old', status: 'tested', artifact: 'present' },
        { id: 'new', status: 'tested', artifact: 'present' },
      ],
    }),
    goto: vi.fn(async (url: string) => {
      const build = new URL(url).searchParams.get('build');
      if (!build) return;
      const base = `https://app.example.test/api/v1/artifacts/bytes/game-id/${build}/`;
      // The new build shares every hash with the old one, so a working device cache fetches only its entry file.
      if (build === 'new' && available) emitRequest(`${base}index.html?frameObserver=2`, 20);
      if (build === 'old') {
        emitRequest(`${base}index.html?frameObserver=2`, 20);
        emitRequest(`${base}a/${hash}.png`, 5);
        emitRequest(`${base}a/${hash}.png`, 7);
        emitRequest(`${base}sprites/a%20b.png`, 3);
        emitRequest(`${base}a/${rewrittenHash}.png`, 11);
        emitRequest(`${base}a/${privateHash}.png`, 13);
        emitRequest(`${base}assets/a/${rewrittenHash}.png`, 100);
      }
      emitRequest(`${base}a/${hash}.png`, 100, 'HEAD');
      emitRequest(`${base}a/${hash}.png`, 100, 'GET', 404);
    }),
    waitForFunction: vi.fn(),
    waitForLoadState: vi.fn(),
  };
  const cdp = {
    send: vi.fn(),
    on: vi.fn((name: string, cb: (event: Record<string, unknown>) => void) => handlers.set(name, cb)),
  };
  const context = { newPage: async () => page, newCDPSession: async () => cdp, addCookies: vi.fn(), close: vi.fn() };
  launch.mockResolvedValueOnce({ newContext: async () => context, close: vi.fn() });
  const reports: string[] = [];

  const operation = command.run(
    {
      cwd: home,
      home,
      assetsRoot: null,
      skillsDir: null,
      config: { verifySoftwareGl: true, verifyQueue: true },
      json: true,
      limit: 10,
      fields: null,
      out: (line: string) => reports.push(line),
      err() {},
      emit() {},
      blobRoot: null,
      blocklistFile: null,
      env: {},
    },
    [],
    { game: 'blobs', 'after-publish': 'new' },
  );
  if (!available) {
    await expect(operation).rejects.toThrow('authenticated asset measurements unavailable for build new');
    return;
  }
  expect(await operation).toBe(0);
  expect(read.mock.calls.slice(-2).map(([input]) => [input.build, input.file])).toEqual([
    ['old', 'assets/cache-plan.json'],
    ['new', 'assets/cache-plan.json'],
  ]);
  expect(JSON.stringify({ calls: page.goto.mock.calls, reports })).not.toContain('secret');
  expect(page.goto.mock.calls.map(([url]) => url)).toEqual([
    'https://app.example.test/games',
    'https://app.example.test/g/game-id?test=1&build=old',
    'https://app.example.test/g/game-id?test=1&build=new',
  ]);
  expect(JSON.parse(reports.join(''))).toMatchObject({ totalBytesTransferred: 20, unexpectedTransfers: [], ok: true });
});
