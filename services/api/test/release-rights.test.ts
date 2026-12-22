import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  checkPublishRights,
  createGmRunner,
  gmBin,
  RightsCheckUnavailable,
  type RightsRunner,
} from '../src/releases/rights.js';

describe('publish rights check', () => {
  it('resolves the checkout CLI and executes the supplied script with its arguments and working directory', async () => {
    expect(gmBin).toBe(resolve(import.meta.dirname, '../../../packages/gm-cli/dist/index.js'));
    const dir = await mkdtemp(join(tmpdir(), 'rights-check-'));
    try {
      const bin = join(dir, 'gm.cjs');
      await writeFile(bin, 'console.log(JSON.stringify({cwd: process.cwd(), args: process.argv.slice(2)}))');
      const result = await createGmRunner(bin)({ cwd: dir, args: ['check', 'assets'] });
      expect(JSON.parse(result.stdout)).toEqual({ cwd: dir, args: ['check', 'assets'] });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('names the missing CLI path in the unavailable error', async () => {
    const bin = join(tmpdir(), 'missing-gm-cli-1581', 'index.js');
    await expect(createGmRunner(bin)({ cwd: tmpdir(), args: [] })).rejects.toThrow(`gm CLI is unavailable at ${bin}`);
  });
  it('runs the documented gm command in the artifact directory', async () => {
    const run = vi.fn<RightsRunner>(async () => ({ code: 0, stdout: '', stderr: '' }));

    await expect(checkPublishRights('/artifacts/build', 'public', 'games/castle-game', run)).resolves.toEqual([]);
    expect(run).toHaveBeenCalledWith({
      cwd: '/artifacts/build',
      args: [
        'check',
        'assets',
        '--publish',
        '--artifact',
        '--repo-visibility',
        'public',
        '--game',
        'castle-game',
        '--json',
      ],
    });
  });

  it.each([null, undefined, '', 'castle-game', 'games/a/b', 'games/--artifact'])(
    'names no game for path %j',
    async (path) => {
      const run = vi.fn<RightsRunner>(async () => ({ code: 0, stdout: '', stderr: '' }));
      await checkPublishRights('/artifacts/build', 'private', path, run);
      expect(run.mock.calls[0]![0].args).not.toContain('--game');
    },
  );

  it('maps an exit-one verdict to rights reasons', async () => {
    const run: RightsRunner = async () => ({
      code: 1,
      stdout: JSON.stringify({ allowed: false, reasons: [{ code: 'rights', detail: 'not redistributable' }] }),
      stderr: '',
    });

    await expect(checkPublishRights('/artifacts/build', 'private', null, run)).resolves.toEqual([
      { code: 'rights', detail: 'not redistributable' },
    ]);
  });

  it.each([
    [{ code: 1, stdout: 'not-json', stderr: '' }, /invalid gm rights result/],
    [{ code: 2, stdout: '', stderr: 'gm failed' }, /gm failed/],
  ] as const)('rejects unusable checker output', async (result, message) => {
    await expect(checkPublishRights('/artifacts/build', 'public', null, async () => result)).rejects.toThrow(message);
    await expect(checkPublishRights('/artifacts/build', 'public', null, async () => result)).rejects.toBeInstanceOf(
      RightsCheckUnavailable,
    );
  });
});
