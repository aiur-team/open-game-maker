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
it.each([
  ['answers', 'inconclusive: host frame starvation (control 19 fps)'],
  ['is off', 'inconclusive: the browser on the other computer did not answer'],
])(
  'uses only the configured browser when that one %s, and never calls a missing one a pass',
  async (state, failure) => {
    const home = mkdtempSync(join(tmpdir(), 'resume-elsewhere-'));
    try {
      const env = join(home, '.config/ogm/env');
      mkdirSync(env, { recursive: true });
      const address = 'ws://127.0.0.1:9323/secret';
      writeFileSync(
        join(env, 'api.env'),
        `OGM_APP_ORIGIN=https://app.example.test\nOGM_INPUT_CHECK_WEBKIT=${address}\n`,
      );
      writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n');
      if (state === 'answers') connectWebkit.mockResolvedValueOnce({ newContext: vi.fn(), close: vi.fn() });
      else
        connectWebkit.mockRejectedValueOnce(
          new BrowserElsewhereError('the browser on the other computer did not answer'),
        );
      measureBlankFrameRate.mockResolvedValue(19);
      const out = vi.fn();
      const ctx = {
        ...{ cwd: home, home, assetsRoot: null, skillsDir: null, json: true, limit: 10, fields: null, out },
        ...{ config: { verifySoftwareGl: true, verifyQueue: true }, err() {}, emit() {}, blobRoot: null },
        ...{ blocklistFile: null, env: {} },
      };
      expect(await command.run(ctx, [], { app: 'https://app.example.test', out: 'out' })).toBe(75);
      const report = { verdict: 'inconclusive', failures: [failure], browser: 'another computer' };
      expect(JSON.parse(out.mock.calls[0]![0])).toMatchObject(report);
      expect(connectWebkit).toHaveBeenCalledWith(address, ['app.example.test']);
      expect(launchWebkit).not.toHaveBeenCalled();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
);
