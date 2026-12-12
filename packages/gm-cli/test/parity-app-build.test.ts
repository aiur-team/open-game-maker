import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { APP_BUILD_RECEIPT, buildAppForParity, verifiedAppBuild } from '../src/look/parity-app-build.js';
import { buildFingerprint } from '../src/look/parity-build.js';
import type { GmContext } from '../src/command.js';
import { gm, tempDir } from './helpers.js';

function writeFixtureLock(root: string): void {
  writeFileSync(
    join(root, 'pnpm-lock.yaml'),
    "lockfileVersion: '9.0'\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\nimporters:\n  .: {}\n  apps/web: {}\n",
  );
}

it('builds from committed sources without ignored inputs or host Vite variables', async () => {
  const root = tempDir('gm-app-build-isolated-');
  try {
    mkdirSync(join(root, 'apps/web'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'dist/\nignored-input.js\n.env.local\n');
    writeFileSync(join(root, 'package.json'), '{"private":true}');
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    writeFixtureLock(root);
    writeFileSync(
      join(root, 'apps/web/package.json'),
      JSON.stringify({ name: '@ogm/web', scripts: { build: 'node build.mjs' } }),
    );
    writeFileSync(
      join(root, 'apps/web/build.mjs'),
      "import {existsSync,mkdirSync,writeFileSync} from 'node:fs'; mkdirSync('dist',{recursive:true}); writeFileSync('dist/index.html', `${existsSync('ignored-input.js') ? 'stale' : 'clean'}:${process.env.VITE_PARITY_FIXTURE ?? 'unset'}`);",
    );
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        stdio: 'ignore',
      });
    git('init');
    git('add', '.');
    git('commit', '-m', 'fixture');
    writeFileSync(join(root, 'apps/web/ignored-input.js'), 'stale');
    writeFileSync(join(root, 'apps/web/.env.local'), 'VITE_PARITY_FIXTURE=local');
    vi.stubEnv('VITE_PARITY_FIXTURE', 'host');
    const result = await gm(['design', 'app-build'], { cwd: root });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(readFileSync(join(root, 'apps/web/dist/index.html'), 'utf8')).toBe('clean:unset');
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('records a successful app build against its clean head and invalidates it when the build changes', async () => {
  const root = tempDir('gm-app-build-');
  const abandoned = mkdtempSync(join(tmpdir(), 'gm-app-parity-build-'));
  try {
    writeFileSync(join(abandoned, 'owner.pid'), '2147483647');
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(abandoned, old, old);
    mkdirSync(join(root, 'apps/web'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'dist/\n');
    writeFileSync(join(root, 'package.json'), '{"private":true}');
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    writeFixtureLock(root);
    writeFileSync(
      join(root, 'apps/web/package.json'),
      JSON.stringify({ name: '@ogm/web', scripts: { build: 'node build.mjs' } }),
    );
    writeFileSync(
      join(root, 'apps/web/build.mjs'),
      "import {mkdirSync,writeFileSync} from 'node:fs'; mkdirSync('dist',{recursive:true}); writeFileSync('dist/index.html','built app');",
    );
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    git('init');
    git('add', '.');
    git('commit', '-m', 'fixture');
    const head = git('rev-parse', 'HEAD');
    const built = await gm(['design', 'app-build'], { cwd: root });
    expect(built.code, built.err.join('\n')).toBe(0);
    expect(existsSync(abandoned)).toBe(false);
    const dist = join(root, 'apps/web/dist');
    const receipt = JSON.parse(readFileSync(join(dist, APP_BUILD_RECEIPT), 'utf8'));
    expect(receipt).toMatchObject({ version: 1, head });
    expect(verifiedAppBuild(dist, head, buildFingerprint(dist, APP_BUILD_RECEIPT))).toBe(true);
    writeFileSync(join(dist, 'index.html'), 'stale or modified build');
    expect(verifiedAppBuild(dist, head, buildFingerprint(dist, APP_BUILD_RECEIPT))).toBe(false);
    writeFileSync(join(root, 'apps/web/build.mjs'), '// uncommitted build change');
    const dirty = await gm(['design', 'app-build'], { cwd: root });
    expect(dirty.code).toBe(1);
    expect(dirty.err.join('\n')).toContain('needs a clean source tree');
    expect(existsSync(join(dist, APP_BUILD_RECEIPT))).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(abandoned, { recursive: true, force: true });
  }
}, 60_000);

it('times out and stops a hung app build without leaving a valid receipt', async () => {
  const root = tempDir('gm-app-build-timeout-');
  try {
    mkdirSync(join(root, 'apps/web'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'dist/\nchild.pid\n');
    writeFileSync(join(root, 'package.json'), '{"private":true}');
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    writeFixtureLock(root);
    writeFileSync(
      join(root, 'apps/web/package.json'),
      JSON.stringify({ name: '@ogm/web', scripts: { build: 'node build.mjs' } }),
    );
    writeFileSync(
      join(root, 'apps/web/build.mjs'),
      `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(join(root, 'child.pid'))},String(process.pid)); setInterval(() => {},1000);`,
    );
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        stdio: 'ignore',
      });
    git('init');
    git('add', '.');
    git('commit', '-m', 'fixture');
    await expect(buildAppForParity({ out: () => {} } as GmContext, root, 2_000)).rejects.toThrow('app build timed out');
    expect(existsSync(join(root, 'apps/web/dist', APP_BUILD_RECEIPT))).toBe(false);
    const pid = Number(readFileSync(join(root, 'child.pid'), 'utf8'));
    await expect
      .poll(() => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      })
      .toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 20_000);

it('reports a bounded diagnostic and exit status when the app build fails', async () => {
  const root = tempDir('gm-app-build-failure-');
  try {
    mkdirSync(join(root, 'apps/web'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'dist/\n');
    writeFileSync(join(root, 'package.json'), '{"private":true}');
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    writeFixtureLock(root);
    writeFileSync(
      join(root, 'apps/web/package.json'),
      JSON.stringify({ name: '@ogm/web', scripts: { build: 'node build.mjs' } }),
    );
    writeFileSync(join(root, 'apps/web/build.mjs'), "console.error('fixture compiler diagnostic'); process.exit(7);");
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        stdio: 'ignore',
      });
    git('init');
    git('add', '.');
    git('commit', '-m', 'fixture');
    const result = await gm(['design', 'app-build'], { cwd: root });
    expect(result.code).toBe(1);
    // Recursive pnpm can report its own nonzero status instead of the build script's exit code.
    expect(result.err.join('\n')).toMatch(/app build failed \(exit [1-9]\d*\)/);
    expect(result.err.join('\n')).toContain('fixture compiler diagnostic');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
