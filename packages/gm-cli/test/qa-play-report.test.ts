import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { recordPlayCheck, type PlayCheckSummary } from '../src/qa-play-report.js';

const summary: PlayCheckSummary = {
  verdict: 'pass',
  build: { gameId: 'g_blobs', buildId: 'build_1', corePin: '0.42.0' },
  checks: [],
};
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function context(port: number) {
  const env = mkdtempSync(join(tmpdir(), 'gm-play-report-'));
  dirs.push(env);
  writeFileSync(join(env, 'api.env'), `OGM_INTERNAL_TOKEN=token\nOGM_API_PORT=${port}\n`);
  return { env: { OGM_ENV_DIR: env }, err: vi.fn() } as unknown as GmContext & { err: ReturnType<typeof vi.fn> };
}

describe('recording a play on the API (#2150)', () => {
  /* The play passed and is recorded; its round posts with a later play (#4549). */
  it('takes a recorded play as recorded when its round still waits, and says so', async () => {
    const review = { state: 'waiting', reason: 'review_hold_unavailable' };
    const server = createServer((_request, response) => {
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ verdict: 'pass', counted: true, review }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const ctx = context((server.address() as AddressInfo).port);
      expect(await recordPlayCheck(ctx, summary)).toBeUndefined();
      expect(ctx.err.mock.calls).toEqual([
        ['play-check: note: the play is recorded; its review round waits (review_hold_unavailable)'],
      ]);
    } finally {
      server.close();
    }
  });

  /* A held round posts only when the API hears of the pass, so a refusal must reach the caller, not just stderr. */
  it('returns why the API did not record the play or post its round', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(503, { 'content-type': 'application/json' }).end('{}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const ctx = context((server.address() as AddressInfo).port);
      expect(await recordPlayCheck(ctx, summary)).toContain('HTTP 503');
      expect(ctx.err).toHaveBeenCalledWith(expect.stringContaining('HTTP 503'));
    } finally {
      server.close();
    }
  });
});
