import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { command } from '../src/commands/qa/play-check.js';
import { gm, tempDir } from './helpers.js';

const { acquireSlot, launch, pageExceededMemory, recordPlayCheck, watchReviewCrash } = vi.hoisted(() => ({
  acquireSlot: vi.fn(),
  launch: vi.fn(),
  pageExceededMemory: vi.fn(async () => false),
  recordPlayCheck: vi.fn(async () => undefined as string | undefined),
  watchReviewCrash: vi.fn(() => ({ crashed: () => false, dispose: () => {} })),
}));
vi.mock('../src/qa-play-report.js', () => ({ recordPlayCheck }));
vi.mock('@ogm/gm-verify', () => ({
  acquireSlot,
  hostControl: () => undefined,
  launchWebkit: launch,
  pageExceededMemory,
  watchReviewCrash,
  sampleReviewMemory: async () => ({ heap: null, images: null }),
  REVIEW_PHONE_USER_AGENT: 'iPhone WebKit test agent',
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  pageExceededMemory.mockReset().mockResolvedValue(false);
  recordPlayCheck.mockReset().mockResolvedValue(undefined);
  watchReviewCrash.mockReset().mockReturnValue({ crashed: () => false, dispose: () => {} });
});

describe('qa play-check published build', () => {
  it.each([
    { stage: 'missing origins', api: '', qa: '', diagnostic: 'OGM_APP_ORIGIN and OGM_GAMES_ORIGIN must be set' },
    {
      stage: 'invalid origin',
      api: 'OGM_APP_ORIGIN=not-a-url\nOGM_GAMES_ORIGIN=https://games.example.test\n',
      qa: '',
      diagnostic: 'OGM_APP_ORIGIN and OGM_GAMES_ORIGIN must be set',
    },
    {
      stage: 'missing session',
      api: 'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\n',
      qa: '',
      diagnostic: 'missing the QA session',
    },
    {
      stage: 'expired session',
      api: 'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\n',
      qa: 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=value\nOGM_QA_SESSION_EXPIRES=2000-01-01T00:00:00Z\n',
      diagnostic: 'the QA session expired',
    },
    {
      stage: 'refused scoped access',
      api: 'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\nOGM_INTERNAL_TOKEN=fixture\nOGM_API_PORT=1234\n',
      qa: 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=value\n',
      diagnostic: 'scoped build access refused (operator artifact access returned HTTP 403)',
    },
  ])('reports $stage as host-inconclusive in the direct CLI', async ({ stage, api, qa, diagnostic }) => {
    const root = tempDir();
    try {
      const env = join(root, 'env');
      mkdirSync(env);
      writeFileSync(join(env, 'api.env'), api);
      writeFileSync(join(env, 'qa.env'), qa);
      const fetcher = vi.fn(async () => new Response(null, { status: 403 }));
      vi.stubGlobal('fetch', fetcher);
      launch.mockReset();
      const result = await gm(['qa', 'play-check', 'game', 'build', '--out', 'out', '--json'], {
        cwd: root,
        env: { OGM_ENV_DIR: env },
      });
      expect(result.code).toBe(75);
      expect(result.err.join('\n')).toContain(diagnostic);
      const json = JSON.parse(result.out[0]!);
      const report = JSON.parse(readFileSync(join(root, 'out/play-check.json'), 'utf8'));
      expect(json.verdict).toBe('inconclusive-host');
      expect(report.verdict).toBe('inconclusive-host');
      expect(report.failures).toEqual([expect.stringContaining(`phone: qa play-check: ${diagnostic}`)]);
      expect(report.viewports.map((view: { viewport: string }) => view.viewport)).toEqual(['phone']);
      expect(fetcher).toHaveBeenCalledTimes(stage === 'refused scoped access' ? 1 : 0);
      expect(launch).not.toHaveBeenCalled();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it.each([
    { manifest: '503', design: 'ok', verdict: 'inconclusive-host', code: 75 },
    { manifest: '429', design: 'ok', verdict: 'inconclusive-host', code: 75 },
    { manifest: '401', design: 'ok', verdict: 'inconclusive-host', code: 75 },
    { manifest: '403', design: 'ok', verdict: 'inconclusive-host', code: 75 },
    { manifest: 'network', design: 'ok', verdict: 'inconclusive-host', code: 75 },
    { manifest: 'invalid', design: 'ok', verdict: 'fail', code: 1 },
    { manifest: '404', design: 'ok', verdict: 'inconclusive-host', code: 75 },
    { manifest: '503', design: '404', verdict: 'inconclusive-host', code: 75 },
    { manifest: '503', design: 'null', verdict: 'fail', code: 1 },
  ])('reports manifest $manifest and design $design as $verdict', async ({ manifest, design, verdict, code }) => {
    const root = tempDir();
    try {
      const env = join(root, 'env');
      mkdirSync(env);
      writeFileSync(
        join(env, 'api.env'),
        'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\n',
      );
      writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=value\n');
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: URL) => {
          const result = url.pathname.endsWith('manifest.json') ? manifest : design;
          if (result === 'network') throw new TypeError('fetch failed');
          if (['503', '429', '401', '403', '404'].includes(result))
            return new Response(null, { status: Number(result) });
          return new Response(result === 'invalid' ? '{' : result === 'null' ? 'null' : '{}', { status: 200 });
        }),
      );
      launch.mockReset();
      const ctx = {
        cwd: root,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: false,
        limit: 10,
        fields: null,
        out() {},
        err() {},
        emit() {},
        blobRoot: null,
        env: { OGM_ENV_DIR: env },
      };
      vi.useFakeTimers();
      const checking = command.run(ctx, ['game', 'build'], { out: 'out', timeout: 170, stall: 0 });
      await vi.runAllTimersAsync();
      expect(await checking).toBe(code);
      const report = JSON.parse(readFileSync(join(root, 'out/play-check.json'), 'utf8'));
      expect(report.verdict).toBe(verdict);
      expect(report.checks[0][verdict === 'fail' ? 'game' : 'host'].reason).toContain('published build fetch');
      expect(launch).not.toHaveBeenCalled();
      if (verdict === 'fail') {
        // The same path distinguishes a broken artifact from a 404 that could be a denied grant.
        vi.stubGlobal(
          'fetch',
          vi.fn(async () => new Response(null, { status: 404 })),
        );
        const denied = command.run(ctx, ['game', 'build'], { out: 'denied', timeout: 170, stall: 0 });
        await vi.runAllTimersAsync();
        expect(await denied).toBe(75);
        expect(JSON.parse(readFileSync(join(root, 'denied/play-check.json'), 'utf8')).verdict).toBe(
          'inconclusive-host',
        );
      }
    } finally {
      vi.useRealTimers();
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('retries a publish race and reports a capture-slot failure after fetching', async () => {
    const root = tempDir();
    try {
      const env = join(root, 'env');
      mkdirSync(env);
      writeFileSync(
        join(env, 'api.env'),
        'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\n',
      );
      writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=value\n');
      let manifestAttempts = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: URL) => {
          if (url.pathname.endsWith('manifest.json') && manifestAttempts++ === 0)
            return new Response(null, { status: 404 });
          return new Response('{"playArea":{"tap":""}}', { status: 200 });
        }),
      );
      acquireSlot.mockRejectedValue(new Error('no free capture slot after 90000 ms'));
      const ctx = {
        cwd: root,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: false,
        limit: 10,
        fields: null,
        out() {},
        err() {},
        emit() {},
        blobRoot: null,
        env: { OGM_ENV_DIR: env },
      };
      /* A capture slot the host never gave is the host's problem, not the game's (#2150). */
      expect(await command.run(ctx, ['game', 'build'], { out: 'out', timeout: 170, stall: 0 })).toBe(75);
      const report = JSON.parse(readFileSync(join(root, 'out/play-check.json'), 'utf8'));
      expect(report.verdict).toBe('inconclusive-host');
      expect(report.checks[0]).toMatchObject({
        verdict: 'inconclusive-host',
        device: { profile: 'phone', width: 390, height: 844 },
        host: { reason: expect.stringContaining('capture slot') },
      });
      /* The 404 is retried once; the landscape fetch never happens (below). */
      expect(manifestAttempts).toBe(2);
      /* The other orientation would meet the same host: it is not played until the host can run it. */
      expect(report.viewports.map((entry: { viewport: string }) => entry.viewport)).toEqual(['phone']);
      expect(report.viewports[0].failures).toEqual([expect.stringContaining('capture slot: no free capture slot')]);
      expect(acquireSlot).toHaveBeenCalledWith(expect.objectContaining({ waitMs: 90_000 }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 10_000);
  it('retains a missing session diagnosis in the combined report', async () => {
    const root = tempDir();
    try {
      const env = join(root, 'env');
      mkdirSync(env);
      writeFileSync(
        join(env, 'api.env'),
        'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\n',
      );
      const ctx = {
        cwd: root,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: false,
        limit: 10,
        fields: null,
        out() {},
        err() {},
        emit() {},
        blobRoot: null,
        env: { OGM_ENV_DIR: env },
      };
      expect(await command.run(ctx, ['game', 'build'], { out: 'out', timeout: 170, stall: 0 })).toBe(75);
      const report = JSON.parse(readFileSync(join(root, 'out/play-check.json'), 'utf8'));
      expect(report.failures).toEqual([expect.stringContaining('phone: qa play-check: missing the QA session')]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('preserves existing reports when arguments are invalid', async () => {
    const root = tempDir();
    try {
      mkdirSync(join(root, 'out', 'phone'), { recursive: true });
      writeFileSync(join(root, 'out', 'play-check.json'), 'aggregate');
      writeFileSync(join(root, 'out', 'phone', 'play-check.json'), 'portrait');
      const ctx = {
        cwd: root,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: false,
        limit: 10,
        fields: null,
        out() {},
        err() {},
        emit() {},
        blobRoot: null,
        env: { OGM_ENV_DIR: join(root, 'empty-env') },
      };
      await expect(command.run(ctx, ['invalid/id', 'build'], { out: 'out', timeout: 170, stall: 0 })).rejects.toThrow(
        'invalid game or build id',
      );
      expect(readFileSync(join(root, 'out', 'play-check.json'), 'utf8')).toBe('aggregate');
      expect(readFileSync(join(root, 'out', 'phone', 'play-check.json'), 'utf8')).toBe('portrait');
      expect(await command.run(ctx, ['game', 'build'], { out: 'out', timeout: 170, stall: 0 })).toBe(75);
      expect(JSON.parse(readFileSync(join(root, 'out', 'play-check.json'), 'utf8')).failures).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it.each([
    'context',
    'setup memory',
    'cookies',
    'init script',
    'page',
    'route',
    'setup crash',
    'setup deadline',
    'before navigation page error',
    'navigation',
    'navigation timeout',
    'navigation crash',
    'navigation memory',
    'navigation deadline',
    'navigation page error',
    'after navigation',
    'after navigation crash',
    'after navigation memory',
    'after navigation deadline',
    'after navigation page error',
  ])('classifies %s failures and cleans up the browser', async (stage) => {
    const root = tempDir();
    try {
      const env = join(root, 'env');
      mkdirSync(env);
      writeFileSync(
        join(env, 'api.env'),
        'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\n',
      );
      writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=value\n');
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('{"playArea":{"directToPlay":true}}', { status: 200 })),
      );
      const release = vi.fn();
      acquireSlot.mockReset().mockResolvedValue({ release });
      const fail = () => {
        throw Object.assign(
          new Error(`${stage} stopped`),
          stage === 'navigation timeout' ? { name: 'TimeoutError' } : {},
        );
      };
      let stopSetup: ((error: Error) => void) | undefined;
      let onPageError: ((error: Error) => void) | undefined;
      const page = {
        route: vi.fn(
          stage === 'route' || stage === 'setup crash' || stage === 'before navigation page error' ? fail : () => {},
        ),
        on: vi.fn((_event: string, handler: (error: Error) => void) => {
          onPageError = handler;
          if (stage === 'before navigation page error') handler(new Error('unopened page'));
        }),
        goto: vi.fn(() => {
          if (stage === 'navigation page error' || stage === 'after navigation page error')
            onPageError?.(new Error('broken game'));
          if (
            [
              'navigation',
              'navigation timeout',
              'navigation crash',
              'navigation memory',
              'navigation page error',
            ].includes(stage)
          )
            return fail();
          if (stage === 'navigation deadline') return new Promise((_, reject) => (stopSetup = reject));
        }),
        getByRole: vi.fn(),
        evaluate: vi.fn(async (fn: () => unknown) => {
          if (fn.name === 'samplePlayFrames') return 30;
          if (fn.name === 'webglRenderer') return null;
          if (stage === 'after navigation deadline') return new Promise((_, reject) => (stopSetup = reject));
          throw new Error('bridge unavailable');
        }),
      };
      const context = {
        addCookies: vi.fn(stage === 'cookies' ? fail : () => {}),
        addInitScript: vi.fn(stage === 'init script' ? fail : () => {}),
        newPage: vi.fn(stage === 'page' ? fail : () => page),
      };
      const newContext = vi.fn(() => {
        if (stage === 'context' || stage === 'setup memory') return fail();
        if (stage === 'setup deadline') return new Promise((_, reject) => (stopSetup = reject));
        return context;
      });
      const close = vi.fn(async () => stopSetup?.(new Error('browser closed during setup')));
      if (stage.endsWith('memory')) pageExceededMemory.mockResolvedValue(true);
      if (stage.endsWith('crash')) watchReviewCrash.mockReturnValue({ crashed: () => true, dispose: () => {} });
      launch.mockReset().mockResolvedValue({ newContext, close });
      const ctx = {
        cwd: root,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: false,
        limit: 10,
        fields: null,
        out() {},
        err() {},
        emit() {},
        blobRoot: null,
        env: { OGM_ENV_DIR: env },
      };
      const gameFailure = stage.startsWith('after navigation') || stage === 'navigation page error';
      expect(
        await command.run(ctx, ['game', 'build'], {
          out: 'out',
          timeout: stage.endsWith('deadline') ? 0.001 : 170,
          stall: 0,
        }),
      ).toBe(gameFailure ? 1 : 75);
      const report = JSON.parse(readFileSync(join(root, 'out/play-check.json'), 'utf8'));
      expect(report.verdict).toBe(gameFailure ? 'fail' : 'inconclusive-host');
      expect(report.viewports.map((entry: { viewport: string }) => entry.viewport)).toEqual(
        gameFailure ? ['phone', 'phone-landscape'] : ['phone'],
      );
      expect(newContext.mock.calls.map(([options]) => options.viewport)).toEqual(
        gameFailure
          ? [
              { width: 390, height: 844 },
              { width: 844, height: 390 },
            ]
          : [{ width: 390, height: 844 }],
      );
      expect(release).toHaveBeenCalledTimes(gameFailure ? 2 : 1);
      expect(close).toHaveBeenCalledTimes((stage.endsWith('deadline') ? 2 : 1) * (gameFailure ? 2 : 1));
      if (!gameFailure) {
        expect(report.checks[0]).toMatchObject({
          verdict: 'inconclusive-host',
          path: stage.startsWith('navigation') ? ['open the game'] : [],
          host: { reason: expect.stringContaining('check/host problem: browser setup:') },
        });
        expect(report.checks[0].game).toBeUndefined();
        expect(page.goto).toHaveBeenCalledTimes(stage.startsWith('navigation') ? 1 : 0);
        if (stage.endsWith('deadline') || stage.endsWith('memory')) expect(report.failures[0]).toContain('exceeded');
        else expect(report.failures[0]).toContain(`${stage} stopped`);
        if (stage === 'before navigation page error')
          expect(report.viewports[0].errors).not.toContain('pageerror: unopened page');
      } else if (stage.endsWith('page error')) {
        expect(report.failures[0]).toContain('game/shell problem: pageerror: broken game');
      } else {
        expect(report.failures[0]).toContain(
          stage === 'after navigation crash'
            ? 'WebKit tab crash'
            : stage === 'after navigation memory'
              ? 'page exceeded 4 GB'
              : stage === 'after navigation deadline'
                ? 'exceeded'
                : 'check/host problem: could not read browser bridge state',
        );
        expect(report.failures[0]).not.toContain('browser setup:');
        expect(page.goto).toHaveBeenCalledTimes(2);
      }
      if (gameFailure) {
        // The same command distinguishes an observed game failure from missing host credentials.
        rmSync(join(env, 'qa.env'));
        expect(await command.run(ctx, ['game', 'build'], { out: 'missing-session', timeout: 170, stall: 0 })).toBe(75);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it.each([
    { declared: true, failLandscape: false, requireReplay: false },
    { declared: true, failLandscape: false, requireReplay: false, unrecorded: true },
    { declared: false, failLandscape: false, requireReplay: false },
    { declared: true, failLandscape: true, requireReplay: false },
    { declared: true, failLandscape: true, requireReplay: false, firstPageError: true },
    { declared: true, failLandscape: false, requireReplay: true },
    { declared: true, failLandscape: false, requireReplay: true, starved: true },
    { declared: true, failLandscape: false, requireReplay: false, memoryExceeded: true },
    { declared: true, failLandscape: false, requireReplay: false, starved: true, pageError: true },
    { declared: true, failLandscape: false, requireReplay: true, closeStuck: true },
    { declared: true, failLandscape: false, requireReplay: false, pageError: true, closeStuck: true },
    { declared: true, failLandscape: false, requireReplay: false, firstPageError: true, closeStuck: true },
    // Blobs build_01M955SJ2BMKZP5HDDYWNV0S5W: the Play tap timed out, then the frame probe and the browser close failed.
    { declared: true, failLandscape: false, requireReplay: false, tapTimeout: true, closeStuck: true },
    // Open-Games #1493: software WebKit fired a frame every ~10 s on a backdrop-filter screen, so every tap timed out.
    { declared: true, failLandscape: false, requireReplay: false, tapTimeout: true, starved: true },
    { declared: true, failLandscape: false, requireReplay: false, tapTimeout: true, starvesDuringTap: true },
    { declared: true, failLandscape: false, requireReplay: false, tapTimeout: true, starved: true, pageError: true },
    // #2180: the build plays, but its game menu cannot be left.
    { declared: true, failLandscape: false, requireReplay: false, noLeaveGame: true },
    // #2180: a declared screen that forgot Back.
    { declared: true, failLandscape: false, requireReplay: false, brokenScreen: true },
  ])(
    'checks direct play after capture ($declared, landscape failure $failLandscape, replay required $requireReplay, unrecorded $unrecorded)',
    async ({
      declared,
      failLandscape,
      requireReplay,
      starved,
      memoryExceeded,
      pageError,
      closeStuck,
      firstPageError,
      tapTimeout,
      starvesDuringTap,
      noLeaveGame,
      brokenScreen,
      unrecorded,
    }) => {
      const root = tempDir();
      try {
        const env = join(root, 'env');
        mkdirSync(env);
        writeFileSync(
          join(env, 'api.env'),
          'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\n',
        );
        writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=value\n');
        vi.stubGlobal(
          'fetch',
          vi.fn(
            async () =>
              new Response(
                JSON.stringify({
                  playArea: { tap: tapTimeout ? 'Play' : '', ...(declared ? { directToPlay: true } : {}) },
                  controlBindings: { KeyD: 'move.right' },
                  ...(brokenScreen ? { screens: [{ id: 'lobby', tap: 'Online VS' }] } : {}),
                }),
                { status: 200 },
              ),
          ),
        );
        acquireSlot.mockReset().mockResolvedValue({ release: vi.fn() });
        pageExceededMemory.mockResolvedValue(!!memoryExceeded);
        if (unrecorded) {
          recordPlayCheck.mockResolvedValue('the API did not record the play');
          let now = Date.now();
          vi.spyOn(Date, 'now').mockImplementation(() => (now += 100));
        }
        const flat = (color: string) =>
          sharp({ create: { width: 32, height: 32, channels: 3, background: color } })
            .png()
            .toBuffer();
        const before = await sharp(await flat('#000'))
          .composite([
            {
              input: await sharp(await flat('#fff'))
                .resize(16, 32)
                .toBuffer(),
              left: 16,
              top: 0,
            },
          ])
          .png()
          .toBuffer();
        const moved = await sharp(await flat('#fff'))
          .composite([
            {
              input: await sharp(await flat('#000'))
                .resize(16, 32)
                .toBuffer(),
              left: 16,
              top: 0,
            },
          ])
          .png()
          .toBuffer();
        let contextCount = 0;
        let budgetProbes = 0;
        let onPageError: ((error: Error) => void) | undefined;
        const goto = vi.fn(() => {
          if (pageError || (firstPageError && contextCount === 1)) onPageError?.(new Error('broken game'));
        });
        const newContext = vi.fn(async () => {
          contextCount += 1;
          if (failLandscape && contextCount === 2) throw new Error('landscape unavailable');
          let shots = 0;
          const page = {
            route: vi.fn(),
            on: vi.fn((_event: string, handler: (error: Error) => void) => {
              onPageError = handler;
            }),
            goto,
            waitForFunction: vi.fn(),
            isClosed: () => false,
            waitForTimeout: vi.fn(),
            evaluate: vi.fn(async (evaluate: () => unknown) => {
              if (evaluate.name === 'waitForFrameBudget')
                return starved || (starvesDuringTap && ++budgetProbes > 1)
                  ? { met: false, gaps: [9_700, 9_650, 650] }
                  : { met: true, gaps: [16] };
              if (evaluate.name === 'samplePlayFrames' && (memoryExceeded || closeStuck))
                throw new Error('page closed');
              return evaluate.name === 'samplePlayFrames'
                ? starved
                  ? 0
                  : 30
                : evaluate.toString().includes('captureReplay')
                  ? undefined
                  : {
                      bridge: 'ready',
                      trace: [
                        { dir: 'in', t: 'load.frame', ms: 1, n: 1 },
                        { dir: 'in', t: 'load.done', ms: 2, n: 1 },
                      ],
                    };
            }),
            /* Try again is never shown; Leave game is found by name (#2213) unless the menu lacks it. */
            getByRole: (_role: string, options?: { name?: string }) => {
              const leave = options?.name === 'Leave game' && !noLeaveGame;
              const found = {
                isVisible: async () => leave,
                waitFor: async () => {
                  if (!leave) throw new Error('not visible');
                },
                or: () => found,
                filter: () => found,
                first: () => found,
              };
              return found;
            },
            frameLocator: vi.fn(() => ({
              getByText: () => ({
                filter: () => ({
                  first: () => ({
                    tap: async () => {
                      if (brokenScreen) return;
                      throw Object.assign(
                        new Error('locator.tap: Timeout exceeded.\n  - element was detached from the DOM, retrying'),
                        { name: 'TimeoutError' },
                      );
                    },
                  }),
                }),
              }),
            })),
            locator: (selector: string) =>
              selector === '.game-frame'
                ? { boundingBox: async () => ({ x: 0, y: 0, width: 100, height: 100 }) }
                : {
                    first: () => ({
                      boundingBox: async () => null,
                      isVisible: async () => false,
                      waitFor: async () => {
                        throw new Error('not visible');
                      },
                    }),
                  },
            screenshot: async () => (++shots === 6 ? moved : before),
            keyboard: { down: vi.fn(), up: vi.fn() },
            mouse: { move: vi.fn(), down: vi.fn(), up: vi.fn() },
          };
          return {
            addCookies: vi.fn(),
            addInitScript: vi.fn(),
            newPage: async () => page,
            newCDPSession: vi.fn(async () => ({})),
            close: vi.fn(),
          };
        });
        launch.mockReset().mockResolvedValue({
          newContext,
          close: closeStuck
            ? vi.fn(() => (firstPageError && contextCount === 1 ? Promise.resolve() : new Promise(() => {})))
            : vi.fn(),
        });
        const output: string[] = [];
        const ctx = {
          cwd: root,
          assetsRoot: null,
          skillsDir: null,
          config: { verifySoftwareGl: true, verifyQueue: true },
          json: !!unrecorded,
          limit: 10,
          fields: null,
          out(line: string) {
            output.push(line);
          },
          err() {},
          emit() {},
          blobRoot: null,
          env: { OGM_ENV_DIR: env },
          onTestTimeout: vi.fn(),
        };
        expect(
          await command.run(ctx, ['game', 'build'], {
            out: 'out',
            timeout: 170,
            stall: 0,
            'require-replay': requireReplay,
          }),
        ).toBe(
          pageError || firstPageError || (tapTimeout && !starved && !starvesDuringTap)
            ? 1
            : starved || starvesDuringTap || closeStuck || failLandscape || unrecorded
              ? 75
              : requireReplay || memoryExceeded || noLeaveGame || brokenScreen
                ? 1
                : 0,
        );
        expect(launch).toHaveBeenCalledWith();
        if (closeStuck)
          expect(ctx.onTestTimeout).toHaveBeenCalledWith(pageError || firstPageError || tapTimeout ? 1 : 75);
        expect(newContext).toHaveBeenCalledWith(
          expect.objectContaining({
            deviceScaleFactor: 1,
            hasTouch: true,
            userAgent: 'iPhone WebKit test agent',
          }),
        );
        const report = JSON.parse(readFileSync(join(root, 'out/play-check.json'), 'utf8'));
        if ((report.verdict === 'pass' && !unrecorded) || noLeaveGame) {
          // Validate the real aggregate produced by this mocked CLI run, not a hand-built stand-in.
          const validator = fileURLToPath(new URL('../../../ops/bin/ogm-qa-game-play', import.meta.url));
          const script = [
            'import importlib.machinery, importlib.util, json, sys',
            'loader = importlib.machinery.SourceFileLoader("qa_game_play", sys.argv[1])',
            'module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))',
            'loader.exec_module(module)',
            'print(module.valid_play_result(json.load(open(sys.argv[2])), int(sys.argv[3]), "game", "build"))',
          ].join('\n');
          expect(
            execFileSync(
              'python3',
              ['-B', '-c', script, validator, join(root, 'out/play-check.json'), noLeaveGame ? '1' : '0'],
              {
                encoding: 'utf8',
              },
            ).trim(),
          ).toBe('True');
        }
        const starvedLine =
          'phone: inconclusive: renderer starved (software compositing): no two animation frames within 1000 ms over 20 s (frame gaps 9700, 9650, 650 ms)';
        // A renderer too starved to settle a tap is no verdict on the game, but the game's own error still is.
        if (tapTimeout && starved && pageError)
          expect(report.failures).toEqual([
            expect.stringContaining('phone: game/shell problem: pageerror: broken game'),
            expect.stringContaining('phone: the check stopped: inconclusive: renderer starved'),
            expect.stringContaining('phone-landscape: game/shell problem: pageerror: broken game'),
            expect.stringContaining('phone-landscape: the check stopped: inconclusive: renderer starved'),
          ]);
        else if (tapTimeout && (starved || starvesDuringTap)) expect(report.failures).toEqual([starvedLine]);
        // A failed tap is the verdict: a frame probe after it is no evidence of the host.
        else if (tapTimeout && closeStuck)
          expect(report.failures).toEqual([
            expect.stringContaining('phone: the check stopped: check/host problem: browser could not close'),
            expect.stringContaining(
              'phone: game/shell problem: could not tap "Play" (element was detached from the DOM',
            ),
          ]);
        else if (tapTimeout)
          expect(report.failures).toEqual([
            expect.stringContaining('phone: game/shell problem: could not tap "Play"'),
            expect.stringContaining('phone-landscape: game/shell problem: could not tap "Play"'),
          ]);
        else if (noLeaveGame)
          expect(report.failures).toEqual([
            'phone: game/shell problem: the game menu has no Leave game (game game, build build)',
            'phone-landscape: game/shell problem: the game menu has no Leave game (game game, build build)',
          ]);
        else if (firstPageError)
          expect(report.failures).toEqual([
            expect.stringContaining('phone: game/shell problem: pageerror: broken game'),
            expect.stringContaining(
              failLandscape
                ? 'phone-landscape: check/host problem: browser setup: landscape unavailable'
                : 'phone-landscape: inconclusive: host frame rate',
            ),
          ]);
        else if (closeStuck && pageError)
          expect(report.failures).toEqual([
            expect.stringContaining('phone: game/shell problem: pageerror: broken game'),
            expect.stringContaining('phone: the check stopped: check/host problem: browser could not close'),
          ]);
        else if (closeStuck)
          expect(report.failures).toEqual([expect.stringContaining('phone: inconclusive: host frame rate')]);
        else if (pageError)
          expect(report.failures).toEqual([
            expect.stringContaining('phone: game/shell problem: pageerror: broken game'),
            expect.stringContaining('phone-landscape: game/shell problem: pageerror: broken game'),
          ]);
        else if (memoryExceeded)
          expect(report.failures).toEqual([
            expect.stringContaining('phone: the check stopped: page exceeded 4 GB'),
            expect.stringContaining('phone-landscape: the check stopped: page exceeded 4 GB'),
          ]);
        else if (starved)
          expect(report.failures).toEqual([expect.stringContaining('phone: inconclusive: host frame starvation')]);
        else if (requireReplay)
          expect(report.failures).toEqual([
            expect.stringContaining('phone: the check stopped: required replay capture is unavailable'),
            expect.stringContaining('phone-landscape: the check stopped: required replay capture is unavailable'),
          ]);
        else if (failLandscape)
          expect(report.failures).toEqual([
            expect.stringContaining('phone-landscape: check/host problem: browser setup: landscape unavailable'),
          ]);
        else if (unrecorded) {
          expect(report.failures).toEqual(['check/host problem: the API did not record the play']);
          expect(report.verdict).toBe('inconclusive-host');
          expect(JSON.parse(output[0]!).verdict).toBe('inconclusive-host');
          expect(recordPlayCheck).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ verdict: 'pass' }));
        } else if (brokenScreen) {
          expect(report.failures).toEqual([
            'phone: game/shell problem: screen "lobby" has no Back (game game, build build)',
          ]);
          /* The walk reopens the title without restoring what the check just played. */
          expect(goto).toHaveBeenCalledWith(expect.stringContaining('&fresh=1'), expect.anything());
        } else expect(report.failures).toEqual([]);
        /* A build declaring no screen says its Back went unchecked rather than passing in silence. */
        const noScreens = 'phone: no screen between the title and play is declared, so Back was not checked';
        if (!declared) expect(report.unchecked).toContain(noScreens);
        expect(report.unchecked.filter((line: string) => line !== noScreens)).toHaveLength(declared ? 0 : 2);
        expect(
          report.viewports.every(
            (v: { observation: { tapPathDeclared: boolean } }) => v.observation.tapPathDeclared === declared,
          ),
        ).toBe(true);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    60_000,
  );
});
