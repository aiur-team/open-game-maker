import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { afterEach, expect, it } from 'vitest';

import { main } from '../src/cli.js';
import { readTar } from '../src/deterministic-tar.js';
import { runCommand } from '../src/run.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function temp(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), name));
  dirs.push(dir);
  return dir;
}

/** A small core checkout: gm → game-repo-template → contracts, and the SDK a game installs. */
async function checkout(files: Record<string, string> = {}): Promise<string> {
  const root = await temp('gm-package-core-');
  const manifest = (name: string, more: object = {}) =>
    JSON.stringify({ name, version: '0.0.0', private: true, type: 'module', exports: './dist/index.js', ...more });
  const all: Record<string, string> = {
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
    'package.json': '{"name":"root","private":true}',
    '.gitignore': 'dist/\n',
    LICENSE: 'licence\n',
    'packages/contracts/package.json': manifest('@ogm/contracts', { dependencies: { zod: '4.6.7' } }),
    'packages/contracts/schemas/card.json': '{}\n',
    'packages/contracts/src/index.ts': 'export {};\n',
    'packages/contracts/dist/index.js': 'export {};\n',
    'packages/contracts/dist/index.d.ts': 'export {};\n',
    'packages/sdk/package.json': manifest('@gm/sdk', { dependencies: { '@ogm/contracts': 'workspace:*' } }),
    'packages/sdk/dist/index.js': 'export {};\n',
    'packages/gm-cli/package.json': manifest('@ogm/gm-cli', {
      bin: { gm: 'dist/index.js' },
      dependencies: { '@ogm/contracts': 'workspace:*', yaml: '2.9.1' },
      devDependencies: { vitest: '5.0.5' },
    }),
    'packages/gm-cli/preferences-worker.md': 'worker\n',
    'packages/gm-cli/test/x.test.ts': 'x\n',
    'packages/gm-cli/dist/index.js': '#!/usr/bin/env node\n',
    'packages/gm-cli/dist/index.js.map': '{}',
    'packages/gm-cli/dist/commands/.command-index.json': '{"inode":1}',
    'skills/gm-core/SKILL.md': 'core\n',
    'skills/gm-core/skill.test.ts': 'x\n',
    'templates/game-3d/tests/sim.test.ts': 'kept\n',
    'templates/game-3d/node_modules.txt': 'kept\n',
    'preferences/README.md': 'prefs\n',
    ...files,
  };
  for (const [path, body] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), body);
  }
  await symlink('gm-core', join(root, 'skills/alias'));
  const git = async (...args: string[]) => {
    const result = await runCommand('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: root,
      env: {},
    });
    expect(result.code, result.stderr).toBe(0);
  };
  await git('init', '-q');
  await git('add', '-A');
  await git('commit', '-q', '-m', 'x', '--no-verify');
  await writeFile(join(root, 'skills/gm-core/untracked.md'), 'private\n');
  return root;
}

async function build(root: string): Promise<{ out: string; bytes: Buffer; files: Map<string, string> }> {
  const out = await temp('gm-package-out-');
  expect(await main(['files', '--root', root, '--out', out], { log: () => {} })).toBe(0);
  const bytes = await readFile(join(out, 'gm.tgz'));
  const files = new Map(
    readTar(gunzipSync(bytes)).map(({ path, data }) => [
      path.replace(/^package\//u, ''),
      Buffer.from(data).toString('utf8'),
    ]),
  );
  return { out, bytes, files };
}

it('packs gm, everything it reads and the game packages in one file that installs without a studio checkout', async () => {
  const { out, files } = await build(await checkout());
  const paths = [...files.keys()];
  expect(paths).toEqual(
    expect.arrayContaining([
      'LICENSE',
      'packages/gm-cli/dist/index.js',
      'packages/gm-cli/preferences-worker.md',
      'skills/gm-core/SKILL.md',
      'templates/game-3d/tests/sim.test.ts',
      'preferences/README.md',
      'node_modules/@ogm/contracts/dist/index.js',
      'node_modules/@ogm/contracts/schemas/card.json',
    ]),
  );
  expect(
    paths.filter((path) =>
      /untracked|alias|\.map$|\.d\.ts$|command-index|skill\.test|gm-cli\/test|\/src\//u.test(path),
    ),
  ).toEqual([]);

  const manifest = JSON.parse(files.get('package.json')!);
  const version = manifest.version as string;
  expect(version).toMatch(/^0\.0\.0-core\.g?[0-9a-f]{12}$/u);
  expect(manifest).toMatchObject({
    name: '@open-game-maker/gm',
    bin: { gm: 'packages/gm-cli/dist/index.js' },
    dependencies: { '@ogm/contracts': version, yaml: '2.9.1', zod: '4.6.7' },
    bundleDependencies: ['@ogm/contracts'],
  });
  expect(manifest.dependencies).not.toHaveProperty('vitest');
  expect(JSON.stringify(manifest)).not.toContain('workspace:');
  expect(JSON.parse(files.get('packages/gm-cli/package.json')!).version).toBe(version);

  const core = JSON.parse(files.get('core/core.json')!).core;
  expect(Object.keys(core.packages)).toEqual(['@gm/sdk', '@ogm/contracts']);
  for (const { file } of Object.values<{ file: string }>(core.packages)) {
    expect(file).toMatch(/^vendor\/core\/[0-9a-f]{12}\/[^/]+\.tgz$/u);
    expect(paths).toContain(`core/${file.split('/').at(-1)}`);
  }
  expect(await readFile(join(out, 'SHA256SUMS'), 'utf8')).toMatch(/^[0-9a-f]{64} {2}gm\.tgz\n$/u);
}, 60_000);

it('gives the same bytes for the same commit, and refuses two versions of one dependency', async () => {
  const root = await checkout();
  expect((await build(root)).bytes.equals((await build(root)).bytes)).toBe(true);
  const clash = await checkout({
    'packages/contracts/package.json': JSON.stringify({
      name: '@ogm/contracts',
      version: '0.0.0',
      exports: './dist/index.js',
      dependencies: { yaml: '1.0.0' },
    }),
  });
  await expect(build(clash)).rejects.toThrow(/yaml.*1\.0\.0.*2\.9\.1/u);
}, 60_000);

it('publishes gm to npm with the other packages, last', async () => {
  const lines: string[] = [];
  const code = await main(['publish', '--root', await checkout(), '--dry-run', '--roots', '@gm/sdk,@ogm/gm-cli'], {
    log: (line) => lines.push(line),
  });
  expect(code).toBe(0);
  const listed = lines.filter((line) => /^ +\d+\. /u.test(line));
  expect(listed).toHaveLength(3);
  expect(listed.at(-1)).toContain('@open-game-maker/gm@');
}, 60_000);
