import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
// Recorded once: a change here means every core archive changes bytes and the release host must rebuild.
const FIXTURE_SHA256 = '7fe8bd0943249f5350fc05701702fba1dfa2c0afaf64d8248a81d03170929786';

/** A fixed package tree, written with the given permissions. */
async function fixture(executable: number, plain: number): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ogm-pack-'));
  dirs.push(root);
  await mkdir(join(root, LONG, '..'), { recursive: true });
  await writeFile(join(root, 'package/package.json'), '{"name":"@gm/fixture","version":"0.0.0"}\n');
  await writeFile(join(root, 'package/bin.js'), '#!/usr/bin/env node\n');
  await writeFile(join(root, LONG), 'export const deep = 1;\n');
  await chmod(join(root, 'package/bin.js'), executable);
  for (const file of ['package/package.json', LONG]) await chmod(join(root, file), plain);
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

describe('packTarball', () => {
  it('packs the same files to the same bytes whatever the order, owner, time, permissions and compressor', async () => {
    const first = await fixture(0o775, 0o664);
    const second = await fixture(0o700, 0o600);
    const out = await mkdtemp(join(tmpdir(), 'ogm-pack-out-'));
    dirs.push(out);
    const a = await packTarball({
      dir: first,
      outDir: join(out, 'a'),
      run: packWith(
        first,
        ['--format=ustar', '--owner=1000', '--group=1000', '--mtime=@1'],
        [LONG, 'package/bin.js', 'package/package.json'],
        9,
      ),
    });
    const b = await packTarball({
      dir: second,
      outDir: join(out, 'b'),
      run: packWith(
        second,
        ['--format=pax', '--owner=0', '--group=0', '--mtime=@2'],
        ['package/package.json', 'package/bin.js', LONG],
        1,
      ),
    });

    const bytes = await readFile(a);
    expect(sha256(await readFile(b))).toBe(sha256(bytes));
    expect(sha256(bytes)).toBe(FIXTURE_SHA256);
    // mtime 0, no file name, fixed OS byte.
    expect([...bytes.subarray(0, 10)]).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 3]);
    const listing = execFileSync('tar', ['-tvzf', a, '--numeric-owner'], { encoding: 'utf8' }).trim().split('\n');
    expect(listing.map((line) => line.split(/\s+/).at(-1))).toEqual(['package/bin.js', LONG, 'package/package.json']);
    expect(listing.map((line) => line.split(/\s+/).slice(0, 2).join(' '))).toEqual([
      '-rwxr-xr-x 0/0',
      '-rw-r--r-- 0/0',
      '-rw-r--r-- 0/0',
    ]);
  });
});
