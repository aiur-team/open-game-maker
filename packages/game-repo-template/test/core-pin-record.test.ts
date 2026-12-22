import { execFileSync } from 'node:child_process';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runCommand, type RunCommand } from '@ogm/core-release';
import { afterEach, describe, expect, it } from 'vitest';

import { buildCorePinRecord } from '../src/core-pin-build.js';
import { corePinDirectory, corePinRecord, readCorePinRecord, writeCorePinRecord } from '../src/core-pin-record.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'core-pin-record-'));
  roots.push(root);
  return root;
}

const sha = 'a1b2'.repeat(10);
const vendored = [
  { path: 'vendor/core.json', content: '{"v":1}\n' },
  { path: 'vendor/core/a1b2a1b2a1b2/core.json', content: '{"v":1}\n' },
  { path: 'vendor/core/a1b2a1b2a1b2/gm-sdk.tgz', content: Buffer.from([1, 2, 3]) },
];

describe('the host record of a core pin', () => {
  it('is found only by the exact pin file it was built with', () => {
    const directory = corePinDirectory(tempDir());
    const built = corePinRecord(sha, vendored);
    expect(readCorePinRecord(directory, built.key)).toBeNull();
    writeCorePinRecord(directory, built);
    expect(readCorePinRecord(directory, built.key)).toEqual(built.record);
    expect(readdirSync(directory)).toEqual([`${built.key}.json`]);
    expect(readCorePinRecord(directory, 'f'.repeat(64))).toBeNull();
    expect(readCorePinRecord(directory, `../core-pins/${built.key}`)).toBeNull();
  });

  it('describes nothing but one vendored core', () => {
    expect(() => corePinRecord(sha, vendored.slice(1))).toThrow('is not a vendored core pin');
    for (const path of ['src/main.ts', 'vendor/core/000000000000/gm-sdk.tgz', 'vendor/core/a1b2a1b2a1b2/../x.tgz'])
      expect(() => corePinRecord(sha, [...vendored, { path, content: 'x' }]), path).toThrow('not a vendored core pin');
  });

  it.each<[string, (file: string, directory: string) => void]>([
    ['readable by other accounts', (file) => chmodSync(file, 0o644)],
    ['in a directory open to other accounts', (_file, directory) => chmodSync(directory, 0o755)],
    ['a second name for another file', (file, directory) => linkSync(file, join(directory, 'copy'))],
    ['not JSON', (file) => writeFileSync(file, 'nothing')],
    [
      'for another pin file',
      (file) =>
        writeFileSync(
          file,
          JSON.stringify(
            corePinRecord(sha, [vendored[1]!, vendored[2]!, { path: 'vendor/core.json', content: 'other' }]).record,
          ),
        ),
    ],
  ])('stops the check when it is %s', (_name, damage) => {
    const directory = corePinDirectory(tempDir());
    const built = corePinRecord(sha, vendored);
    writeCorePinRecord(directory, built);
    damage(join(directory, `${built.key}.json`), directory);
    expect(() => readCorePinRecord(directory, built.key)).toThrow(/core pin/u);
  });

  it('is not read through a link', () => {
    const root = tempDir();
    const directory = corePinDirectory(root);
    const built = corePinRecord(sha, vendored);
    writeCorePinRecord(directory, built);
    symlinkSync(`${built.key}.json`, join(directory, `${'e'.repeat(64)}.json`));
    expect(() => readCorePinRecord(directory, 'e'.repeat(64))).toThrow();
    symlinkSync(directory, join(root, 'linked'));
    expect(() => readCorePinRecord(join(root, 'linked'), built.key)).toThrow('must be private and owned by the host');
  });
});

describe('the host build of a core pin', () => {
  /** Core's own repository, and a host checkout that is one unpublished commit ahead of it on its local main. */
  function coreRepositories() {
    const root = tempDir();
    const repository = join(root, 'core.git');
    const coreRoot = join(root, 'checkout');
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
        encoding: 'utf8',
      }).trim();
    mkdirSync(coreRoot);
    git(coreRoot, 'init', '-q', '-b', 'main');
    git(coreRoot, 'commit', '-q', '--allow-empty', '-m', 'published');
    const published = git(coreRoot, 'rev-parse', 'HEAD');
    git(root, 'clone', '-q', '--bare', coreRoot, repository);
    git(coreRoot, 'commit', '-q', '--allow-empty', '-m', 'only on this host');
    const scratch = join(root, 'scratch');
    mkdirSync(scratch);
    return { coreRoot, repository, scratch, published, unpublished: git(coreRoot, 'rev-parse', 'HEAD') };
  }

  /** Real git, and a stand-in for the install, build and pack steps that a real core commit runs. */
  function steps(files: (commit: string) => typeof vendored) {
    const ran: string[] = [];
    const run: RunCommand = async (file, args, options) => {
      if (file === 'git') return runCommand(file, args, options);
      ran.push([file, ...args].join(' '));
      if (file === 'node') {
        for (const { path, content } of files(args[1]!)) {
          mkdirSync(join(args[2]!, path, '..'), { recursive: true });
          writeFileSync(join(args[2]!, path), content);
        }
      }
      return { code: 0, stdout: '', stderr: '' };
    };
    return { ran, run };
  }
  const built = (commit: string) =>
    vendored.map(({ path, content }) => ({ path: path.replace('a1b2a1b2a1b2', commit.slice(0, 12)), content }));

  it('records the bytes that a commit on core main packs', async () => {
    const { coreRoot, repository, scratch, published } = coreRepositories();
    const { ran, run } = steps(built);
    const packages = ['@ogm/contracts', '@gm/sdk'];
    expect(await buildCorePinRecord({ sha: published, packages, scratch, coreRoot, repository, run })).toEqual(
      corePinRecord(published, built(published)),
    );
    expect(ran.map((step) => step.split(' ')[0])).toEqual(['pnpm', 'pnpm', 'node']);
  });

  it('refuses a commit that only this host has, before it installs or runs any of it', async () => {
    const { coreRoot, repository, scratch, unpublished } = coreRepositories();
    const { ran, run } = steps(built);
    await expect(
      buildCorePinRecord({ sha: unpublished, packages: ['@gm/sdk'], scratch, coreRoot, repository, run }),
    ).rejects.toThrow(`core ${unpublished.slice(0, 12)} is not on core main`);
    expect(ran).toEqual([]);
  });

  it('takes only a full commit id and core package names from a game', async () => {
    const run: RunCommand = () => Promise.reject(new Error('nothing may run'));
    const build = (commit: string, packages: string[]) =>
      buildCorePinRecord({ sha: commit, packages, scratch: tempDir(), run });
    await expect(build('main', ['@gm/sdk'])).rejects.toThrow('full lowercase commit id');
    await expect(build(sha, [])).rejects.toThrow('is not a core package');
    await expect(build(sha, ['@gm/sdk', 'left-pad'])).rejects.toThrow('left-pad is not a core package');
  });
});
