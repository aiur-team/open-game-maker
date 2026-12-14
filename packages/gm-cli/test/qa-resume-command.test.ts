import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const launchWebkit = vi.hoisted(() => vi.fn());
const measureBlankFrameRate = vi.hoisted(() => vi.fn().mockResolvedValue(60));
const measureRenderedFrameRate = vi.hoisted(() => vi.fn().mockResolvedValue(60));
vi.mock('@ogm/gm-verify', () => ({ launchWebkit, pageExceededMemory: async () => false }));
vi.mock('../src/qa-frame-control.js', () => ({ measureBlankFrameRate, measureRenderedFrameRate }));
import { command } from '../src/commands/qa/resume-check.js';

afterEach(() => {
  launchWebkit.mockReset();
  measureBlankFrameRate.mockReset().mockResolvedValue(60);
  measureRenderedFrameRate.mockReset().mockResolvedValue(60);
});

it('reports host starvation as inconclusive without running resume samples', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-control-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    const newContext = vi.fn();
    const close = vi.fn();
    launchWebkit.mockResolvedValueOnce({ newContext, close });
    measureBlankFrameRate.mockResolvedValueOnce(19);
    const out = vi.fn();
    const code = await command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    expect(code).toBe(75);
    expect(JSON.parse(out.mock.calls[0]![0])).toMatchObject({
      verdict: 'inconclusive',
      failures: ['inconclusive: host frame starvation (control 19 fps)'],
    });
    expect(newContext).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it('arms the executable host backstop if the starved browser will not close', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-close-timeout-'));
  vi.useFakeTimers();
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    measureBlankFrameRate.mockResolvedValueOnce(19);
    launchWebkit.mockResolvedValueOnce({ close: () => new Promise(() => {}) });
    const onTestTimeout = vi.fn();
    const result = command.run(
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
        onTestTimeout,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await result).toBe(75);
    expect(onTestTimeout).toHaveBeenCalledWith(75);
  } finally {
    vi.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  }
});

it('rechecks the host after the background wait before sampling resume', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-control-later-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    measureBlankFrameRate
      .mockResolvedValueOnce(60)
      .mockResolvedValueOnce(60)
      .mockResolvedValueOnce(19)
      .mockResolvedValueOnce(19);
    const selected = {
      count: vi.fn().mockResolvedValue(1),
      waitFor: vi.fn(),
      getAttribute: vi.fn().mockResolvedValue('g_1'),
    };
    const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
    const waitForTimeout = vi.fn();
    const page = { on() {}, goto: vi.fn(), locator: () => cell, evaluate: vi.fn(), waitForTimeout };
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
      close: vi.fn(),
    });
    const out = vi.fn();
    const code = await command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    expect(code).toBe(75);
    expect(waitForTimeout).toHaveBeenCalledWith(22_000);
    const report = JSON.parse(out.mock.calls[0]![0]);
    expect(report.verdict).toBe('inconclusive');
    expect(report.samples).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          elapsedMs: null,
          controlInconclusive: true,
          evidenceErrors: [expect.stringContaining('background control:')],
        }),
      ]),
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it.each(['timeout', 'exception'])('records resume setup %s', async (kind) => {
  const home = mkdtempSync(join(tmpdir(), 'resume-setup-timeout-'));
  vi.useFakeTimers();
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    const selected = {
      count: vi.fn().mockResolvedValue(1),
      waitFor: vi.fn(),
      getAttribute: vi.fn().mockResolvedValue('g_1'),
    };
    const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
    const page = {
      on() {},
      goto: vi.fn(),
      locator: () => cell,
      waitForTimeout: vi.fn(),
      evaluate: vi.fn((fn: () => unknown) =>
        String(fn).includes('qaResumeDocument')
          ? kind === 'timeout'
            ? new Promise(() => {})
            : Promise.reject(new Error('execution context destroyed'))
          : undefined,
      ),
    };
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
      close: vi.fn(),
    });
    const out = vi.fn();
    const result = command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toBe(kind === 'timeout' ? 75 : 1);
    const report = JSON.parse(out.mock.calls[0]![0]);
    expect(report.samples).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          elapsedMs: null,
          controlInconclusive: kind === 'timeout',
          evidenceErrors: [expect.stringContaining('resume setup failed')],
        }),
      ]),
    );
  } finally {
    vi.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  }
});

it.each(['visibility', 'document', 'locator-error'])(
  'records a sample when post-frame %s check fails',
  async (stalled) => {
    const home = mkdtempSync(join(tmpdir(), 'resume-setup-timeout-'));
    vi.useFakeTimers();
    try {
      const env = join(home, '.config/ogm/env');
      mkdirSync(env, { recursive: true });
      writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
      writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
      const selected = {
        count: vi.fn().mockResolvedValue(1),
        waitFor: vi.fn(),
        getAttribute: vi.fn().mockResolvedValue('g_1'),
        isVisible:
          stalled === 'visibility'
            ? vi.fn(() => new Promise(() => {}))
            : stalled === 'locator-error'
              ? vi.fn().mockRejectedValue(new Error('locator failed'))
              : vi.fn().mockResolvedValue(true),
      };
      const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
      const page = {
        on() {},
        goto: vi.fn(),
        locator: () => cell,
        waitForTimeout: vi.fn(),
        evaluate: vi.fn((fn: () => unknown) =>
          String(fn).includes('visibleSince')
            ? 500
            : String(fn).includes('qaResumeDocument') &&
                !/qaResumeDocument\s*=/.test(String(fn)) &&
                stalled === 'document'
              ? new Promise(() => {})
              : 0,
        ),
      };
      launchWebkit.mockResolvedValueOnce({
        newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
        close: vi.fn(),
      });
      const out = vi.fn();
      const result = command.run(
        {
          cwd: home,
          home,
          assetsRoot: null,
          skillsDir: null,
          config: { verifySoftwareGl: true, verifyQueue: true },
          json: true,
          limit: 10,
          fields: null,
          out,
          err() {},
          emit() {},
          blobRoot: null,
          blocklistFile: null,
          env: {},
        },
        [],
        { app: 'https://app.example.test', out: 'out' },
      );
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await result).toBe(stalled === 'locator-error' ? 1 : 75);
      const report = JSON.parse(out.mock.calls[0]![0]);
      expect(report.samples).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            elapsedMs: 500,
            controlInconclusive: stalled !== 'locator-error',
            evidenceErrors: [expect.stringContaining('resume verification failed')],
          }),
        ]),
      );
    } finally {
      vi.useRealTimers();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it('keeps a host verdict when viewport cleanup stalls after a low control', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-context-timeout-'));
  vi.useFakeTimers();
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    measureBlankFrameRate
      .mockResolvedValueOnce(60)
      .mockResolvedValueOnce(60)
      .mockResolvedValueOnce(19)
      .mockResolvedValueOnce(19);
    const selected = {
      count: vi.fn().mockResolvedValue(1),
      waitFor: vi.fn(),
      getAttribute: vi.fn().mockResolvedValue('g_1'),
    };
    const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
    const page = { on() {}, goto: vi.fn(), locator: () => cell, evaluate: vi.fn(), waitForTimeout: vi.fn() };
    launchWebkit.mockResolvedValueOnce({
      newContext: vi
        .fn()
        .mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: () => new Promise(() => {}) }),
      close: vi.fn(),
    });
    const out = vi.fn();
    const result = command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await result).toBe(75);
    expect(JSON.parse(out.mock.calls[0]![0]).failures[0]).toContain('context close failed: Browser stopped responding');
  } finally {
    vi.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  }
});

it.each([
  [4, 75],
  [60, 1],
])('classifies a missing resume frame with rendered control %i fps', async (fps, expected) => {
  const home = mkdtempSync(join(tmpdir(), 'resume-render-control-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    measureRenderedFrameRate.mockResolvedValueOnce(fps).mockResolvedValueOnce(fps);
    const selected = {
      count: vi.fn().mockResolvedValue(1),
      waitFor: vi.fn(),
      getAttribute: vi.fn().mockResolvedValue('g_1'),
    };
    const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
    const page = {
      on() {},
      goto: vi.fn(),
      locator: () => cell,
      evaluate: vi.fn().mockResolvedValue(null),
      waitForTimeout: vi.fn(),
    };
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
      close: vi.fn(),
    });
    const out = vi.fn();
    const code = await command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    expect(code).toBe(expected);
    expect(measureRenderedFrameRate).toHaveBeenCalled();
    const report = JSON.parse(out.mock.calls[0]![0]);
    if (fps < 20) {
      expect(report.failures).toContain(`inconclusive: host frame starvation (rendered control ${fps} fps)`);
      expect(report.samples).toEqual(
        expect.arrayContaining([expect.objectContaining({ elapsedMs: null, controlInconclusive: true })]),
      );
    } else expect(report.failures).toContain('phone: selected game did not return within 1 s after 30 s');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it.each([
  ['network', 1],
  ['http', 1],
  ['cancelled', 75],
  ['webkit-cancelled', 75],
  ['connection-aborted', 1],
  ['late', 1],
  ['pending', 1],
  ['overlap-completed', 75],
])('classifies %s request evidence when the sample control is starved', async (kind, expected) => {
  const home = mkdtempSync(join(tmpdir(), 'resume-render-control-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    measureRenderedFrameRate.mockResolvedValue(4);
    const selected = {
      count: vi.fn().mockResolvedValue(1),
      waitFor: vi.fn(),
      getAttribute: vi.fn().mockResolvedValue('g_1'),
      isVisible: vi.fn().mockResolvedValue(true),
    };
    const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
    const listeners = new Map<string, (request: { url(): string }) => void>();
    const request = {
      url: () => 'https://app.example.test/api/v1/games',
      resourceType: () => 'fetch',
      failure: () => ({
        errorText:
          kind === 'cancelled'
            ? 'net::ERR_ABORTED'
            : kind === 'webkit-cancelled'
              ? 'Load request cancelled'
              : kind === 'connection-aborted'
                ? 'net::ERR_CONNECTION_ABORTED'
                : 'connection reset',
      }),
    };
    const page = {
      on(event: string, handler: (request: { url(): string }) => void) {
        listeners.set(event, handler);
      },
      goto: vi.fn(() => {
        if (kind === 'pending' || kind === 'overlap-completed') {
          const beforeResume = Date.now() - 10_000;
          const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(beforeResume);
          listeners.get('request')?.(request);
          clock.mockRestore();
        }
      }),
      locator: () => cell,
      evaluate: vi.fn(async (fn: () => unknown) => {
        if (String(fn).includes('visibleSince')) {
          if (kind !== 'pending' && kind !== 'overlap-completed') listeners.get('request')?.(request);
          if (kind === 'http') listeners.get('response')?.({ ...request, request: () => request, status: () => 503 });
          else if (kind === 'overlap-completed') listeners.get('requestfinished')?.(request);
          else listeners.get('requestfailed')?.(request);
          return kind === 'late' ? 1_000 : null;
        }
        if (
          kind === 'late' &&
          String(fn).includes('dataset.qaResumeDocument') &&
          !/dataset\.qaResumeDocument\s*=/.test(String(fn))
        )
          return 'original';
        return null;
      }),
      waitForTimeout: vi.fn(),
    };
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
      close: vi.fn(),
    });
    const out = vi.fn();
    const code = await command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    expect(code).toBe(expected);
    expect(measureRenderedFrameRate).toHaveBeenCalled();
    const report = JSON.parse(out.mock.calls[0]![0]);
    if (kind === 'overlap-completed')
      expect(report.samples).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            requests: expect.arrayContaining([expect.objectContaining({ kind: 'games-fetch', state: 'finished' })]),
          }),
        ]),
      );
    expect(report.verdict).toBe(expected === 1 ? 'fail' : 'inconclusive');
    expect(report.controls).toEqual(
      expect.arrayContaining([expect.objectContaining({ backgroundMs: 30_000, kind: 'rendered', fps: 4 })]),
    );
    if (expected === 1)
      expect(report.failures).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/resume check failed: (phone|tablet): request failed during resume/),
        ]),
      );
    expect(report.failures).toContain('inconclusive: host frame starvation (rendered control 4 fps)');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it('keeps a confirmed phone failure when the tablet control is inconclusive', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-mixed-control-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    const counts = new Map<number, number>();
    measureBlankFrameRate.mockImplementation(async (_browser, viewport: { width: number }) => {
      const count = (counts.get(viewport.width) ?? 0) + 1;
      counts.set(viewport.width, count);
      return viewport.width === 820 && count > 1 ? 19 : 60;
    });
    const selected = {
      count: vi.fn().mockResolvedValue(1),
      waitFor: vi.fn(),
      getAttribute: vi.fn().mockResolvedValue('g_1'),
    };
    const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
    const page = {
      on() {},
      goto: vi.fn(),
      locator: () => cell,
      evaluate: vi
        .fn()
        .mockImplementation((fn: (...args: never[]) => unknown) =>
          String(fn).includes('cellPresent')
            ? { cellPresent: true, spotlightPresent: true, spotlightHeight: 645 }
            : null,
        ),
      screenshot: vi.fn().mockResolvedValue(Buffer.from('still')),
      waitForTimeout: vi.fn(),
    };
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
      close: vi.fn(),
    });
    const out = vi.fn();
    const code = await command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    const report = JSON.parse(out.mock.calls[0]![0]);
    expect(code).toBe(1);
    expect(report.verdict).toBe('fail');
    expect(report.controls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ viewport: 'phone', backgroundMs: 30_000, kind: 'rendered', fps: 60 }),
        expect.objectContaining({ viewport: 'tablet', backgroundMs: 30_000, kind: 'blank', fps: 19 }),
      ]),
    );
    expect(report.failures).toContain('phone: selected game did not return within 1 s after 30 s');
    expect(report.failures).toContain('inconclusive: host frame starvation (control 19 fps)');
    expect(report.samples).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          viewport: 'phone',
          elapsedMs: null,
          selection: { cellPresent: true, spotlightPresent: true, spotlightHeight: 645 },
          requests: [],
          evidenceErrors: [],
        }),
      ]),
    );
    expect(page.screenshot).toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringContaining('phone-30000.png') }),
    );
    counts.clear();
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
      close: vi.fn(),
    });
    const err = vi.fn();
    expect(
      await command.run(
        {
          cwd: home,
          home,
          assetsRoot: null,
          skillsDir: null,
          config: { verifySoftwareGl: true, verifyQueue: true },
          json: false,
          limit: 10,
          fields: null,
          out() {},
          err,
          emit() {},
          blobRoot: null,
          blocklistFile: null,
          env: {},
        },
        [],
        { app: 'https://app.example.test', out: 'out' },
      ),
    ).toBe(1);
    expect(err).toHaveBeenCalledWith('inconclusive: host frame starvation (control 19 fps)');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it.each([
  [4, 75, false, false, false, false],
  [60, 1, false, false, false, false],
  [4, 75, true, false, false, false],
  [60, 1, false, true, false, false],
  [60, 1, false, false, true, false],
  [60, 1, false, false, true, true],
  [60, 75, false, true, false, false, true],
  [60, 75, true, true, false, false, true],
])(
  'classifies resume with rendered control %i fps (expected=%i, lost=%s, capture failure=%s, swapped=%s, late=%s)',
  async (fps, expected, lost, captureFailure, swapped, lateSwap, screenshotTimeout = false) => {
    const home = mkdtempSync(join(tmpdir(), 'resume-late-control-'));
    try {
      const env = join(home, '.config/ogm/env');
      mkdirSync(env, { recursive: true });
      writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
      writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
      measureRenderedFrameRate.mockResolvedValue(fps);
      if (lateSwap) {
        const calls = new Map<number, number>();
        measureRenderedFrameRate.mockImplementation(async (_browser, viewport: { width: number }) => {
          const count = (calls.get(viewport.width) ?? 0) + 1;
          calls.set(viewport.width, count);
          return count === 1 ? 60 : 4;
        });
      }
      const selected = {
        count: vi.fn().mockResolvedValue(1),
        waitFor: vi.fn(),
        getAttribute: vi.fn().mockResolvedValue('g_1'),
        isVisible: vi.fn().mockResolvedValue(!lost),
      };
      const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
      const evaluate = vi.fn(async (fn: () => unknown) => {
        const source = String(fn);
        if (source.includes('visibleSince'))
          return lateSwap ? 1_000 : swapped ? 0 : lost || captureFailure ? 500 : 1_000;
        if (source.includes('finalSpotlight'))
          return {
            cellPresent: true,
            spotlightPresent: !swapped,
            spotlightHeight: swapped ? null : 645,
            spotlightVisible: !swapped,
          };
        if (source.includes('cellPresent'))
          return { cellPresent: true, spotlightPresent: false, spotlightHeight: null };
        if (source.includes('serviceWorkerControlled'))
          return { serviceWorkerControlled: false, imagesPending: 0, imageDecodeMs: [], resources: [] };
        if (source.includes('dataset.qaResumeDocument') && !/dataset\.qaResumeDocument\s*=/.test(source))
          return 'original';
        if (source.includes('performance.now()')) return 0;
        return undefined;
      });
      const page = {
        on() {},
        goto: vi.fn(),
        locator: () => cell,
        evaluate,
        waitForTimeout: vi.fn(),
        screenshot: captureFailure
          ? vi
              .fn()
              .mockRejectedValue(
                new Error(screenshotTimeout ? 'page.screenshot: Timeout 8000ms exceeded.' : 'capture failed'),
              )
          : vi.fn(),
      };
      launchWebkit.mockResolvedValueOnce({
        newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
        close: vi.fn(),
      });
      const out = vi.fn();
      const code = await command.run(
        {
          cwd: home,
          home,
          assetsRoot: null,
          skillsDir: null,
          config: { verifySoftwareGl: true, verifyQueue: true },
          json: true,
          limit: 10,
          fields: null,
          out,
          err() {},
          emit() {},
          blobRoot: null,
          blocklistFile: null,
          env: {},
        },
        [],
        { app: 'https://app.example.test', out: 'out' },
      );
      const report = JSON.parse(out.mock.calls[0]![0]);
      expect(code).toBe(expected);
      if (!captureFailure && !swapped) expect(measureRenderedFrameRate).toHaveBeenCalled();
      if (swapped)
        expect(report.samples).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              elapsedMs: null,
              selection: { cellPresent: true, spotlightPresent: false, spotlightHeight: null, spotlightVisible: false },
            }),
          ]),
        );
      if (lateSwap)
        expect(report.samples).toEqual(
          expect.arrayContaining([expect.not.objectContaining({ controlInconclusive: true })]),
        );
      if (screenshotTimeout) {
        expect(report.verdict).toBe('inconclusive');
        expect(report.failures).toEqual(expect.arrayContaining([expect.stringContaining('inconclusive: host')]));
      } else if (captureFailure) {
        expect(report.failures).toEqual(
          expect.arrayContaining([expect.stringContaining('resume evidence unavailable')]),
        );
        expect(report.samples).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ elapsedMs: 500, evidenceErrors: [expect.stringContaining('capture failed')] }),
          ]),
        );
      }
      if (fps < 20 && !lost)
        expect(report.samples).toEqual(
          expect.arrayContaining([expect.objectContaining({ elapsedMs: 1_000, controlInconclusive: true })]),
        );
      if (lost && !screenshotTimeout) {
        expect(report.samples).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              elapsedMs: null,
              controlInconclusive: true,
              selection: { cellPresent: true, spotlightPresent: false, spotlightHeight: null },
            }),
          ]),
        );
        expect(page.screenshot).toHaveBeenCalled();
      }
      if (fps >= 20 && !captureFailure && !swapped)
        expect(report.samples).toEqual(expect.arrayContaining([expect.objectContaining({ elapsedMs: 1_000 })]));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it('preserves a confirmed late resume when diagnostics stall', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-late-control-'));
  vi.useFakeTimers();
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    measureRenderedFrameRate.mockResolvedValue(60);
    const selected = {
      count: vi.fn().mockResolvedValue(1),
      waitFor: vi.fn(),
      getAttribute: vi.fn().mockResolvedValue('g_1'),
      isVisible: vi.fn().mockResolvedValue(true),
    };
    const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
    const evaluate = vi.fn(async (fn: () => unknown) => {
      const source = String(fn);
      if (source.includes('visibleSince')) return 1_000;
      if (source.includes('finalSpotlight'))
        return { cellPresent: true, spotlightPresent: true, spotlightHeight: 645, spotlightVisible: true };
      if (source.includes('serviceWorkerControlled')) return new Promise(() => {});
      if (source.includes('dataset.qaResumeDocument') && !/dataset\.qaResumeDocument\s*=/.test(source))
        return 'original';
      if (source.includes('performance.now()')) return 0;
      return undefined;
    });
    const page = {
      on() {},
      goto: vi.fn(),
      locator: () => cell,
      evaluate,
      waitForTimeout: vi.fn(),
      screenshot: vi.fn(),
    };
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
      close: vi.fn(),
    });
    const out = vi.fn();
    const pending = command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    await vi.advanceTimersByTimeAsync(480_000);
    const code = await pending;
    const report = JSON.parse(out.mock.calls[0]![0]);
    expect(code).toBe(1);
    expect(measureRenderedFrameRate).toHaveBeenCalled();
    expect(report.samples).toEqual(expect.arrayContaining([expect.objectContaining({ elapsedMs: 1_000 })]));
  } finally {
    vi.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  }
});

it('reports a browser failure as a failed check and writes its report', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-command-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    const close = vi.fn();
    measureBlankFrameRate.mockResolvedValueOnce(20);
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockRejectedValue(new Error('browser unavailable\ntrace')),
      close,
    });
    const err = vi.fn();
    const code = await command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: false,
        limit: 10,
        fields: null,
        out() {},
        err,
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    expect(code).toBe(1);
    expect(err).toHaveBeenCalledWith('fail: resume check failed: browser unavailable');
    expect(JSON.parse(readFileSync(join(home, 'out/resume-check.json'), 'utf8')).failures).toEqual([
      'resume check failed: browser unavailable',
    ]);
    expect(close).toHaveBeenCalled();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it('emits one JSON failure preserving both the browser and shutdown errors', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-close-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockRejectedValue(new Error('browser unavailable')),
      close: vi.fn().mockRejectedValue(new Error('close failed')),
    });
    const out = vi.fn();
    const code = await command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    expect(code).toBe(1);
    expect(out).toHaveBeenCalledTimes(1);
    expect(JSON.parse(out.mock.calls[0]![0]).failures).toEqual([
      'resume check failed: browser unavailable',
      'browser close failed: close failed',
    ]);
    expect(JSON.parse(readFileSync(join(home, 'out/resume-check.json'), 'utf8')).failures).toHaveLength(2);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it('reports a failure even if the report path cannot be written', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-unwritable-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockImplementation(async () => {
        mkdirSync(join(home, 'out/resume-check.json'), { recursive: true });
        throw new Error('browser unavailable');
      }),
      close: vi.fn(),
    });
    const err = vi.fn();
    const code = await command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: false,
        limit: 10,
        fields: null,
        out() {},
        err,
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    expect(code).toBe(1);
    expect(err).toHaveBeenCalledWith('fail: resume check failed: browser unavailable');
    expect(err).toHaveBeenCalledWith(expect.stringContaining('fail: could not write resume report:'));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it('retains the viewport failure when context cleanup also fails', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-context-close-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({
        addCookies: vi.fn(),
        newPage: vi
          .fn()
          .mockResolvedValue({ on() {}, goto: vi.fn().mockRejectedValue(new Error('navigation failed')) }),
        close: vi.fn().mockRejectedValue(new Error('context disconnected')),
      }),
      close: vi.fn(),
    });
    const out = vi.fn();
    const code = await command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    expect(code).toBe(1);
    expect(out).toHaveBeenCalledTimes(1);
    expect(JSON.parse(out.mock.calls[0]![0]).failures).toEqual([
      'resume check failed: navigation failed; context close failed: context disconnected',
    ]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it('opens the first tile with a touchscreen tap without waiting for animation frames', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-tap-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    const tap = vi.fn();
    const child = {};
    const obstruction = {};
    const hitTest = vi.fn().mockReturnValueOnce(obstruction).mockReturnValue(child);
    vi.stubGlobal('document', { elementFromPoint: hitTest });
    vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
    const button = {
      isConnected: true,
      disabled: false,
      getBoundingClientRect: () => ({ left: 30, top: 50, width: 100, height: 100 }),
      contains: (element: unknown) => element === child,
    };
    const tile = { evaluate: vi.fn().mockImplementation((callback) => callback(button)) };
    const cell = { first: () => cell, waitFor: vi.fn(), locator: () => tile };
    const selected = {
      count: vi.fn().mockResolvedValue(0),
      waitFor: vi.fn().mockImplementation(async () => {
        await new Promise((done) => setTimeout(done, 250));
        throw new Error('stop');
      }),
    };
    const page = {
      on() {},
      goto: vi.fn(),
      touchscreen: { tap },
      locator: (selector: string) =>
        selector === '.games-screen [role="gridcell"][data-game-id]' ? { ...cell, filter: () => selected } : {},
    };
    launchWebkit.mockResolvedValueOnce({
      newContext: vi.fn().mockResolvedValue({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() }),
      close: vi.fn(),
    });
    await command.run(
      {
        cwd: home,
        home,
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
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    expect(tap).toHaveBeenCalledWith(80, 100);
    expect(hitTest).toHaveBeenCalledWith(80, 100);
    expect(hitTest.mock.calls.length).toBeGreaterThan(2);
  } finally {
    vi.unstubAllGlobals();
    rmSync(home, { recursive: true, force: true });
  }
});

it('reports host starvation when another viewport stops responding', async () => {
  const home = mkdtempSync(join(tmpdir(), 'resume-viewport-timeout-'));
  vi.useFakeTimers();
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), 'OGM_APP_ORIGIN=https://app.example.test\n');
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    measureBlankFrameRate.mockResolvedValueOnce(60).mockResolvedValueOnce(60).mockResolvedValueOnce(19);
    const selected = {
      count: vi.fn().mockResolvedValue(1),
      waitFor: vi.fn(),
      getAttribute: vi.fn().mockResolvedValue('g_1'),
    };
    const cell = { first: () => ({ waitFor: vi.fn() }), filter: () => selected };
    const page = { on() {}, goto: vi.fn(), locator: () => cell, evaluate: vi.fn(), waitForTimeout: vi.fn() };
    launchWebkit.mockResolvedValueOnce({
      newContext: vi
        .fn()
        .mockResolvedValueOnce({ addCookies: vi.fn(), newPage: () => page, close: vi.fn() })
        .mockImplementationOnce(() => new Promise(() => {})),
      close: vi.fn(),
    });
    const out = vi.fn();
    const result = command.run(
      {
        cwd: home,
        home,
        assetsRoot: null,
        skillsDir: null,
        config: { verifySoftwareGl: true, verifyQueue: true },
        json: true,
        limit: 10,
        fields: null,
        out,
        err() {},
        emit() {},
        blobRoot: null,
        blocklistFile: null,
        env: {},
      },
      [],
      { app: 'https://app.example.test', out: 'out' },
    );
    await vi.advanceTimersByTimeAsync(480_000);
    expect(await result).toBe(75);
    expect(JSON.parse(out.mock.calls[0]![0]).failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('frame starvation'),
        expect.stringContaining('viewport stopped responding'),
      ]),
    );
  } finally {
    vi.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  }
});
