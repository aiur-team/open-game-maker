// ogm-purge step 2 against fixture workspaces: unsaved media is saved and verified before deletion, a failed copy keeps
// the folder, local-only commits become patches, and content already in git, the library or a saved copy is not copied.
import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { namePrograms } from './purge-programs.ts';

const purge = fileURLToPath(new URL('../bin/ogm-purge', import.meta.url));
const cli = fileURLToPath(new URL('../purge/cli.ts', import.meta.url));
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
  GIT_CONFIG_GLOBAL: '/dev/null',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], { env: gitEnv, encoding: 'utf8' }).trim();

let tmp: string, ws: string, lib: string, saved: string, logs: string, bin: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'ogm-purge-'));
  const origin = join(tmp, 'origin.git');
  const seed = join(tmp, 'seed');
  lib = join(tmp, 'library');
  saved = join(tmp, 'saved');
  logs = join(tmp, 'logs');
  bin = join(tmp, 'bin');
  ws = join(tmp, 'w', 'open-game-maker', '101');
  for (const d of [lib, saved, bin, seed, join(tmp, 'w', 'open-games')]) mkdirSync(d, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: gitEnv });
  git(seed, 'init', '-q', '-b', 'main');
  writeFileSync(join(seed, 'README.md'), 'hello\n');
  writeFileSync(join(seed, 'pushed.png'), 'pushed image bytes');
  mkdirSync(join(seed, 'build'));
  writeFileSync(join(seed, 'build', 'tool.ts'), 'export {};\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-qm', 'seed');
  git(seed, 'push', '-q', origin, 'main');
  execFileSync('git', ['clone', '-q', origin, ws], { env: gitEnv });
  writeFileSync(join(lib, 'pack.png'), 'library image bytes');
  writeFileSync(join(lib, 'big.glb'), Buffer.alloc(1 << 20, 7));
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env bash\nif [[ $4 == aiur-team/open-game-maker ]]; then echo "101 CLOSED \${GH_LABELS:-}"; else echo "1 OPEN "; fi\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const age = (): void => {
  const old = new Date(Date.now() - 5 * 86400e3);
  utimesSync(join(ws, '.git', 'index'), old, old);
};

const runPurge = (mode: string, extra: Record<string, string> = {}): string => {
  age();
  const r = spawnSync('bash', [purge, mode], {
    encoding: 'utf8',
    env: {
      ...gitEnv,
      PATH: `${bin}:${process.env.PATH}`,
      OGM_PURGE_ONLY: 'workspaces',
      OGM_PURGE_WS_ROOT: join(tmp, 'w'),
      OGM_PURGE_LOG_DIR: logs,
      OGM_PURGE_SAVED: saved,
      OGM_ASSET_LIBRARY: lib,
      NOARC: '1',
      ...extra,
    },
  });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(logs, readdirSync(logs)[0] as string), 'utf8');
};

const runCli = (mode: string): string =>
  execFileSync(process.execPath, [cli, '--mode', mode, '--saved', saved, '--library', lib, ws], {
    env: gitEnv,
    encoding: 'utf8',
  });

const copies = (): string[] =>
  readFileSync(join(saved, readdirSync(saved)[0] as string, 'manifest.tsv'), 'utf8')
    .trim()
    .split('\n')
    .slice(1);

test('an unsaved image is saved and verified, then the workspace is deleted', () => {
  mkdirSync(join(ws, 'review'));
  writeFileSync(join(ws, 'review', 'shot.png'), 'only copy of this image');
  const want = sha(join(ws, 'review', 'shot.png'));
  const log = runPurge('run');
  assert.match(log, /^SAVE 23 .*\/101\/review\/shot\.png$/mu);
  assert.match(log, /^OK .*\/101 files=1 bytes=23 patches=0$/mu);
  assert.match(log, /^DEL \d+K closed saved: files=1 bytes=23 patches=0 .*\/101$/mu);
  assert.equal(existsSync(ws), false, 'workspace deleted');
  const [row] = copies();
  const [rowSha, bytes, verified, original, copy] = (row as string).split('\t');
  assert.deepEqual([rowSha, bytes, verified, original], [want, '23', 'ok', join(ws, 'review', 'shot.png')]);
  assert.equal(sha(join(saved, readdirSync(saved)[0] as string, copy as string)), want, 'copy matches the original');
});

test('a workspace stays while a worktree elsewhere hangs on it', () => {
  const lane = `${ws}-lane`;
  execFileSync('git', ['-C', ws, 'worktree', 'add', '-q', '--detach', lane], { env: gitEnv });
  assert.match(runPurge('run'), /^KEEP .*\/101 the worktree .*-lane hangs on it$/mu);
  rmSync(lane, { recursive: true });
  assert.match(runPurge('run'), /^DEL .*\/101$/mu, 'a worktree that is gone does not hold it');
});

test('a failed copy keeps the workspace and logs why', () => {
  writeFileSync(join(ws, 'art.webp'), 'unsaved art');
  rmSync(saved, { recursive: true });
  writeFileSync(saved, 'a file where the saved-files folder should be'); /* fails for root too, unlike chmod */
  const log = runPurge('run');
  assert.match(log, /^KEEP .*\/101 save failed: .*(ENOTDIR|EEXIST)/mu);
  assert.doesNotMatch(log, /^DEL /mu);
  assert.equal(existsSync(join(ws, 'art.webp')), true, 'workspace kept');
});

test('a dry run lists what it would save and delete and changes nothing', () => {
  writeFileSync(join(ws, 'take.wav'), 'unsaved audio');
  const log = runPurge('dry');
  assert.match(log, /^SAVE 13 .*\/101\/take\.wav$/mu);
  assert.match(log, /^DEL \d+K closed saved: files=1/mu);
  assert.equal(existsSync(join(ws, 'take.wav')), true);
  assert.deepEqual(readdirSync(saved), []);
});

test('the keep label and open tickets are never judged', () => {
  writeFileSync(join(ws, 'take.wav'), 'unsaved audio');
  const log = runPurge('run', { GH_LABELS: 'help wanted,keep' });
  assert.doesNotMatch(log, /^(SAVE|OK|DEL) /mu);
  assert.equal(existsSync(ws), true);
});

test('content already in pushed git, the library or a saved copy is not copied again', () => {
  writeFileSync(join(ws, 'copy-of-pushed.png'), 'pushed image bytes');
  writeFileSync(join(ws, 'same-as-library.glb'), Buffer.alloc(1 << 20, 7));
  linkSync(join(lib, 'pack.png'), join(ws, 'linked.png'));
  mkdirSync(join(ws, 'dist'));
  writeFileSync(join(ws, 'dist', 'bundle.js'), 'built');
  writeFileSync(join(ws, 'notes.md'), 'unsaved notes');
  assert.match(runCli('run'), /^OK .* files=1 bytes=13 patches=0$/mu, 'only notes.md is saved');
  assert.match(runCli('dry'), /^OK .* files=0 bytes=0 patches=0$/mu, 'the saved copy now counts');
  const [, , , , copy] = (copies()[0] as string).split('\t');
  writeFileSync(join(saved, readdirSync(saved)[0] as string, copy as string), 'corrupted');
  assert.match(runCli('dry'), /^OK .* files=1 bytes=13 patches=0$/mu, 'a corrupted saved copy does not count');
});

test('commits only the workspace knows are saved as patches', () => {
  writeFileSync(join(ws, 'README.md'), 'local edit\n');
  git(ws, 'commit', '-qam', 'local only');
  const head = git(ws, 'rev-parse', 'HEAD');
  assert.match(runCli('run'), /^OK .* files=0 bytes=0 patches=1$/mu);
  const patch = readFileSync(
    join(saved, readdirSync(saved)[0] as string, 'open-game-maker-101', 'commits', `${head}.patch`),
    'utf8',
  );
  assert.match(patch, /local edit/u);
  assert.match(copies()[0] as string, new RegExp(`\\tok\\t${ws}@${head}\\t`, 'u'));
});

test('a nested repository, a changed tracked file and an unreadable git keep or save correctly', () => {
  writeFileSync(join(ws, 'README.md'), 'uncommitted edit\n');
  writeFileSync(join(ws, 'build', 'tool.ts'), 'export const x = 1;\n');
  const changed = runCli('dry');
  assert.match(changed, /^SAVE 17 .*\/README\.md$/mu, 'changed tracked file is saved');
  assert.match(changed, /^SAVE 20 .*\/build\/tool\.ts$/mu, 'changed tracked file under build/ is saved');
  mkdirSync(join(ws, 'stage', '.git'), { recursive: true });
  assert.match(runCli('dry'), /^KEEP .* holds another git repository: stage\/\.git$/mu);
  rmSync(join(ws, 'stage'), { recursive: true });
  mkdirSync(join(ws, '.aiur-runtime', 'tmp', 'fixture', '.git'), { recursive: true });
  writeFileSync(join(ws, '.aiur-runtime', 'tmp', 'fixture', '.git', 'config'), 'scratch');
  writeFileSync(join(ws, '.aiur-runtime', 'tmp', 'mock.png'), 'scratch media');
  const scratch = runCli('dry');
  assert.match(
    scratch,
    /^SAVE 13 .*\/\.aiur-runtime\/tmp\/mock\.png$/mu,
    'scratch media is saved, scratch repos do not block',
  );
  assert.match(scratch, /^OK .* files=3 /mu);
  rmSync(join(ws, '.git'), { recursive: true });
  assert.match(runCli('dry'), /^KEEP .* (git cannot check it|git top level is)/mu);
});

test('no program that the settings of a workspace name is started', () => {
  writeFileSync(join(ws, 'README.md'), 'local edit\n');
  git(ws, 'commit', '-qam', 'local only');
  // As long as the committed text: git starts a filter only when the size does not tell already.
  writeFileSync(join(ws, 'README.md'), 'after edit\n');
  const ran = namePrograms(ws, join(tmp, 'programs'));
  assert.match(runCli('run'), /^OK .* files=1 bytes=11 patches=1$/mu);
  assert.deepEqual(ran(), []);
  spawnSync('git', ['-C', ws, 'status'], { env: gitEnv });
  assert.ok(ran().includes('clean'), 'plain git does start them');
});
