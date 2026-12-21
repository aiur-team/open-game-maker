import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { tempDir } from './helpers.js';

const pkg = fileURLToPath(new URL('..', import.meta.url));
const vitest = join(dirname(createRequire(import.meta.url).resolve('vitest/package.json')), 'vitest.mjs');
const startsBlender = /(?:spawn|exec)\w*\(\s*['"]blender['"]/;

it('starts no Blender process in the broad suite unless OGM_TEST_BLENDER=1', () => {
  const files = readdirSync(join(pkg, 'test')).filter(
    (name) => name.endsWith('.test.ts') && startsBlender.test(readFileSync(join(pkg, 'test', name), 'utf8')),
  );
  expect(files).toContain('sprite-forge.test.ts');
  const root = tempDir();
  const log = join(root, 'calls.log');
  const shim = join(root, 'blender');
  // Any Blender start is recorded; the shim then looks like Blender without NumPy so probes stay quiet.
  writeFileSync(shim, `#!/bin/sh\necho "$*" >> '${log}'\necho "No module named 'numpy'" >&2\nexit 1\n`);
  chmodSync(shim, 0o755);
  // eslint-disable-next-line no-restricted-properties -- the child suite inherits this environment
  const env = { ...process.env, PATH: `${root}:${process.env.PATH}` };
  delete env.OGM_TEST_BLENDER;
  const run = spawnSync(
    process.execPath,
    [vitest, 'run', ...files.map((name) => `test/${name}`), '-t', 'no test matches this name'],
    { cwd: pkg, env, encoding: 'utf8', timeout: 120_000 },
  );
  expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
  expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toBe('');
}, 150_000);
