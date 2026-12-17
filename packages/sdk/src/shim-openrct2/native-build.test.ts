// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const recipe = fileURLToPath(new URL('./native/build.sh', import.meta.url));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ogm-openrct2-build-'));
  const source = join(root, 'source');
  mkdirSync(source);
  return { root, source };
}

it('rejects a pre-existing build directory before reading a stale CMake cache', () => {
  const { root, source } = fixture();
  const build = join(root, 'build');
  mkdirSync(build);
  const cache = join(build, 'CMakeCache.txt');
  writeFileSync(cache, 'stale configuration');
  const result = spawnSync(recipe, [source, build], { encoding: 'utf8' });

  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('OpenRCT2 proof requires a new build directory');
  expect(readFileSync(cache, 'utf8')).toBe('stale configuration');
});

it('creates a new build directory and continues to source validation', () => {
  const { root, source } = fixture();
  const build = join(root, 'source-build');
  const result = spawnSync(recipe, [source, build], { encoding: 'utf8' });

  expect(result.status).not.toBe(0);
  expect(statSync(build).isDirectory()).toBe(true);
  expect(result.stderr).toContain('OpenRCT2 source must contain exactly the pinned revision');
});

it('rejects a dangling symlink as the build directory', () => {
  const { root, source } = fixture();
  const target = join(root, 'missing-target');
  const build = join(root, 'build-link');
  symlinkSync(target, build, 'dir');
  const result = spawnSync(recipe, [source, build], { encoding: 'utf8' });

  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('OpenRCT2 proof requires a new build directory');
  expect(existsSync(target)).toBe(false);
});

it('rejects a build inside the source tree through a symlink', () => {
  const { root, source } = fixture();
  const alias = join(root, 'source-alias');
  symlinkSync(source, alias, 'dir');
  const build = join(alias, 'build');
  const result = spawnSync(recipe, [source, build], { encoding: 'utf8' });

  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('OpenRCT2 build directory must be outside the source tree');
  expect(existsSync(build)).toBe(false);
});
