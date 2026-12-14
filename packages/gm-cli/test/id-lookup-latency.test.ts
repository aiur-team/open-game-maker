import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Run only against an explicitly selected library whose index, sidecar and search snapshot are current (one
// `gm packs index` first); never point it at the shared library.
const library = process.env.OGM_TEST_REAL_LIBRARY;
const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const asset = 't1:limezu-modern-interiors/file-1c91c0cb3beb4f646f453704@2026-10-30';

function run(cwd: string, args: string[]) {
  const env = { ...process.env, OGM_ASSETS_ROOT: library!, OGM_BLOB_ROOT: join(cwd, 'blobs') };
  return spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8', timeout: 5000 });
}

it.skipIf(!library)(
  'uses a source card within five seconds on the host library',
  () => {
    const cwd = mkdtempSync(join(tmpdir(), 'gm-id-use-latency-'));
    try {
      const result = run(cwd, ['assets', 'use', asset, '--family', 'pixel-art', '--pov', 'topdown']);
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  10000,
);

it.skipIf(!library)(
  'registers a derived asset within five seconds on the host library',
  () => {
    const cwd = mkdtempSync(join(tmpdir(), 'gm-id-register-latency-'));
    try {
      writeFileSync(
        join(cwd, 'assets.lock.json'),
        JSON.stringify({ version: 1, family: 'pixel-art', pov: 'topdown', assets: [] }),
      );
      mkdirSync(join(cwd, 'assets'), { recursive: true });
      writeFileSync(join(cwd, 'assets/probe.glb'), 'benchmark');
      const result = run(cwd, [
        'assets',
        'register',
        'assets/probe.glb',
        '--made-by-agent',
        '--game',
        'latency',
        '--from',
        asset,
      ]);
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  10000,
);

it.skipIf(!library)(
  'searches the catalogue within five seconds on the host library',
  () => {
    const cwd = mkdtempSync(join(tmpdir(), 'gm-search-latency-'));
    try {
      const result = run(cwd, ['assets', 'search', 'wooden', 'chair', '--limit', '5']);
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).not.toBe('');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  10000,
);
