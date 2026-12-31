import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { verifyStandaloneVendoredLock } from '@ogm/core-release';
import { gameManifestSchema } from '@ogm/contracts';
import { afterAll, expect, it } from 'vitest';

import { assembleCorePin, type CorePinBundle } from '../src/core-pin.js';
import { readTemplate, WORKSPACE_ROOT } from '../src/files.js';
import { renderStandaloneTemplate } from '../src/index.js';
import { privateCoreCheckout } from './private-core.js';

const work = mkdtempSync(join(tmpdir(), 'ogm-standalone-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

// Needs the registry for third-party packages, like every install here. The core comes only from the vendored pin.
// The pin refuses local changes. CI always runs this; locally, commit `packages/` first.
const uncommitted =
  !process.env.CI &&
  execFileSync('git', ['status', '--porcelain', '--', 'packages', 'third_party'], { cwd: WORKSPACE_ROOT }).length > 0;

async function checkOverlay(pin: CorePinBundle) {
  const fork = join(work, 'fork');
  const upstream = join(fork, 'game');
  const packageDir = join(fork, 'ogm');
  const gameFile = 'return {}\n';
  mkdirSync(upstream, { recursive: true });
  writeFileSync(join(upstream, 'main.lua'), gameFile);
  writeFileSync(join(fork, 'package.json'), '{"name":"original","private":true}\n');
  writeFileSync(join(fork, 'pnpm-workspace.yaml'), 'packages:\n  - game\n');
  const { files } = renderStandaloneTemplate({
    slug: 'overlay-fixture',
    title: 'Overlay Fixture',
    repo: 'example/overlay-fixture',
    port: 4211,
    pin,
    layout: 'overlay',
    upstream: {
      repository: 'https://example.test/original',
      revision: 'b'.repeat(40),
      path: 'game',
      license: 'CC0-1.0',
      files: { 'game/main.lua': createHash('sha256').update(gameFile).digest('hex') },
    },
  });
  for (const file of files) {
    const path = join(fork, file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content);
    if (file.mode === '100755') chmodSync(path, 0o755);
  }
  const run = (args: string[]) =>
    execFileSync('pnpm', args, { cwd: packageDir, env: { ...process.env, CI: 'true' }, encoding: 'utf8' });
  run(['install', '--frozen-lockfile', '--ignore-workspace']);
  await verifyStandaloneVendoredLock(packageDir, pin.sha);
  run(['run', 'typecheck']);
  run(['run', 'build']);
  expect(run(['run', 'test'])).toContain('8 passed');
  expect(JSON.parse(readFileSync(join(packageDir, 'dist/manifest.json'), 'utf8'))).toMatchObject({
    id: 'overlay-fixture',
  });
  expect(readFileSync(join(upstream, 'main.lua'), 'utf8')).toBe(gameFile);
  expect(readFileSync(join(fork, 'package.json'), 'utf8')).toBe('{"name":"original","private":true}\n');
}

it.skipIf(uncommitted)(
  'fresh root and overlay games install, pass conformance and root bumps (needs a committed tree)',
  async () => {
    const coreRoot = privateCoreCheckout(work);
    // `bump-core.sh` below needs a built checkout, which includes this package.
    execFileSync('pnpm', ['--filter', '@ogm/game-repo-template...', 'run', 'build'], { cwd: coreRoot, stdio: 'pipe' });
    // What an earlier core commit leaves in a reused checkout: a hashed chunk that no build writes any more.
    const stray = join(coreRoot, 'packages/sdk/dist/chunks/stray-core-pin-test.js');
    mkdirSync(dirname(stray), { recursive: true });
    writeFileSync(stray, 'export {};\n');
    const pin = await assembleCorePin({
      coreRoot,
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
    expect(existsSync(stray)).toBe(false);
    for (const file of pin.files.filter((entry) => entry.path.endsWith('.tgz'))) {
      expect(gunzipSync(file.content).includes('stray-core-pin-test'), file.path).toBe(false);
      expect(gunzipSync(file.content).includes(coreRoot), file.path).toBe(false);
    }
    const game = join(work, 'lantern');
    for (const file of files) {
      if (typeof file.content !== 'string') continue;
      expect(file.content, file.path).not.toContain(coreRoot);
      expect(file.content, file.path).not.toMatch(/\/home\/|\/Users\/|ghp_|github_pat_|BEGIN [A-Z ]*PRIVATE KEY/);
    }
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
        env: { ...process.env, STACK: coreRoot, CI: 'true' },
        stdio: 'pipe',
        encoding: 'utf8',
      });
    // --ignore-workspace: a temp directory may sit inside another checkout.
    run('pnpm', ['install', '--frozen-lockfile', '--ignore-workspace']);
    await verifyStandaloneVendoredLock(game, pin.sha);
    run('pnpm', ['run', 'typecheck']);
    run('pnpm', ['run', 'lint']);
    run('pnpm', ['run', 'build']);
    expect(JSON.parse(readFileSync(join(game, 'dist/manifest.json'), 'utf8'))).toMatchObject({ id: 'lantern' });
    const report = run('pnpm', ['run', 'test']);
    expect(report).toContain('8 passed');

    // A game pinned elsewhere comes back to this commit's manifest, lock and tarballs.
    const read = (path: string) => readFileSync(join(game, path), 'utf8');
    const tracked = ['package.json', 'pnpm-lock.yaml', 'vendor/core.json'];
    const before = tracked.map(read);
    const folder = `vendor/core/${pin.sha.slice(0, 12)}`;
    const stale = 'vendor/core/000000000000';
    writeFileSync(join(game, 'package.json'), read('package.json').replaceAll(folder, stale));
    renameSync(join(game, folder), join(game, stale));
    rmSync(join(game, 'vendor/core.json'));
    run('bash', ['scripts/bump-core.sh', pin.sha]);
    expect(tracked.map(read)).toEqual(before);
    expect(existsSync(join(game, stale))).toBe(false);
    expect(pin.files.filter((file) => !existsSync(join(game, file.path)))).toEqual([]);
    await verifyStandaloneVendoredLock(game, pin.sha);

    // The instance's own packages share core's scope, and a core bump leaves them where they are.
    const example = 'vendor/instance/0123456789ab/gm-pack-example.tgz';
    const source = join(work, 'example/package');
    mkdirSync(source, { recursive: true });
    mkdirSync(dirname(join(game, example)), { recursive: true });
    writeFileSync(join(source, 'package.json'), '{"name":"@gm/pack-example","version":"0.0.0-instance.0123456789ab"}');
    run('tar', ['-czf', join(game, example), '-C', dirname(source), 'package']);
    const manifest = JSON.parse(read('package.json')) as { dependencies: Record<string, string> };
    manifest.dependencies['@gm/pack-example'] = `file:${example}`;
    writeFileSync(join(game, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    run('pnpm', ['install', '--lockfile-only', '--ignore-workspace']);
    const pinned = tracked.map(read);
    run('bash', ['scripts/bump-core.sh', pin.sha]);
    expect(tracked.map(read)).toEqual(pinned);
    await verifyStandaloneVendoredLock(game, pin.sha);
    await checkOverlay(pin);
  },
  1_800_000,
);
