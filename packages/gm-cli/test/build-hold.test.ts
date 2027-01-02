import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';

/** Runs the command on a studio's host whose API gives this answer. */
async function onHost(args: string[], status: number, body: unknown) {
  const root = tempDir('gm-build-hold-');
  mkdirSync(join(root, 'env'));
  writeFileSync(join(root, 'env', 'api.env'), 'OGM_INTERNAL_TOKEN=secret\nOGM_API_PORT=4999\n');
  const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
    Response.json(body, { status }),
  );
  vi.stubGlobal('fetch', fetched);
  const run = await gm(args, { env: { OGM_ENV_DIR: join(root, 'env') } });
  const [url, init] = fetched.mock.calls[0] ?? [];
  return { ...run, url, method: init?.method, by: init?.body && (JSON.parse(String(init.body)) as { by: string }).by };
}

afterEach(() => vi.unstubAllGlobals());

it('holds a build in the name of who asks', async () => {
  const run = await onHost(['build', 'hold', 'b_1'], 200, { buildId: 'b_1', held: { by: 'kim', at: 'now' } });
  expect(run).toMatchObject({ code: 0, method: 'POST', by: expect.stringMatching(/./u) });
  expect(run.url).toBe('http://127.0.0.1:4999/internal/operator/builds/b_1/hold');
  expect(run.out.join('\n')).toContain('gm build release b_1');
});

it('says why a build is not held or released', async () => {
  const late = await onHost(['build', 'hold', 'b_1'], 409, { error: 'build_released' });
  expect([late.code, late.err.join('\n')]).toEqual([1, expect.stringContaining('already released')]);
  const early = await onHost(['build', 'release', 'b_1'], 409, { error: 'input_check_required' });
  expect([early.code, early.err.join('\n')]).toEqual([1, expect.stringContaining('has not passed its input check')]);
  const refused = { publishResult: 'failed', errors: ['a.png: no rights'] };
  const ended = await onHost(['build', 'release', 'b_1'], 200, refused);
  expect([ended.code, ended.err.join('\n')]).toEqual([1, expect.stringContaining('a.png: no rights')]);
});

it('releases a held build', async () => {
  const run = await onHost(['build', 'release', 'b_1'], 200, { publishResult: 'published', errors: [] });
  expect([run.code, run.out]).toEqual([0, ['released b_1']]);
  const ofPrivate = await onHost(['build', 'release', 'b_1'], 200, { publishResult: 'skipped_private', errors: [] });
  expect([ofPrivate.code, ofPrivate.out]).toEqual([0, ['released b_1']]);
});

it('lists what waits', async () => {
  const build = { game: 'blobs', gameId: 'g_1', buildId: 'b_1', createdAt: '2027-01-02', inputCheck: 'passed' };
  const run = await onHost(['build', 'pending'], 200, { builds: [{ ...build, held: { by: 'kim', at: 'today' } }] });
  expect(run.out).toEqual(['blobs b_1 of 2027-01-02: input check: passed, held by kim since today']);
});
