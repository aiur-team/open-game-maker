import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { tempDir } from './helpers.js';
import { energyWorkspace, quietWorkRepo } from './work-stubs.js';

/**
 * Timing check on the real shared library (#1771): set OGM_TEST_REAL_LIBRARY to its path, e.g.
 * `OGM_TEST_REAL_LIBRARY=<library> pnpm --filter @ogm/gm-cli exec vitest run test/catalog-latency.test.ts`
 * after `pnpm --filter @ogm/gm-cli build`. The first search may rebuild a stale snapshot; every timed call after it
 * must succeed within 10 s. Work search runs against stub GitHub and Aiur so only its own cost is timed.
 */
const LIBRARY = process.env.OGM_TEST_REAL_LIBRARY;
const CLI = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const LIMIT_MS = 10_000;

function timed(
  args: string[],
  cwd: string,
  path = process.env.PATH,
): { ms: number; status: number | null; stderr: string } {
  const started = performance.now();
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    env: { ...process.env, OGM_ASSETS_ROOT: LIBRARY, PATH: path },
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { ms: performance.now() - started, status: result.status, stderr: result.stderr };
}

describe.skipIf(!LIBRARY)('real library latency', () => {
  it('answers assets search, work search and energy within 10 s each', () => {
    expect(existsSync(CLI), 'build gm-cli first').toBe(true);
    const cwd = tempDir('gm-latency-');
    const work = quietWorkRepo();
    const energy = energyWorkspace();
    timed(['assets', 'search', '2d', 'pixel'], cwd); // warm-up: may rebuild a stale snapshot once
    const runs: [string[], string, string?][] = [
      [['assets', 'search', '2d', 'pixel'], cwd],
      [['assets', 'search', 'orc'], cwd],
      [['assets', 'search', '--kind', 'music'], cwd],
      [['work', 'search', 'pixel dungeon'], work.root, work.path],
      [['energy'], energy],
    ];
    for (const [args, dir, path] of runs) {
      const { ms, status, stderr } = timed(args, dir, path);
      expect(status, `gm ${args.join(' ')}: ${stderr}`).toBe(0);
      expect(ms, `gm ${args.join(' ')} took ${Math.round(ms)} ms`).toBeLessThan(LIMIT_MS);
    }
  }, 600_000);
});
