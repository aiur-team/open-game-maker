import { describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { command } from '../src/commands/qa/health-check.js';
import type { GmContext } from '../src/command.js';
import {
  apiRestartedDuring,
  API_RESTART_WAITS_MS,
  capturesStarved,
  expectedHealthHttpError,
  drainHealthResponseReadings,
  healthCaptureFrame,
  healthFrameReady,
  healthMenuError,
  healthAssetFailure,
  healthResource,
  healthRequestFailure,
  healthRoleMatches,
  healthFrameBuildMatches,
  recordCaptureInterval,
  redactHealthText,
} from '../src/qa-health-check.js';
import { quietContext } from './helpers.js';

const { launchWebkit } = vi.hoisted(() => ({ launchWebkit: vi.fn() }));
vi.mock('@ogm/gm-verify', async () => ({
  acquireSlot: async () => ({ release() {} }),
  launchWebkit,
  openQaContext: (await import('./helpers.js')).openFakeContext,
  pageExceededMemory: async () => false,
}));
vi.mock('../src/qa-frame-control.js', () => ({
  measureBlankFrameRate: async () => 60,
  measureRenderedFrameRate: async () => 60,
}));

describe('health check diagnostics', () => {
  it('compares a valid frame path without returning its untrusted segments', () => {
    const compare = (url: string) => healthFrameBuildMatches(url, 'https://games.example.test', 'g1', 'b1');
    expect(compare('https://games.example.test/d/g1/b1/grant/index.html')).toBe(true);
    expect(compare('https://games.example.test/d/g1/b1/grant/')).toBe(true);
    expect(compare('https://games.example.test/g/g1/b1/')).toBe(true);
    expect(compare('https://games.example.test/frame-bootstrap/g1/b1/index.html')).toBe(true);
    expect(compare('https://games.example.test/frame-bootstrap/g1/b2/index.html')).toBe(false);
    expect(compare('https://games.example.test/frame-bootstrap/g2/b1/index.html')).toBeUndefined();
    expect(compare('https://other.example.test/frame-bootstrap/g1/b1/index.html')).toBeUndefined();
    expect(compare('https://games.example.test/frame-bootstrap/g1/b1/extra.html')).toBeUndefined();
    expect(compare('https://games.example.test/g/g1/b2/index.html?secret=value')).toBe(false);
    expect(compare('https://games.example.test/d/g1/private-grant')).toBeUndefined();
    expect(compare('https://games.example.test/d/g1/private-grant/other/index.html')).toBe(false);
    expect(compare('https://other.example.test/d/g1/b1/grant/index.html')).toBeUndefined();
    expect(compare('https://games.example.test/d/g2/b1/grant/index.html')).toBeUndefined();
    expect(compare('not a URL')).toBeUndefined();
  });
  it('reports an incomplete response drain when its time budget is exhausted', async () => {
    expect(await drainHealthResponseReadings([Promise.resolve()], 0)).toBe(false);
    expect(await drainHealthResponseReadings([], 0)).toBe(true);
  });
  it('drains response reads queued while an earlier read is pending', async () => {
    let finishFirst!: () => void;
    let finishSecond!: () => void;
    const readings = [
      new Promise<void>((resolve) => {
        finishFirst = resolve;
      }),
    ];
    let drained = false;
    const result = drainHealthResponseReadings(readings).then(() => {
      drained = true;
    });
    readings.push(
      new Promise<void>((resolve) => {
        finishSecond = resolve;
      }),
    );
    finishFirst();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(drained).toBe(false);
    finishSecond();
    await result;
    expect(drained).toBe(true);
  });
  it('retains early and recent capture attempts through sustained timeouts', () => {
    const intervals: Parameters<typeof recordCaptureInterval>[0] = [];
    for (let i = 0; i < 4100; i++)
      recordCaptureInterval(intervals, { startedAtMs: i, endedAtMs: i + 1, error: 'timeout' });
    expect(intervals).toHaveLength(4096);
    expect(intervals[0]?.startedAtMs).toBe(0);
    expect(intervals[2047]?.startedAtMs).toBe(2047);
    expect(intervals[2048]?.startedAtMs).toBe(2052);
    expect(intervals.at(-1)?.startedAtMs).toBe(4099);
  });
  it('recognizes only verified maker and admin fresh-sign-in denials for read-only agent routes', () => {
    const app = 'https://app.example.test';
    const check = (
      role: string,
      method: string,
      path: string,
      status: number,
      actual: string | undefined,
      error: string,
    ) => expectedHealthHttpError(role, method, `${app}${path}`, app, status, 'g1', false, actual, error);
    // Maker and admin health sessions have no agent proof, so agent routes answer fresh_sign_in_required.
    expect(check('maker', 'GET', '/api/v1/me/commands', 403, 'maker', 'forbidden')).toBe(false);
    for (const path of [
      '/api/v1/jobs',
      '/api/v1/energy',
      '/api/v1/me/core-commands',
      '/api/v1/me/executor/thread',
      '/api/v1/games/g1/commands',
    ]) {
      for (const role of ['maker', 'admin']) {
        expect(check(role, 'GET', path, 401, role, 'fresh_sign_in_required')).toBe(true);
        expect(check(role, 'GET', path, 401, role, 'unauthenticated')).toBe(false);
        expect(check(role, 'GET', path, 401, undefined, 'fresh_sign_in_required')).toBe(false);
        expect(check(role, 'POST', path, 401, role, 'fresh_sign_in_required')).toBe(false);
      }
      expect(check('maker', 'GET', path, 401, 'admin', 'fresh_sign_in_required')).toBe(false);
      expect(check('owner', 'GET', path, 401, 'owner', 'fresh_sign_in_required')).toBe(true);
      expect(check('player', 'GET', path, 401, 'player', 'fresh_sign_in_required')).toBe(false);
    }
    expect(check('maker', 'GET', '/api/v1/games/g2/commands', 401, 'maker', 'fresh_sign_in_required')).toBe(false);
    expect(check('player', 'GET', '/api/v1/me/commands', 403, 'player', 'forbidden')).toBe(false);
  });
  it('classifies capture failures without retaining sensitive exception text', async () => {
    const image = Buffer.from('frame');
    expect(await healthCaptureFrame(async () => image)).toEqual({ image, error: null });
    const timeout = Object.assign(new Error('private grant or URL'), { name: 'TimeoutError' });
    expect(
      await healthCaptureFrame(async () => {
        throw timeout;
      }),
    ).toEqual({ error: 'timeout' });
    expect(
      await healthCaptureFrame(async () => {
        throw new Error('private grant or URL');
      }),
    ).toEqual({ error: 'other' });
  });
  it('calls captures starved only when a first-frame failure had no finished canvas capture', () => {
    /* Blobs on Android drew 76 game frames in 3 s while all 11 canvas captures timed out; the P0 had no picture (#2260). */
    const firstFrame = ['game did not reach a ready first frame'];
    const timeout = { startedAtMs: 0, endedAtMs: 5_000, error: 'timeout' as const };
    expect(capturesStarved(firstFrame, [timeout, timeout])).toBe(true);
    // One finished capture means the check saw the canvas: a blank picture stays a game failure.
    expect(capturesStarved(firstFrame, [timeout, { ...timeout, error: null }])).toBe(false);
    expect(capturesStarved(firstFrame, [timeout, { ...timeout, error: 'other' }])).toBe(false);
    expect(capturesStarved(firstFrame, [])).toBe(false);
    expect(capturesStarved(['locator.tap: Timeout 30000ms exceeded.'], [timeout])).toBe(false);
  });
  it('distinguishes a blocked menu from browser closure and the overall deadline', () => {
    const timeout = Object.assign(new Error('locator.tap: Timeout 5000ms exceeded.'), { name: 'TimeoutError' });
    const closed = new Error('locator.tap: Target page, context or browser has been closed');
    expect(healthMenuError(timeout, false)).toEqual(new Error('the host menu button is covered or not actionable'));
    expect(healthMenuError(timeout, true)).toBe(timeout);
    expect(healthMenuError(closed, false)).toBe(closed);
  });
  it('requires a ready bridge, dismissed loading layer and nonblank game frame', () => {
    const trace = [
      { dir: 'in', t: 'ready' },
      { dir: 'in', t: 'load.done' },
    ];
    expect(healthFrameReady(trace, 12, 4, true)).toBe(false);
    expect(healthFrameReady(trace, 12, 4, false)).toBe(true);
    expect(healthFrameReady(trace, 0, 4, false)).toBe(false);
    expect(healthFrameReady(trace, Number.NaN, 4, false)).toBe(false);
    expect(
      healthFrameReady(
        [
          { dir: 'in', t: 'ready' },
          { dir: 'in', t: 'load.frame' },
        ],
        12,
        4,
        false,
      ),
    ).toBe(true);
    expect(healthFrameReady([{ dir: 'in', t: 'load.done' }], 12, 4, false)).toBe(false);
    expect(healthFrameReady([{ dir: 'in', t: 'ready' }], 12, 4, false)).toBe(false);
  });
  it('only tolerates the owner-only jobs feed for player sessions', () => {
    const app = 'https://app.example.test';
    expect(expectedHealthHttpError('owner', 'POST', `${app}/api/v1/games/g1/play`, app, 403, 'g1', false, 'qa')).toBe(
      true,
    );
    expect(
      expectedHealthHttpError('owner', 'POST', `${app}/api/v1/games/g1/play`, app, 403, 'g1', false, 'owner'),
    ).toBe(false);
    expect(expectedHealthHttpError('owner', 'GET', `${app}/api/v1/me/executor/thread`, app, 403, 'g1', false)).toBe(
      true,
    );
    expect(expectedHealthHttpError('owner', 'GET', `${app}/api/v1/jobs`, app, 403, 'g1', false)).toBe(false);
    expect(expectedHealthHttpError('player', 'GET', `${app}/api/v1/jobs?state=active`, app, 403, 'g1', false)).toBe(
      true,
    );
    expect(expectedHealthHttpError('maker', 'GET', `${app}/api/v1/jobs`, app, 403, 'g1', false)).toBe(false);
    expect(expectedHealthHttpError('player', 'GET', `${app}/api/v1/games/g1/commands`, app, 403, 'g1', false)).toBe(
      true,
    );
    expect(expectedHealthHttpError('player', 'GET', `${app}/api/v1/games/g2/commands`, app, 403, 'g1', false)).toBe(
      false,
    );
    expect(expectedHealthHttpError('maker', 'GET', `${app}/api/v1/me/core-commands`, app, 403, 'g1', false)).toBe(true);
    expect(expectedHealthHttpError('admin', 'GET', `${app}/api/v1/me/executor/thread`, app, 403, 'g1', false)).toBe(
      true,
    );
    expect(expectedHealthHttpError('player', 'GET', `${app}/api/v1/games/g1/published`, app, 404, 'g1', false)).toBe(
      true,
    );
    expect(expectedHealthHttpError('player', 'GET', `${app}/api/v1/games/g1/published`, app, 404, 'g1', true)).toBe(
      false,
    );
    expect(expectedHealthHttpError('owner', 'GET', `${app}/api/v1/jobs`, app, 403, 'g1', false)).toBe(false);
    expect(expectedHealthHttpError('player', 'POST', `${app}/api/v1/jobs`, app, 403, 'g1', false)).toBe(false);
    expect(expectedHealthHttpError('player', 'GET', `${app}/api/v1/games`, app, 403, 'g1', false)).toBe(false);
    expect(
      expectedHealthHttpError('player', 'GET', `https://other.example.test/api/v1/jobs`, app, 403, 'g1', false),
    ).toBe(false);
  });
  it('returns structured failures using the global JSON and fields options', async () => {
    const root = mkdtempSync(join(tmpdir(), 'health-json-'));
    const out: string[] = [];
    try {
      const ctx = {
        cwd: root,
        env: { OGM_ENV_DIR: root },
        json: true,
        fields: ['verdict', 'failures'],
        out: (value: string) => out.push(value),
      } as GmContext;
      const code = await command.run(ctx, ['g1', 'b1'], { role: 'owner', device: 'iphone', out: 'out' });
      expect(code).not.toBe(0);
      expect(JSON.parse(out[0]!)).toEqual({ verdict: 'fail', failures: ['app or games origin is missing'] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  // The internal app preview (#1660) is checked with the same session as prod, so the origin must come from the flag.
  it('opens the app origin given by --app instead of the one in api.env', async () => {
    const root = mkdtempSync(join(tmpdir(), 'health-app-'));
    const out: string[] = [];
    try {
      writeFileSync(join(root, 'api.env'), 'OGM_GAMES_ORIGIN=https://games.example.test:10000\n');
      const ctx = {
        cwd: root,
        env: { OGM_ENV_DIR: root },
        json: true,
        fields: ['verdict', 'failures'],
        out: (value: string) => out.push(value),
      } as GmContext;
      const flags = { role: 'owner', device: 'iphone', out: 'out' };
      await command.run(ctx, ['g1', 'b1'], flags);
      await command.run(ctx, ['g1', 'b1'], { ...flags, app: 'https://preview.example.test:8444' });
      expect(out.map((line) => JSON.parse(line).failures)).toEqual([
        ['app or games origin is missing'],
        ['missing owner session'],
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it.each([
    { base: '/d/g1/b1/grant/', file: 'assets/cache-plan.json', required: false },
    { base: '/g/g1/b1/', file: 'assets/cache-plan.json', required: false },
    { base: '/d/g1/b1/grant/', file: 'assets/startup.js', required: true },
    { base: '/d/g1/b1/grant/', file: 'assets/cache-plan.json', required: false, startupError: true },
    { base: '/api/v1/artifacts/bytes/g1/b1/', file: 'assets/startup.js', required: true },
    { base: '/api/v1/artifacts/bytes/g1/b1/', file: 'assets/cache-plan.json', required: false },
    {
      base: '/api/v1/artifacts/bytes/g1/b1/',
      file: 'assets/startup.js',
      required: false,
      authorizationLost: true,
    },
  ])('records evidence from $base for $file', async ({ base, file, required, startupError, authorizationLost }) => {
    const root = mkdtempSync(join(tmpdir(), 'health-release-'));
    const app = 'https://app.example.test';
    const games = 'https://games.example.test';
    const authenticated = base.startsWith('/api/');
    const entry = authenticated ? `${games}/frame-bootstrap/g1/b1/index.html` : `${games}${base}index.html`;
    const trace = startupError ? [] : [{ ms: 100, dir: 'in', t: 'error', n: 1 }];
    const startupMessage = 'startup failed for fixture-session';
    try {
      writeFileSync(join(root, 'api.env'), `OGM_APP_ORIGIN=${app}\nOGM_GAMES_ORIGIN=${games}\n`);
      writeFileSync(
        join(root, 'qa-health-player.env'),
        'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=fixture-session\n',
        { mode: 0o600 },
      );
      const listeners = new Map<string, (event: unknown) => void>();
      let reportError: ((source: unknown, message: unknown) => void) | undefined;
      const respond = (url: string, status: number, navigation = false, method = 'GET', missing = true) =>
        listeners.get('response')!({
          url: () => url,
          status: () => status,
          ok: () => status === 200,
          request: () => ({
            url: () => url,
            method: () => method,
            frame: () => mainFrame,
            headers: () => ({ 'x-ogm-artifact-request': '1' }),
            isNavigationRequest: () => navigation,
          }),
          headers: () => (status === 404 && missing ? { 'x-ogm-artifact-status': 'missing' } : {}),
          json: async () => ({ buildId: 'b1', releaseId: 'r1' }),
        });
      const tile = {
        filter: () => tile,
        and: () => tile,
        locator: () => tile,
        first: () => tile,
        tap: async () => {},
      };
      const mainFrame = { parentFrame: () => null, url: () => `${app}/g/g1` };
      const gameFrame = { parentFrame: () => mainFrame, url: () => entry };
      const page = {
        on: (event: string, listener: (payload: unknown) => void) => listeners.set(event, listener),
        goto: async () => {},
        locator: () => tile,
        waitForURL: async () => {
          respond(`${app}/api/v1/games/g1/published`, 200);
          respond(entry, 200, true, authenticated ? 'POST' : 'GET');
          if (authenticated && !authorizationLost) respond(`${app}${base}index.html`, 200);
          respond(`${authenticated ? app : games}${base}${file}`, 404, false, 'GET', !authorizationLost);
          listeners.get('console')!({
            type: () => 'error',
            text: () => 'Failed to load resource: the server responded with a status of 404',
          });
          if (startupError && reportError) {
            reportError({ page, frame: mainFrame }, 'unrelated shell error');
            reportError(
              { page, frame: { ...gameFrame, url: () => `${games}/g/g1/other/index.html` } },
              'other build error',
            );
            reportError({ page, frame: gameFrame }, startupMessage);
          }
        },
        getByRole: () => ({ isVisible: async () => true }),
        evaluate: vi
          .fn()
          .mockResolvedValueOnce({
            me: { user: { id: 'player' }, capability: 'player', platformRole: 'none' },
            game: { ownerId: 'owner' },
          })
          .mockResolvedValueOnce({ bridge: 'error', trace }),
        mainFrame: () => mainFrame,
        frames: () => (startupError ? [mainFrame] : [mainFrame, gameFrame]),
        screenshot: async () => {},
      };
      launchWebkit.mockResolvedValue({
        newContext: async () => ({
          ...quietContext,
          exposeBinding: async (_name: string, binding: typeof reportError) => {
            reportError = binding;
          },
          newPage: async () => page,
          close: async () => {},
        }),
        close: async () => {},
      });
      const ctx = {
        cwd: root,
        env: { OGM_ENV_DIR: root },
        config: { runtimeDir: root },
        out() {},
      } as GmContext;
      expect(
        await command.run(ctx, ['g1', 'b1'], { role: 'player', device: 'iphone', out: 'out', 'expect-build': true }),
      ).toBe(1);
      expect(JSON.parse(readFileSync(join(root, 'out/health-check.json'), 'utf8'))).toMatchObject({
        trace,
        observedReleaseIds: ['r1'],
        observedBuild: 'b1',
        buildDocumentLoaded: !authorizationLost,
        releaseTransportFailed: !!authorizationLost,
        missingBuildFiles: required ? [file] : [],
        gameFrameFaults: startupError
          ? [createHash('sha256').update('startup failed for <redacted>').digest('hex')]
          : [],
        failures: [
          ...(startupError ? ['the game frame reported an uncaught JavaScript error'] : []),
          'the shell shows Try again',
          ...(required ? [expect.stringContaining('game asset HTTP 404:')] : []),
          ...(authorizationLost ? [expect.stringContaining('HTTP 404 https://app.example.test/')] : []),
        ],
        httpErrors: [expect.stringContaining(file)],
      });
    } finally {
      launchWebkit.mockReset();
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('redacts grants even in relative paths from untrusted console messages', () => {
    expect(redactHealthText('failure /d/game/build/bearer-token/file')).toBe('failure /d/game/build/<redacted>/file');
  });
  // Each leg must really be the account type it reports (core#2272: player, maker, admin).
  it('requires each session to actually be the requested account type', () => {
    const game = { ownerId: 'owner' };
    const owner = { user: { id: 'owner' }, capability: 'creator', platformRole: 'none' };
    const player = { user: { id: 'player' }, capability: 'player', platformRole: 'none' };
    const maker = { user: { id: 'maker' }, capability: 'creator', platformRole: 'none' };
    const admin = { user: { id: 'admin' }, capability: 'creator', platformRole: 'admin' };
    const qa = { user: { id: 'qa' }, capability: 'creator', platformRole: 'qa' };
    for (const me of [owner, qa, admin]) expect(healthRoleMatches('owner', me, game)).toBe(true);
    expect(healthRoleMatches('owner', { user: { id: 'qa' }, platformRole: 'none' }, game)).toBe(false);
    expect(healthRoleMatches('owner', { platformRole: 'qa' }, game)).toBe(false);
    expect(healthRoleMatches('player', player, game)).toBe(true);
    expect(healthRoleMatches('maker', maker, game)).toBe(true);
    expect(healthRoleMatches('admin', admin, game)).toBe(true);
    for (const role of ['player', 'maker', 'admin']) {
      expect(healthRoleMatches(role, qa, game)).toBe(false);
      // The owner of the game would see it whatever its type, so it proves nothing about the type's access.
      expect(healthRoleMatches(role, { ...owner, capability: role === 'player' ? 'player' : 'creator' }, game)).toBe(
        false,
      );
    }
    expect(healthRoleMatches('player', maker, game)).toBe(false);
    expect(healthRoleMatches('maker', player, game)).toBe(false);
    expect(healthRoleMatches('maker', admin, game)).toBe(false);
    expect(healthRoleMatches('admin', maker, game)).toBe(false);
    expect(healthRoleMatches('maker', { ...maker, platformRole: 'maintainer' }, game)).toBe(false);
    expect(healthRoleMatches('owner', player, game)).toBe(false);
    expect(healthRoleMatches('family', player, game)).toBe(false);
    expect(healthRoleMatches('owner', {}, game)).toBe(false);
  });
  it('reports missing and forbidden game assets without leaking grants or query strings', () => {
    expect(
      healthAssetFailure('https://games.example/d/g_1/b_1/secret/script.js?token=secret', 'https://games.example', 403),
    ).toBe('game asset HTTP 403: https://games.example/d/g_1/b_1/<redacted>/script.js');
    expect(healthAssetFailure('https://games.example/g/a/b/main.js', 'https://games.example', 404)).toContain(
      'HTTP 404',
    );
    expect(healthAssetFailure('https://other.example/missing', 'https://games.example', 404)).toBeUndefined();
    expect(healthAssetFailure('https://games.example/ok', 'https://games.example', 200)).toBeUndefined();
    expect(healthResource('invalid')).toBe('<invalid URL>');
    expect(healthResource('https://app.example.test/api/v1/invites/secret?key=secret')).toBe(
      'https://app.example.test/api/v1/invites/<redacted>',
    );
  });

  it('keeps a failed request reason to a fixed category without browser text', () => {
    expect(healthRequestFailure('net::ERR_ABORTED')).toBe('net::ERR_ABORTED');
    expect(healthRequestFailure('net::ERR_NAME_NOT_RESOLVED')).toBe('net::ERR_NAME_NOT_RESOLVED');
    expect(healthRequestFailure('Operation was cancelled')).toBe('cancelled');
    expect(healthRequestFailure('The request timed out.')).toBe('timeout');
    expect(healthRequestFailure('Could not connect to server')).toBe('connection');
    expect(healthRequestFailure('net::ERR_X https://games.example/d/g/b/grant')).toBe('other');
    expect(healthRequestFailure('Blocked https://games.example/d/g/b/grant')).toBe('other');
    expect(healthRequestFailure(undefined)).toBe('unknown');
  });
});

// A deploy restart drops prod for seconds (#2377): a check that failed across one must not page as a game failure.
describe('API restart window', () => {
  async function withHealthz(uptimeSec: () => number | undefined, run: (port: string) => Promise<void>) {
    const server = createServer((_req, res) => {
      const uptime = uptimeSec();
      if (uptime === undefined) {
        res.statusCode = 502;
        return res.end('{}');
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, service: 'api', version: 'test', uptimeSec: uptime }));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      await run(String((server.address() as AddressInfo).port));
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  }
  const now = () => 1_000_000_000;
  const noWait = async () => undefined;

  it('reports an API that started during the check, or just before it began', async () => {
    await withHealthz(
      () => 20,
      async (port) => {
        expect(await apiRestartedDuring(port, now() - 60_000, noWait, now)).toBe(now() - 20_000);
        expect(await apiRestartedDuring(port, now() - 10_000, noWait, now)).toBe(now() - 20_000);
      },
    );
  });
  it('does not excuse a failure when the API has been up since well before the check', async () => {
    await withHealthz(
      () => 3_600,
      async (port) => {
        expect(await apiRestartedDuring(port, now() - 60_000, noWait, now)).toBeUndefined();
      },
    );
    await withHealthz(
      () => 50,
      async (port) => {
        expect(await apiRestartedDuring(port, now() - 10_000, noWait, now)).toBeUndefined();
      },
    );
  });
  it('waits out an API that is still restarting when the check ends', async () => {
    let up = false;
    const waits: number[] = [];
    await withHealthz(
      () => (up ? 1 : undefined),
      async (port) => {
        const sleep = async (ms: number) => {
          waits.push(ms);
          if (waits.length === 2) up = true;
        };
        expect(await apiRestartedDuring(port, now() - 30_000, sleep, now)).toBe(now() - 1_000);
      },
    );
    expect(waits).toEqual(API_RESTART_WAITS_MS.slice(0, 2));
  });
  it('treats an API that never answers as an outage, not a restart', async () => {
    const waits: number[] = [];
    await withHealthz(
      () => undefined,
      async (port) => {
        const sleep = async (ms: number) => void waits.push(ms);
        expect(await apiRestartedDuring(port, now() - 30_000, sleep, now)).toBeUndefined();
      },
    );
    expect(waits).toEqual(API_RESTART_WAITS_MS);
    expect(await apiRestartedDuring(undefined, now(), noWait, now)).toBeUndefined();
  });
});
