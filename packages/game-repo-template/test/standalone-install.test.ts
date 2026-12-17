import { execFileSync } from 'node:child_process';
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

import { assembleCorePin } from '../src/core-pin.js';
import { readTemplate, WORKSPACE_ROOT } from '../src/files.js';
import { renderStandaloneTemplate } from '../src/index.js';

const work = mkdtempSync(join(tmpdir(), 'ogm-standalone-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

// Needs the registry for third-party packages, like every install here. The core comes only from the vendored pin.
// The pin refuses local changes. CI always runs this; locally, commit `packages/` first.
const uncommitted =
  !process.env.CI &&
  execFileSync('git', ['status', '--porcelain', '--', 'packages', 'third_party'], { cwd: WORKSPACE_ROOT }).length > 0;

it.skipIf(uncommitted)(
  'a fresh root game installs, passes conformance and bumps (needs a committed tree)',
  async () => {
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
      if (typeof file.content !== 'string') continue;
      expect(file.content, file.path).not.toContain(WORKSPACE_ROOT);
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
        env: { ...process.env, STACK: WORKSPACE_ROOT, CI: 'true' },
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
  },
  1_800_000,
);
