import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { command } from '../src/commands/qa/play-check.js';
import { tempDir } from './helpers.js';

const { acquireSlot, launch } = vi.hoisted(() => ({ acquireSlot: vi.fn(), launch: vi.fn() }));
vi.mock('@ogm/gm-verify', () => ({ acquireSlot, launch, pageExceededMemory: async () => false }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('qa play-check scoped access', () => {
  it('reports access lost after retries as a host problem (exit 75), not a game failure', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const root = tempDir();
    try {
      const env = join(root, 'env');
      mkdirSync(env);
      writeFileSync(
        join(env, 'api.env'),
        'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\nOGM_API_PORT=4300\nOGM_INTERNAL_TOKEN=internal\n',
      );
      writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=value\n');
      const fetch = vi.fn(async (input: string, init: RequestInit): Promise<Response> => {
        void input;
        void init;
        throw new TypeError('fetch failed');
      });
      vi.stubGlobal('fetch', fetch);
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
      const run = command.run(ctx, ['game', 'build'], { out: 'out', timeout: 170, stall: 0 });
      await vi.runAllTimersAsync();
      expect(await run).toBe(75);
      const calls = fetch.mock.calls;
      for (const file of ['manifest.json', 'design/design.json']) {
        const reads = calls.filter(([url]) => url.endsWith(`/files/${file}`));
        expect(reads).toHaveLength(4);
        for (const [url, init] of reads) {
          expect(url).toBe(`http://127.0.0.1:4300/internal/operator/games/game/builds/build/files/${file}`);
          expect(init.method).toBe('GET');
          expect(new Headers(init.headers).get('x-ogm-internal')).toBe('internal');
        }
      }
      const recordings = calls.filter(([url]) => url.endsWith('/play-checks'));
      expect(recordings).toHaveLength(1);
      expect(JSON.parse(String(recordings[0]![1].body))).toMatchObject({
        verdict: 'inconclusive-host',
        build: { gameId: 'game', buildId: 'build' },
      });
      expect(calls).toHaveLength(9);
      expect(acquireSlot).not.toHaveBeenCalled();
      const report = JSON.parse(readFileSync(join(root, 'out/play-check.json'), 'utf8'));
      expect(report.verdict).toBe('inconclusive-host');
      expect(report.failures).toEqual([
        expect.stringContaining('phone: check/host problem: published build fetch unavailable:'),
      ]);
      expect(report.failures[0]).toContain('manifest.json:');
      expect(report.failures[0]).toContain('design/design.json:');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
