import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it } from 'vitest';

import type { RunCommand } from '../src/run.js';
import { packTarball } from '../src/stage.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

// Long enough to need the ustar prefix field.
const LONG = `package/dist/${'nested-folder/'.repeat(6)}deep-module.js`;
// A file name ustar cannot hold at all: it needs a pax path record.
const WIDE = `package/dist/${'w'.repeat(110)}.js`;
// Binary content that ends mid-block.
const BINARY = Buffer.from(Array.from({ length: 1300 }, (_, index) => (index * 7) % 256));
// Recorded once: a change here means every core archive changes bytes and the release host must rebuild.
const FIXTURE_SHA256 = '19fe708fd44c17cbcb4e86e263d9714e72632aede68e0143f2f1e44cc6ff5f26';

/** A fixed package tree, written with the given permissions. */
async function fixture(executable: number, plain: number): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ogm-pack-'));
  dirs.push(root);
  await mkdir(join(root, LONG, '..'), { recursive: true });
  await writeFile(
    join(root, 'package/package.json'),
    '{"name":"@gm/fixture","version":"0.0.0","bin":{"fixture":"./bin.js"}}\n',
  );
  await writeFile(join(root, 'package/bin.js'), '#!/usr/bin/env node\n');
  await writeFile(join(root, LONG), 'export const deep = 1;\n');
  await writeFile(join(root, 'package/data.bin'), BINARY);
  await writeFile(join(root, WIDE), 'export const wide = 1;\n');
  await chmod(join(root, 'package/bin.js'), executable);
  for (const file of ['package/package.json', LONG, 'package/data.bin', WIDE]) await chmod(join(root, file), plain);
  return root;
}

/** Stands in for `pnpm pack`: archives the fixture with the given tar options, entry order and gzip level. */
function packWith(root: string, options: string[], order: string[], level: number): RunCommand {
  return async (file, args) => {
    if (file !== 'pnpm' || args[0] !== 'pack') return { code: 1, stdout: '', stderr: 'unexpected command' };
    const tarball = join(args[args.indexOf('--pack-destination') + 1] as string, 'gm-fixture-0.0.0.tgz');
    const tar = execFileSync('tar', ['-cf', '-', '-C', root, '--no-recursion', ...options, ...order]);
    await writeFile(tarball, gzipSync(tar, { level }));
    return { code: 0, stdout: `${tarball}\n`, stderr: '' };
  };
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Unpacks an archive with the system tar and returns its listing and the bytes of each file. */
async function unpack(tarball: string, paths: string[]) {
  const into = await mkdtemp(join(tmpdir(), 'ogm-pack-x-'));
  dirs.push(into);
  execFileSync('tar', ['-xzf', tarball, '-C', into]);
  const listing = execFileSync('tar', ['-tvzf', tarball, '--numeric-owner'], { encoding: 'utf8' }).trim().split('\n');
  return {
    paths: listing.map((line) => line.split(/\s+/).at(-1)),
    modes: listing.map((line) => line.split(/\s+/).slice(0, 2).join(' ')),
    files: await Promise.all(paths.map((path) => readFile(join(into, path)))),
  };
}

describe('packTarball', () => {
  it('packs the same files to the same bytes whatever the order, owner, time, permissions and compressor', async () => {
    const first = await fixture(0o775, 0o664);
    // The bin file has no exec bit here: its mode comes from package.json alone.
    const second = await fixture(0o600, 0o600);
    const out = await mkdtemp(join(tmpdir(), 'ogm-pack-out-'));
    dirs.push(out);
    const a = await packTarball({
      dir: first,
      outDir: join(out, 'a'),
      run: packWith(
        first,
        ['--format=ustar', '--owner=1000', '--group=1000', '--mtime=@1'],
        [LONG, 'package/data.bin', 'package/bin.js', 'package/package.json'],
        9,
      ),
    });
    const b = await packTarball({
      dir: second,
      outDir: join(out, 'b'),
      run: packWith(
        second,
        ['--format=pax', '--owner=0', '--group=0', '--mtime=@2'],
        ['package/package.json', 'package/bin.js', LONG, 'package/data.bin'],
        1,
      ),
    });

    const bytes = await readFile(a);
    expect(sha256(await readFile(b))).toBe(sha256(bytes));
    expect(sha256(bytes)).toBe(FIXTURE_SHA256);
    // mtime 0, no file name, fixed OS byte.
    expect([...bytes.subarray(0, 10)]).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 3]);
    const paths = ['package/bin.js', 'package/data.bin', LONG, 'package/package.json'];
    const unpacked = await unpack(a, paths);
    expect(unpacked.paths).toEqual(paths);
    expect(unpacked.modes).toEqual(['-rwxr-xr-x 0/0', '-rw-r--r-- 0/0', '-rw-r--r-- 0/0', '-rw-r--r-- 0/0']);
    expect(unpacked.files).toEqual(await Promise.all(paths.map((path) => readFile(join(first, path)))));
  });

  it('packs a file to the same bytes with and without its exec bit when package.json names no such bin', async () => {
    const tarballs = [];
    for (const plain of [0o755, 0o644]) {
      const root = await fixture(0o755, plain);
      const run = packWith(root, ['--format=pax'], ['package/data.bin', 'package/package.json', 'package/bin.js'], 6);
      tarballs.push(await packTarball({ dir: root, outDir: join(root, 'out'), run }));
    }
    const [exec, plain] = await Promise.all(tarballs.map((path) => readFile(path)));
    expect(sha256(exec as Buffer)).toBe(sha256(plain as Buffer));
    const unpacked = await unpack(tarballs[0] as string, []);
    expect(unpacked.modes).toEqual(['-rwxr-xr-x 0/0', '-rw-r--r-- 0/0', '-rw-r--r-- 0/0']);
  });

  it('keeps a file name too long for ustar through a pax path record', async () => {
    const root = await fixture(0o755, 0o644);
    const out = await mkdtemp(join(tmpdir(), 'ogm-pack-out-'));
    dirs.push(out);
    const run = packWith(root, ['--format=pax'], [WIDE, 'package/package.json'], 6);
    const tarball = await packTarball({ dir: root, outDir: out, run });
    const unpacked = await unpack(tarball, [WIDE]);
    expect(unpacked.paths).toEqual([WIDE, 'package/package.json']);
    expect(unpacked.files[0]?.toString()).toBe('export const wide = 1;\n');
  });

  it('refuses an archive with anything but regular files', async () => {
    const root = await fixture(0o755, 0o644);
    await symlink('package.json', join(root, 'package/link.json'));
    const run = packWith(root, ['--format=pax'], ['package/link.json', 'package/package.json'], 6);
    await expect(packTarball({ dir: root, outDir: join(root, 'out'), run })).rejects.toThrow(/non-file entry/);
  });

  it('refuses a staging directory inside a pnpm workspace, where pnpm adds the root LICENSE', async () => {
    const root = await fixture(0o755, 0o644);
    const run = packWith(root, ['--format=pax'], ['package/package.json'], 6);
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
    const dir = join(root, 'package');
    await expect(packTarball({ dir, outDir: join(root, 'out'), run })).rejects.toThrow(/inside the pnpm workspace/);
    await rm(join(root, 'pnpm-workspace.yaml'));
    await expect(packTarball({ dir, outDir: join(root, 'out'), run })).resolves.toMatch(/\.tgz$/);
  });
});
