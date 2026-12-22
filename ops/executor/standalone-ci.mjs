#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { checkPr, checkReady } from './standalone-evidence.mjs';
import {
  configureHostTools,
  currentFacts,
  git,
  invalidate,
  locked,
  paths,
  prInfo,
  repositoryVisibility,
  run,
  save,
  withRefs,
} from './standalone-receipts.mjs';
import { rootGates } from './standalone-sandbox.mjs';
import { finishRelease, verifyQa } from './standalone-release.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    slug: { type: 'string' },
    repo: { type: 'string' },
    checkout: { type: 'string' },
    port: { type: 'string' },
    pr: { type: 'string' },
    head: { type: 'string' },
    base: { type: 'string' },
    publisher: { type: 'string', default: join(root, 'ops/bin/ogm-publish') },
    gm: { type: 'string', default: join(root, 'packages/gm-cli/dist/index.js') },
    health: { type: 'string', default: join(root, 'ops/bin/ogm-qa-release-health') },
    'game-health': { type: 'string', default: join(root, 'ops/bin/ogm-qa-game-health') },
    executor: { type: 'string' },
  },
});
const target = {
  slug: values.slug,
  repo: values.repo,
  checkout: values.checkout && realpathSync(values.checkout),
  port: Number(values.port),
  pr: Number(values.pr),
};
if (
  !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(target.slug ?? '') ||
  !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/u.test(target.repo ?? '') ||
  !target.checkout ||
  !Number.isInteger(target.port) ||
  target.port < 1 ||
  target.port > 65535 ||
  !Number.isSafeInteger(target.pr) ||
  target.pr < 1 ||
  positionals.length !== 1
)
  throw new Error('invalid standalone tuple');
configureHostTools(target.checkout);
if (git(target.checkout, 'rev-parse', '--show-toplevel') !== target.checkout)
  throw new Error('checkout must be a Git root');
const hostPath = (value) => {
  if (!value || !isAbsolute(value)) throw new Error('host entry points must use an absolute path');
  const path = realpathSync(value);
  const part = relative(target.checkout, path);
  if (!part || (part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part)))
    throw new Error('host entry points must be outside the game checkout');
  return path;
};
const publisher = hostPath(values.publisher);
async function checkCandidate(tree, state, before, registration, head, base) {
  const gameId = registration.gameId;
  git(
    tree,
    '-c',
    'user.name=OGM local CI',
    '-c',
    'user.email=ci@local.invalid',
    '-c',
    'core.hooksPath=/dev/null',
    'merge',
    '--no-ff',
    '--no-edit',
    head,
  );
  const candidate = git(tree, 'rev-parse', 'HEAD');
  const testedTree = git(tree, 'rev-parse', 'HEAD^{tree}');
  const { committedOverlayDirectory } = await import('../../packages/gm-cli/dist/publish-overlay.js');
  const overlay = committedOverlayDirectory((args) => git(tree, ...args), candidate, '');
  const output = (path) => `:(exclude)${overlay ? `${overlay}/` : ''}${path}/**`;
  const verify = () => {
    const ignored = git(
      tree,
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--',
      '.',
      ...['node_modules', 'dist', 'generated', '.gm', 'public/a', 'public/assets'].map(output),
    );
    if (
      git(tree, 'rev-parse', 'HEAD') !== candidate ||
      git(tree, 'status', '--porcelain', '--untracked-files=all') ||
      ignored
    )
      throw new Error('candidate source changed during CI');
  };
  verify();
  process.stderr.write(`Checking ${target.repo}#${target.pr} head ${head} against main base ${base}\n`);
  const visibility = repositoryVisibility(target);
  if (visibility !== registration.repoVisibility) throw new Error('repository visibility changed');
  const policy = [
    '--check',
    '--checkout',
    target.checkout,
    '--sha',
    candidate,
    '--repo-visibility',
    visibility,
    '--json',
  ];
  let boundary;
  try {
    boundary = JSON.parse(run(publisher, [target.slug, ...policy]));
  } catch (error) {
    // A refusal exits 1 with its reasons on stdout. Any other failure is the host's.
    if (error.status !== 1 || !error.stdout) throw error;
    boundary = JSON.parse(error.stdout);
  }
  if (boundary.allowed !== true || !Array.isArray(boundary.reasons) || boundary.reasons.length) {
    const reasons = (boundary.reasons ?? []).map(({ path, detail }) => `\n${path ? `${path}: ` : ''}${detail}`);
    throw new Error(`candidate failed the publish policy gate${reasons.join('')}`);
  }
  const steps = await locked(
    join(state.root, 'ci.lock'),
    () => rootGates(tree, state, target, registration, verify, join(state.root, 'ci-worker.lock'), overlay),
    { wait: true },
  );
  steps.unshift('release');
  checkReady(target, before, prInfo(target));
  const current = currentFacts(publisher, target);
  if (
    current.gameId !== gameId ||
    current.repoVisibility !== registration.repoVisibility ||
    current.instanceAudience !== registration.instanceAudience ||
    repositoryVisibility(target) !== visibility
  )
    throw new Error('registered game changed during CI');
  verify();
  const receipt = {
    ...target,
    gameId,
    repoVisibility: registration.repoVisibility,
    head,
    base,
    tree: testedTree,
    candidate,
    steps,
    checkedAt: new Date().toISOString(),
  };
  save(state.ci, receipt);
  return receipt;
}

async function check() {
  const registration = currentFacts(publisher, target);
  const before = prInfo(target);
  checkPr(target, before);
  const head = before.headRefOid;
  const base = before.baseRefOid;
  const state = paths(target, head, base);
  return locked(state.lock, async () => {
    invalidate(state.ci);
    const id = randomUUID();
    const headRef = `refs/ogm-standalone/${id}/head`;
    const baseRef = `refs/ogm-standalone/${id}/base`;
    return withRefs(target.checkout, [headRef, baseRef], async () => {
      git(
        target.checkout,
        '-c',
        'credential.helper=!gh auth git-credential',
        'fetch',
        '--no-tags',
        'origin',
        `+refs/pull/${target.pr}/head:${headRef}`,
        `+refs/heads/main:${baseRef}`,
      );
      if (git(target.checkout, 'rev-parse', headRef) !== head || git(target.checkout, 'rev-parse', baseRef) !== base)
        throw new Error('fetched pull request head or base is stale');
      const tree = join(state.dir, `worktree-${id}`);
      git(target.checkout, 'worktree', 'add', '--detach', tree, base);
      try {
        return await checkCandidate(tree, state, before, registration, head, base);
      } finally {
        git(target.checkout, 'worktree', 'remove', '--force', tree);
      }
    });
  });
}

async function dispatch() {
  switch (positionals[0]) {
    case 'check':
      return check();
    case 'release':
      return finishRelease({
        target,
        head: values.head,
        base: values.base,
        publisher,
        executor: hostPath(values.executor),
        root,
      });
    case 'qa':
      return verifyQa({
        target,
        head: values.head,
        base: values.base,
        gm: hostPath(values.gm),
        health: hostPath(values.health),
        gameHealth: hostPath(values['game-health']),
        root,
        publisher,
      });
    default:
      throw new Error('phase must be check, release, or qa');
  }
}
try {
  const result = await dispatch();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`standalone: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
