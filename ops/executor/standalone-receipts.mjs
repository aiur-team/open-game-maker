import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import {
  linkSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkFacts, isSha } from './standalone-evidence.mjs';
import { sandboxPath, trustedExecutable } from '../../packages/gm-cli/dist/publish-sandbox.js';
import { forkLockCommand } from '../../packages/gm-cli/dist/fork-build.js';

const digest = (value) => createHash('sha256').update(value.toLowerCase()).digest('hex');
let safePath = '';
let commands = {};
let hostCheckout = '';
export function configureHostTools(checkout) {
  hostCheckout = checkout;
  safePath = sandboxPath([checkout], process.env.PATH ?? '/usr/bin:/bin');
  commands = Object.fromEntries(
    ['git', 'gh', 'bash'].map((name) => [name, trustedExecutable(name, [checkout], safePath)]),
  );
}
export function run(file, args, options = {}) {
  return execFileSync(commands[file] ?? file, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PATH: safePath },
    timeout: file === 'git' || file === 'gh' ? 180_000 : 4 * 60 * 60_000,
    ...options,
  }).trim();
}
export function git(checkout, ...args) {
  return run('git', ['-C', checkout, ...args]);
}
export function prInfo(target) {
  return JSON.parse(
    run('gh', [
      'pr',
      'view',
      String(target.pr),
      '-R',
      target.repo,
      '--json',
      'number,state,isDraft,baseRefName,baseRefOid,headRefOid,isCrossRepository,headRepository,headRepositoryOwner,mergeCommit',
    ]),
  );
}
export function currentFacts(publisher, target) {
  const facts = JSON.parse(run(publisher, [target.slug, '--dry-run', '--json']));
  checkFacts(target, facts, realpathSync(facts.checkout), git(target.checkout, 'remote', 'get-url', 'origin'));
  return facts;
}
export function repositoryVisibility(target) {
  const answer = JSON.parse(run('gh', ['repo', 'view', target.repo, '--json', 'visibility']));
  if (!['PUBLIC', 'PRIVATE', 'INTERNAL'].includes(answer.visibility))
    throw new Error('repository visibility is unavailable');
  return answer.visibility === 'PUBLIC' ? 'public' : 'private';
}
export function paths(target, head, base) {
  if (!isSha(head) || !isSha(base)) throw new Error('full head and base SHAs are required');
  const root = join(homedir(), '.local/state/ogm/standalone');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const stat = statSync(root);
  if (realpathSync(root) !== resolve(root) || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
    throw new Error('standalone state must be a private host-owned directory');
  const repo = join(root, digest(target.repo));
  const dir = join(repo, head, base);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return {
    root,
    repo,
    dir,
    lock: join(repo, `${head}.lock`),
    ci: join(dir, 'ci.json'),
    release: join(dir, 'release.json'),
  };
}
export async function withRefs(checkout, refs, action) {
  try {
    return await action();
  } finally {
    for (const ref of refs) {
      try {
        git(checkout, 'update-ref', '-d', ref);
      } catch {
        process.stderr.write(`could not remove temporary ref ${ref}\n`);
      }
    }
  }
}
export async function locked(path, action, { wait = false } = {}) {
  const [executable, command] = forkLockCommand(path, [hostCheckout], safePath);
  const args = wait ? command.filter((arg) => arg !== '-n') : command;
  const child = spawn(executable, args, { detached: true, env: { PATH: safePath }, stdio: ['pipe', 'pipe', 'pipe'] });
  const done = new Promise((resolve) => {
    child.once('close', resolve);
    child.once('error', resolve);
  });
  const acquired = await new Promise((resolve) => {
    child.stdout.once('data', () => resolve(true));
    child.once('close', () => resolve(false));
    child.once('error', () => resolve(false));
  });
  if (!acquired) throw new Error('standalone head is locked or its lock could not be acquired');
  try {
    return await action();
  } finally {
    child.stdin.end();
    await done;
  }
}
export function save(path, value) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  try {
    linkSync(temporary, path);
  } finally {
    unlinkSync(temporary);
  }
}
export function invalidate(path) {
  try {
    renameSync(path, `${path}.superseded-${randomUUID()}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
export function read(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
