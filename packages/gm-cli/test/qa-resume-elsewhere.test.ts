import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

const { launchWebkit, connectWebkit, BrowserElsewhereError, measureBlankFrameRate } = vi.hoisted(() => ({
  launchWebkit: vi.fn(),
  connectWebkit: vi.fn(),
  BrowserElsewhereError: class extends Error {},
  measureBlankFrameRate: vi.fn(),
}));
vi.mock('@ogm/gm-verify', () => ({
  ...{ launchWebkit, connectWebkit, BrowserElsewhereError, pageExceededMemory: async () => false },
}));
vi.mock('../src/qa-frame-control.js', () => ({ measureBlankFrameRate, measureRenderedFrameRate: vi.fn() }));
import { command } from '../src/commands/qa/resume-check.js';

// The browser of the resume check runs on a computer that is fast enough to judge, or there is no result (#5262).
const ADDRESS = 'ws://127.0.0.1:9323/secret';

/** Runs the check with a faster computer configured, whose browser `connectWebkit` stands for. */
async function check(): Promise<{ code: unknown; report: { verdict: string; failures: string[] } }> {
  const home = mkdtempSync(join(tmpdir(), 'resume-elsewhere-'));
  try {
    const env = join(home, '.config/ogm/env');
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, 'api.env'), `OGM_APP_ORIGIN=https://app.example.test\nOGM_INPUT_CHECK_WEBKIT=${ADDRESS}\n`);
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
    const out = vi.fn();
    const ctx = {
      ...{ cwd: home, home, assetsRoot: null, skillsDir: null, json: true, limit: 10, fields: null, out },
      ...{ config: { verifySoftwareGl: true, verifyQueue: true }, err() {}, emit() {}, blobRoot: null },
      ...{ blocklistFile: null, env: {} },
    };
    const code = await command.run(ctx, [], { app: 'https://app.example.test', out: 'out' });
    return { code, report: JSON.parse(out.mock.calls[0]![0]) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

it.each([
  ['answers', 'inconclusive: host frame starvation (control 19 fps)'],
  ['is off', 'inconclusive: the browser on the other computer did not answer'],
])(
  'uses only the configured browser when that one %s, and never calls a missing one a pass',
  async (state, failure) => {
    if (state === 'answers') connectWebkit.mockResolvedValueOnce({ isConnected: () => true, close: vi.fn() });
    else
      connectWebkit.mockRejectedValueOnce(
        new BrowserElsewhereError('the browser on the other computer did not answer'),
      );
    measureBlankFrameRate.mockResolvedValue(19);
    const { code, report } = await check();
    expect(code).toBe(75);
    expect(report).toMatchObject({ verdict: 'inconclusive', failures: [failure], browser: 'another computer' });
    expect(connectWebkit).toHaveBeenLastCalledWith(ADDRESS, ['app.example.test']);
    expect(launchWebkit).not.toHaveBeenCalled();
  },
);

it.each(['the line stalls', 'its browser is ended'])(
  'has no result when %s in the middle of the check',
  async (what) => {
    const ended = what !== 'the line stalls';
    measureBlankFrameRate.mockResolvedValue(60);
    const selected = { count: async () => 1, waitFor: vi.fn(), getAttribute: async () => 'g_1' };
    const page = {
      ...{ on() {}, goto: vi.fn(), screenshot: vi.fn() },
      locator: () => ({ first: () => ({ waitFor: vi.fn() }), filter: () => selected }),
      evaluate: async (run: () => unknown) => {
        if (String(run).includes('visibleSince')) throw new Error('Browser stopped responding');
        return null;
      },
      waitForTimeout: async () => {
        if (ended) throw new Error('Target page, context or browser has been closed');
      },
    };
    connectWebkit.mockResolvedValueOnce({
      newContext: async () => ({ addCookies: vi.fn(), newPage: async () => page, close: vi.fn() }),
      ...{ isConnected: () => !ended, close: vi.fn() },
    });
    const { code, report } = await check();
    expect(report.verdict).toBe('inconclusive');
    expect(report.failures.join()).toContain(ended ? 'has been closed' : 'no answer');
    expect(code).toBe(75);
  },
);
