// The folders agents create (#4760): only proved or rebuildable content goes, and the asset library can never be reached.
import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { names } from '../purge/in-use.ts';
import { mounts, refuse } from '../purge/library-guard.ts';
import { namePrograms } from './purge-programs.ts';

const cli = fileURLToPath(new URL('../purge/folders.ts', import.meta.url));
const purge = fileURLToPath(new URL('../bin/ogm-purge', import.meta.url));
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
  GIT_CONFIG_GLOBAL: '/dev/null',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8' }).trim();

let tmp: string, home: string, cache: string, lib: string, saved: string, repo: string, origin: string, used: string;

const put = (path: string, text: string | Buffer): string => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const list = (path: string): void => {
  const sha = createHash('sha256').update(readFileSync(path)).digest('hex');
  writeFileSync(join(lib, 'manifest.tsv'), `${path.slice(lib.length + 1)}\tfile\t1\t1\t${sha}\n`, { flag: 'a' });
};

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ogm-folders-')));
  [home, lib, saved, repo, origin, used] = ['home', 'library', 'saved', 'repo', 'origin.git', 'units'].map((d) =>
    join(tmp, d),
  ) as [string, string, string, string, string, string];
  cache = join(home, '.cache');
  for (const d of [cache, lib, saved, used]) mkdirSync(d, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env });
  execFileSync('git', ['clone', '-q', origin, repo], { env, stdio: 'ignore' });
  put(join(repo, 'pushed.png'), 'pushed image');
  put(join(repo, '.gitignore'), 'node_modules\nshots\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'seed');
  git(repo, 'push', '-q', 'origin', 'HEAD:main');
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** Everything in the home folder looks 30 days old, then the rules run. */
const clean = (mode: string, ...more: string[]): string => {
  spawnSync('find', [home, '-exec', 'touch', '-h', '-d', '30 days ago', '{}', '+']);
  const args = ['--home', home, '--saved', saved, '--library', lib, '--list', join(lib, 'manifest.tsv')];
  const r = spawnSync(
    process.execPath,
    [cli, '--mode', mode, ...args, '--repo', repo, '--used-in', used, '--local-remotes', ...more],
    { env, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const verdict = (log: string, name: string): string =>
  log.split('\n').find((l) => l.split(' ')[3]?.endsWith(`/${name}`)) ?? 'no line';

test('proved files go, one unproven file keeps the whole folder', () => {
  put(join(lib, 'packs', 'tree.glb'), 'library model');
  list(join(lib, 'packs', 'tree.glb'));
  put(join(cache, 'ogm-proved', 'copy.glb'), 'library model');
  put(join(cache, 'ogm-proved', 'a', 'copy.png'), 'pushed image');
  put(join(cache, 'ogm-unique', 'copy.glb'), 'library model');
  put(join(cache, 'ogm-unique', 'only-here.wav'), 'recorded once');
  const log = clean('run', '--max-save-mb', '0');
  assert.match(verdict(log, 'ogm-proved'), /^DEL \d+K lane .* files 2, copied first 0/u);
  assert.equal(existsSync(join(cache, 'ogm-proved')), false);
  assert.match(verdict(log, 'ogm-unique'), /^KEEP .* unproven: 1 files.*only-here\.wav/u);
  assert.equal(existsSync(join(cache, 'ogm-unique', 'copy.glb')), true, 'nothing of a kept folder is touched');
});

test('a library list that names a changed, missing or linked file proves nothing', () => {
  for (const n of ['changed', 'missing']) list(put(join(lib, n), `content ${n}`));
  writeFileSync(join(lib, 'changed'), 'damaged');
  rmSync(join(lib, 'missing'));
  for (const n of ['changed', 'missing']) put(join(cache, `ogm-${n}`, 'f'), `content ${n}`);
  const self = put(join(cache, 'ogm-self', 'f'), 'the only copy');
  list(self);
  writeFileSync(join(lib, 'manifest.tsv'), readFileSync(join(lib, 'manifest.tsv'), 'utf8'));
  symlinkSync(self, join(lib, 'link'));
  const log = clean('dry', '--max-save-mb', '0');
  for (const n of ['ogm-changed', 'ogm-missing', 'ogm-self']) assert.match(verdict(log, n), /^KEEP .* unproven/u, n);
});

test('a small unproven file is copied and verified first; a dry run changes nothing', () => {
  put(join(cache, 'ogm-notes', 'notes.md'), 'my notes');
  assert.match(verdict(clean('dry'), 'ogm-notes'), /^WOULD .* copied first 1/u);
  assert.deepEqual(readdirSync(saved), []);
  assert.match(verdict(clean('run'), 'ogm-notes'), /^DEL .* copied first 1/u);
  const run = join(saved, readdirSync(saved)[0] as string);
  const [sha, , ok, , copy] = (readFileSync(join(run, 'manifest.tsv'), 'utf8').split('\n')[1] as string).split('\t');
  assert.equal(ok, 'ok');
  assert.equal(
    createHash('sha256')
      .update(readFileSync(join(run, copy as string)))
      .digest('hex'),
    sha,
  );
});

test('a worktree whose repository is gone is judged file by file', () => {
  const lost = join(tmp, 'lost');
  execFileSync('git', ['clone', '-q', origin, lost], { env, stdio: 'ignore' });
  git(lost, 'worktree', 'add', '-q', '--detach', join(cache, 'ogm-orphan'));
  put(join(cache, 'ogm-orphan', 'made.mjs'), 'only here');
  rmSync(lost, { recursive: true });
  assert.match(verdict(clean('dry', '--max-save-mb', '0'), 'ogm-orphan'), /^KEEP .* 1 files.*made\.mjs/u);
  assert.match(verdict(clean('run'), 'ogm-orphan'), /^DEL .* copied first 1/u);
});

test('one run copies no more than its total, the rest waits', () => {
  for (const n of ['a', 'b']) put(join(cache, `ogm-${n}`, 'f'), Buffer.alloc(700_000, n));
  const log = clean('run', '--max-total-mb', '1');
  assert.match(verdict(log, 'ogm-a'), /^DEL /u);
  assert.match(verdict(log, 'ogm-b'), /^KEEP .* unproven/u);
});

test('worktrees go only when clean and pushed, and git forgets them', () => {
  for (const n of ['clean', 'dirty', 'ahead', 'new-file', 'shots'])
    git(repo, 'worktree', 'add', '-q', '-b', n, join(cache, `ogm-${n}`));
  writeFileSync(join(cache, 'ogm-dirty', 'pushed.png'), 'edited');
  put(join(cache, 'ogm-new-file', 'idea.md'), 'untracked');
  put(join(cache, 'ogm-shots', 'shots', 'proof.png'), 'ignored by git, saved nowhere');
  git(join(cache, 'ogm-ahead'), 'commit', '-q', '--allow-empty', '-m', 'only here');
  put(join(cache, 'ogm-clean', 'node_modules', 'x', 'i.js'), 'installed');
  put(join(cache, 'ogm-clean', 'package.json'), '{}');
  git(join(cache, 'ogm-clean'), 'add', 'package.json');
  git(join(cache, 'ogm-clean'), 'commit', '-qm', 'package');
  git(join(cache, 'ogm-clean'), 'push', '-q', 'origin', 'clean');
  const log = clean('run', '--max-save-mb', '0');
  assert.match(verdict(log, 'ogm-clean'), /^DEL /u);
  assert.match(verdict(log, 'ogm-dirty'), /^KEEP .* not committed/u);
  assert.match(verdict(log, 'ogm-new-file'), /^KEEP .* not committed/u);
  assert.match(verdict(log, 'ogm-ahead'), /^KEEP .* 1 commit\(s\) that are not on the remote/u);
  assert.match(verdict(log, 'ogm-shots'), /^KEEP .* unproven: 1 files/u);
  const left = git(repo, 'worktree', 'list');
  assert.doesNotMatch(left, /ogm-clean/u);
  assert.match(left, /ogm-dirty/u);
});

test('commits and edits only a checkout has are saved as a bundle and files, then it may go', () => {
  const lane = join(cache, 'ogm-lane-7');
  git(repo, 'worktree', 'add', '-q', '-b', 'lane', lane);
  put(join(lane, 'a.md'), 'committed work');
  git(lane, 'add', '.');
  git(lane, 'commit', '-qm', 'work');
  const head = git(lane, 'rev-parse', 'HEAD');
  put(join(lane, 'a.md'), 'edited after');
  put(join(lane, 'docs', 'idea.md'), 'untracked');
  put(join(lane, 'staged.md'), 'staged text');
  git(lane, 'add', 'staged.md');
  put(join(lane, 'staged.md'), 'and changed again');
  assert.match(verdict(clean('run', '--max-save-mb', '0'), 'ogm-lane-7'), /^KEEP .* not committed/u);
  assert.match(verdict(clean('dry'), 'ogm-lane-7'), /^WOULD .* saved work 1/u);
  assert.deepEqual(readdirSync(saved), []);
  assert.match(verdict(clean('run'), 'ogm-lane-7'), /^DEL /u);
  assert.equal(existsSync(lane), false);
  const at = join(saved, readdirSync(saved)[0] as string, '.cache_ogm-lane-7');
  // Another clone of the remote gets the commit back from the bundle alone.
  const other = join(tmp, 'other');
  execFileSync('git', ['clone', '-q', origin, other], { env, stdio: 'ignore' });
  git(other, 'fetch', '-q', join(at, 'commits', 'checkout.bundle'), 'HEAD');
  assert.equal(git(other, 'rev-parse', 'FETCH_HEAD'), head);
  assert.equal(git(other, 'show', 'FETCH_HEAD:a.md'), 'committed work');
  const text = (f: string): string => readFileSync(join(at, f), 'utf8');
  assert.equal(text('files/a.md'), 'edited after');
  assert.equal(text('files/docs/idea.md'), 'untracked');
  assert.equal(text('files/staged.md'), 'and changed again');
  assert.match(text('checkout.staged.patch'), /\+staged text/u);
  assert.match(text('checkout.status.txt'), /branch lane\n.*\ncommits not on the remote 1/u);
});

test('worktrees are judged, saved and removed without a program that their settings name', () => {
  for (const n of ['clean', 'lane']) git(repo, 'worktree', 'add', '-q', '-b', n, join(cache, `ogm-${n}`));
  put(join(cache, 'ogm-lane', 'a.md'), 'committed work');
  git(join(cache, 'ogm-lane'), 'add', '.');
  git(join(cache, 'ogm-lane'), 'commit', '-qm', 'work');
  put(join(cache, 'ogm-lane', 'a.md'), 'edited after');
  const ran = namePrograms(repo, join(tmp, 'programs'));
  const log = clean('run');
  assert.match(verdict(log, 'ogm-clean'), /^DEL /u);
  assert.match(verdict(log, 'ogm-lane'), /^DEL .* saved work 1/u);
  assert.deepEqual(ran(), []);
  assert.doesNotMatch(git(repo, 'worktree', 'list'), /ogm-(?:clean|lane)/u);
});

test('a checkout with a filled submodule stays', () => {
  const at = join(cache, 'ogm-sub');
  git(repo, 'worktree', 'add', '-q', '-b', 'sub', at);
  git(at, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', origin, 'part');
  git(at, 'commit', '-qm', 'submodule');
  git(at, 'push', '-q', 'origin', 'sub');
  put(join(at, 'part', 'pushed.png'), 'edited in the submodule');
  assert.match(verdict(clean('run'), 'ogm-sub'), /^KEEP /u);
  assert.ok(existsSync(join(at, 'part', 'pushed.png')));
});

test('a folder with something like a key in it is never copied', () => {
  const fake = `gh${'p'}_${'a'.repeat(36)}`; // not a key, only the shape of one
  put(join(cache, 'ogm-key', 'notes.txt'), `login ${fake}`);
  put(join(cache, 'ogm-env', '.env'), 'X=1');
  put(join(cache, 'ogm-login', 'state', 'qa.json'), '{"cookies": [\n{"name": "s", "value": "x"}]}');
  put(join(cache, 'ogm-named-env', 'env', 'service.env'), 'nothing in it');
  git(repo, 'worktree', 'add', '-q', '--detach', join(cache, 'ogm-commit'));
  put(join(cache, 'ogm-commit', 'c.txt'), fake);
  git(join(cache, 'ogm-commit'), 'add', '.');
  git(join(cache, 'ogm-commit'), 'commit', '-qm', 'oops');
  const log = clean('run');
  assert.match(verdict(log, 'ogm-key'), /^KEEP .*notes\.txt may hold a key/u);
  assert.match(verdict(log, 'ogm-env'), /^KEEP .*\.env is named like a key/u);
  assert.match(verdict(log, 'ogm-login'), /^KEEP .*qa\.json may hold a key/u, 'a saved browser login');
  assert.match(verdict(log, 'ogm-named-env'), /^KEEP .*service\.env is named like a key/u);
  assert.match(verdict(log, 'ogm-commit'), /^KEEP .* may hold a key/u);
  assert.equal(log.includes(fake), false);
  assert.deepEqual(readdirSync(saved), []);
  const given = clean('run', '--not-needed', join(cache, 'ogm-env', '.env'));
  assert.match(verdict(given, 'ogm-env'), /^DEL .* copied first 0/u, 'a person looked at that file');
});

test('logs, scratch and build folders of a checkout need proof too; only an approved folder is judged', () => {
  const at = {
    'ogm-logs': 'logs/run.log',
    'ogm-scratch': '.aiur-runtime/notes.md',
    'ogm-build': 'build/x.txt',
    'ogm-modules': 'vendor/node_modules/x.js',
    'ogm-dist': 'dist/x.js',
  };
  put(join(repo, '.gitignore'), 'logs\n.aiur-runtime\nbuild\ndist\nnode_modules\n');
  git(repo, 'commit', '-qam', 'ignore');
  git(repo, 'push', '-q', 'origin', 'HEAD:main');
  for (const [n, f] of Object.entries(at)) {
    git(repo, 'worktree', 'add', '-q', '--detach', join(cache, n));
    put(join(cache, n, f), `only in ${n}`);
  }
  put(join(cache, 'hidden-name', 'copy.png'), 'pushed image');
  assert.match(verdict(clean('dry'), 'hidden-name'), /^NORULE /u);
  assert.match(verdict(clean('dry', '--folder', '.cache/hidden-*'), 'hidden-name'), /^WOULD .* host /u);
  const some = put(join(tmp, 'approved'), `${join(cache, 'ogm-logs')}\n`);
  assert.equal(clean('run', '--only', some).match(/^(DEL|KEEP|WOULD|NORULE) /gmu)?.length, 1);
  const log = clean('run', '--max-save-mb', '0', '--max-total-mb', '0');
  assert.equal(existsSync(join(cache, 'ogm-logs')), false, 'copied first, then deleted, by the approved run');
  for (const n of ['ogm-scratch', 'ogm-build']) assert.match(verdict(log, n), /^KEEP .* unproven: 1 files/u, n);
  assert.match(verdict(log, 'ogm-modules'), /^KEEP .* nothing rebuilds it/u);
  assert.match(verdict(log, 'ogm-dist'), /^DEL /u);
});

test('a commit on a branch the remote has since deleted is not pushed', () => {
  git(repo, 'worktree', 'add', '-q', '-b', 'gone', join(cache, 'ogm-gone'));
  git(join(cache, 'ogm-gone'), 'commit', '-q', '--allow-empty', '-m', 'work');
  git(join(cache, 'ogm-gone'), 'push', '-q', 'origin', 'gone');
  git(origin, 'branch', '-D', 'gone');
  assert.match(git(repo, 'branch', '-r'), /origin\/gone/u, 'the stale local ref is still there');
  assert.match(verdict(clean('run', '--max-save-mb', '0'), 'ogm-gone'), /^KEEP .* not on the remote/u);
});

test('fresh, used, named and unowned folders stay', () => {
  for (const n of ['ogm-named', 'ogm-fresh', 'some-program']) put(join(cache, n, 'copy.png'), 'pushed image');
  put(join(used, 'job.service'), `ExecStart=${join(cache, 'ogm-named', 'run.sh')}\n`);
  const log = clean('run');
  assert.match(verdict(log, 'ogm-named'), /^KEEP .* named in .*job\.service/u);
  assert.match(verdict(log, 'some-program'), /^NORULE /u);
  assert.equal(existsSync(join(cache, 'some-program')), true);
  assert.equal(names('/c/ogm-1234 /c/ogm-12.log', '/c/ogm-12'), false, 'a longer name is another folder');
  mkdirSync(join(cache, 'ogm-new'));
  const args = ['--mode', 'run', '--home', home, '--saved', saved, '--library', lib];
  const now = spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' }).stdout;
  assert.match(verdict(now, 'ogm-new'), /^KEEP .* changed 0\.0 days ago, limit 7/u);
});

test('publish staging goes when gm publish can rebuild it; the newest packed build of a game stays', () => {
  const staging = join(home, '.local', 'state', 'ogm', 'publish');
  mkdirSync(staging, { recursive: true });
  const sha = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'worktree', 'add', '-q', '--detach', join(staging, 'maze.aB3dE6', 'maze'));
  put(join(staging, 'maze.aB3dE6', 'production-dist', 'index.html'), 'built');
  put(join(staging, 'maze-stage.zZ1234', 'index.html'), 'no commit here');
  put(join(staging, `solo-${sha}.tgz`), 'packed');
  const log = clean('run', '--max-save-mb', '0');
  assert.match(verdict(log, 'maze.aB3dE6'), /^DEL .* rebuilt by gm publish/u);
  assert.match(verdict(log, 'maze-stage.zZ1234'), /^KEEP .* unproven: 1 files/u);
  assert.match(verdict(log, `solo-${sha}.tgz`), /^KEEP .* newest build/u);
});

test('the library is refused through its path, a folder above it, a link and a second mount', () => {
  const pack = join(lib, 'packs');
  mkdirSync(pack);
  assert.match(refuse(pack, [lib]) ?? '', /^inside the library/u);
  assert.match(refuse(lib, [lib]) ?? '', /^inside the library/u);
  assert.match(refuse(tmp, [lib]) ?? '', /^holds the library/u);
  symlinkSync(lib, join(cache, 'ogm-link'));
  assert.match(refuse(join(cache, 'ogm-link'), [lib]) ?? '', /^reached through a link/u);
  assert.match(refuse(join(cache, 'ogm-link', 'packs'), [lib]) ?? '', /^reached through a link/u);
  assert.match(refuse(cache, []) ?? '', /^no library was named/u, 'a missing setting never opens the door');
  assert.equal(refuse(cache, [lib]), undefined);
  // The library's folder mounted a second time, inside an agent's folder: other path, same files.
  const work = join(cache, 'ogm-mounted', 'assets');
  mkdirSync(join(work, 'packs'), { recursive: true });
  const table = mounts();
  const under = table.filter((m) => lib === m.at || lib.startsWith(m.at === '/' ? '/' : `${m.at}/`));
  const host = under.sort((a, b) => a.at.length - b.at.length).at(-1) as (typeof table)[number];
  const root = `${host.root === '/' ? '' : host.root}${lib.slice(host.at === '/' ? 0 : host.at.length)}`;
  const bound = [...table, { at: work, drive: host.drive, root }];
  assert.match(refuse(join(work, 'packs'), [lib], undefined, bound) ?? '', /^inside the library/u);
  assert.match(refuse(work, [lib], undefined, bound) ?? '', /^it is a mount/u);
  assert.match(refuse(join(cache, 'ogm-mounted'), [lib], undefined, bound) ?? '', /^a mount is under it/u);
});

test('no rule and no older step deletes a library file, whatever name the library has', () => {
  // The library itself lies where the rules look, and an agent folder links to it.
  const inside = join(cache, 'ogm-library');
  const pack = put(join(inside, 'packs', 'pushed.png'), 'pushed image');
  mkdirSync(join(cache, 'ogm-agent'));
  symlinkSync(inside, join(cache, 'ogm-agent', 'assets-local'));
  put(join(cache, 'gh-tmp-library', 'x'), 'pushed image');
  const log = clean('run', '--library', inside);
  assert.match(verdict(log, 'ogm-library'), /^KEEP .* inside the library/u);
  assert.match(verdict(log, 'ogm-agent'), /^DEL /u, 'the link goes');
  assert.equal(readFileSync(pack, 'utf8'), 'pushed image', 'what it pointed to stays');
  const ws = join(home, '.aiur', 'trash', 'a', 'b');
  mkdirSync(ws, { recursive: true });
  put(join(ws, 'pack.glb'), 'library model');
  const bin = join(tmp, 'bin');
  put(join(bin, 'gh'), '#!/bin/sh\n');
  chmodSync(join(bin, 'gh'), 0o755);
  spawnSync('touch', ['-d', '3 days ago', ws]);
  const run = (library: string): string => {
    const logs = join(tmp, 'logs');
    const r = spawnSync('bash', [purge, 'run'], {
      encoding: 'utf8',
      env: {
        ...env,
        HOME: home,
        PATH: `${bin}:${process.env.PATH}`,
        OGM_PURGE_ONLY: 'trash',
        OGM_PURGE_LOG_DIR: logs,
        OGM_ASSET_LIBRARY: library,
      },
    });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(join(logs, readdirSync(logs)[0] as string), 'utf8');
  };
  assert.match(run(join(home, '.aiur', 'trash')), /^REFUSED .*inside the library/mu);
  assert.equal(existsSync(join(ws, 'pack.glb')), true);
  assert.match(run(lib), /^DEL .*trash/mu);
  assert.equal(existsSync(ws), false);
});
