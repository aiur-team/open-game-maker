import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { verifyStandaloneVendoredLock } from '@ogm/core-release';
import { gameManifestSchema } from '@ogm/contracts';
import { afterAll, expect, it } from 'vitest';

import { assembleCorePin } from '../src/core-pin.js';
import { readTemplate, WORKSPACE_ROOT } from '../src/files.js';
import { renderStandaloneTemplate } from '../src/index.js';

const work = mkdtempSync(join(tmpdir(), 'ogm-standalone-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

// Needs the registry for third-party packages, like every install here. The core comes only from the vendored pin.
it('a fresh root game installs from its lock, typechecks, builds, passes conformance and bumps', async () => {
  const pin = await assembleCorePin({
    coreRoot: WORKSPACE_ROOT,
    manifest: JSON.parse(readTemplate('standalone/package.json')),
  });
  const { files } = renderStandaloneTemplate({
    slug: 'lantern',
    title: 'Lantern',
    repo: 'example/lantern',
    port: 4210,
    pin,
  });
  // The tarballs are committed to the game repository, so no byte of them may name the builder's checkout.
  for (const file of pin.files.filter((entry) => entry.path.endsWith('.tgz'))) {
    expect(gunzipSync(file.content).includes(WORKSPACE_ROOT), file.path).toBe(false);
  }
  const game = join(work, 'lantern');
  for (const file of files) {
    const path = join(game, file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content);
    if (file.mode === '100755') chmodSync(path, 0o755);
  }
  gameManifestSchema.parse(JSON.parse(readFileSync(join(game, 'gm.manifest.json'), 'utf8')));
  const run = (command: string, args: string[]) =>
    execFileSync(command, args, {
      cwd: game,
      env: { ...process.env, STACK: WORKSPACE_ROOT, CI: 'true' },
      stdio: 'pipe',
      encoding: 'utf8',
    });
  // --ignore-workspace: a temp directory may sit inside another checkout.
  run('pnpm', ['install', '--frozen-lockfile', '--ignore-workspace']);
  await verifyStandaloneVendoredLock(game, pin.sha);
  run('pnpm', ['run', 'typecheck']);
  run('pnpm', ['run', 'build']);
  expect(JSON.parse(readFileSync(join(game, 'dist/manifest.json'), 'utf8'))).toMatchObject({ id: 'lantern' });
  const report = run('pnpm', ['run', 'test']);
  expect(report).toContain('8 passed');

  // Bumping to the commit already pinned reproduces the same manifest, lock and tarballs.
  const before = ['package.json', 'pnpm-lock.yaml', 'vendor/core.json'].map((path) =>
    readFileSync(join(game, path), 'utf8'),
  );
  run('bash', ['scripts/bump-core.sh', pin.sha]);
  expect(
    ['package.json', 'pnpm-lock.yaml', 'vendor/core.json'].map((path) => readFileSync(join(game, path), 'utf8')),
  ).toEqual(before);
  await verifyStandaloneVendoredLock(game, pin.sha);
}, 600_000);
